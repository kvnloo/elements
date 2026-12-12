#!/usr/bin/env -S uv run --quiet --with google-api-python-client --with google-auth python3
"""Google Play release automation for elements (com.z0.elements), Android Publisher API v3.

  play-tracks.py upload      <aab> [--track internal] [--status completed|draft] [--release-notes TEXT | --release-notes-file F]
  play-tracks.py testers     --track alpha --group elements-testers@googlegroups.com
  play-tracks.py readback    [--track alpha ...]
  play-tracks.py listing     --listing listing-en-US.json
  play-tracks.py images      --assets-dir DIR [--language en-US]
  play-tracks.py data-safety --csv data-safety.csv
  play-tracks.py sync-all    --listing J --csv C --aab A [--assets-dir DIR] [--track T] [--status S] [--dry-run]

Credentials: a service account JSON path in GOOGLE_PLAY_SERVICE_ACCOUNT_FILE (or the JSON itself in
GOOGLE_PLAY_SERVICE_ACCOUNT_JSON). The account needs Play Console access with release and store-listing
permissions. The very first release of an app must be created in the Console; this script covers every later one.
Play's testers API accepts Google Groups only, so sign-ups join the group and become testers.

Each command runs in its own edit and commits it; `sync-all` pushes listing, images and release in one edit.
On an unpublished draft app Play rejects `completed` releases; the script then retries the release as `draft`.
`--dry-run` validates every input locally and prints the plan without credentials or network.
`readback` opens a throwaway edit and deletes it.

--assets-dir layout (exact Play sizes are checked before any API call):
  icon.png | icon-512.png                                        512x512 PNG
  feature-graphic.{png,jpg} | feature-graphic-1024x500.{png,jpg}  1024x500, no alpha
  phone-screenshots/ | screenshots/  *.{png,jpg} 2-8 images, each side 320-3840 px, long side at most 2x the short side
Data Safety CSV: the sample CSV from the Play Console help article, one row per response.
"""

import argparse
import csv
import hashlib
import io
import json
import os
import pathlib
import socket
import struct
import sys

PACKAGE = os.environ.get("PLAY_PACKAGE_NAME", "com.z0.elements")
SCOPE = "https://www.googleapis.com/auth/androidpublisher"

TITLE_MAX = 30
SHORT_MAX = 80
FULL_MAX = 4000
NOTES_MAX = 500
CSV_HEADER = [
    "Question ID (machine readable)",
    "Response ID (machine readable)",
    "Response value",
    "Answer requirement",
    "Human-friendly question label",
]


UPLOAD_CHUNK = 8 * 1024 * 1024
SOCKET_TIMEOUT = 300


class PlayInputError(Exception):
    pass


def service():
    from google.oauth2 import service_account
    from googleapiclient.discovery import build

    path = os.environ.get("GOOGLE_PLAY_SERVICE_ACCOUNT_FILE")
    raw = os.environ.get("GOOGLE_PLAY_SERVICE_ACCOUNT_JSON")
    if path:
        creds = service_account.Credentials.from_service_account_file(path, scopes=[SCOPE])
    elif raw:
        creds = service_account.Credentials.from_service_account_info(json.loads(raw), scopes=[SCOPE])
    else:
        sys.exit("set GOOGLE_PLAY_SERVICE_ACCOUNT_FILE or GOOGLE_PLAY_SERVICE_ACCOUNT_JSON")
    return build("androidpublisher", "v3", credentials=creds, cache_discovery=False)


def media(path, mimetype):
    from googleapiclient.http import MediaFileUpload

    return MediaFileUpload(str(path), mimetype=mimetype, resumable=True, chunksize=UPLOAD_CHUNK)


def sha256(path):
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for chunk in iter(lambda: handle.read(1 << 20), b""):
            digest.update(chunk)
    return digest.hexdigest()


# ---- validation (pure, no network) ----


def load_listing(path):
    data = json.loads(pathlib.Path(path).read_text())
    problems = []
    for key, limit in (("title", TITLE_MAX), ("shortDescription", SHORT_MAX), ("fullDescription", FULL_MAX)):
        value = data.get(key)
        if not isinstance(value, str) or not value.strip():
            problems.append(f"{key} is required")
        elif len(value) > limit:
            problems.append(f"{key} is {len(value)} chars, limit {limit}")
    if "@" not in str(data.get("contactEmail", "")):
        problems.append("contactEmail must be an email address")
    if not str(data.get("contactWebsite", "")).startswith("https://"):
        problems.append("contactWebsite must be an https URL")
    notes = data.get("releaseNotes")
    if notes is not None and len(notes) > NOTES_MAX:
        problems.append(f"releaseNotes is {len(notes)} chars, limit {NOTES_MAX}")
    if problems:
        raise PlayInputError(f"{path}: " + "; ".join(problems))
    data.setdefault("language", "en-US")
    return data


def image_info(path):
    """(width, height, has_alpha, mimetype) from the file header; PNG and JPEG only."""
    blob = pathlib.Path(path).read_bytes()
    if blob[:8] == b"\x89PNG\r\n\x1a\n":
        width, height = struct.unpack(">II", blob[16:24])
        return width, height, blob[25] in (4, 6), "image/png"
    if blob[:2] == b"\xff\xd8":
        i = 2
        while i + 9 < len(blob):
            if blob[i] != 0xFF:
                i += 1
                continue
            marker = blob[i + 1]
            if marker in (0xD8, 0x01) or 0xD0 <= marker <= 0xD7:
                i += 2
                continue
            if 0xC0 <= marker <= 0xCF and marker not in (0xC4, 0xC8, 0xCC):
                height, width = struct.unpack(">HH", blob[i + 5 : i + 9])
                return width, height, False, "image/jpeg"
            (length,) = struct.unpack(">H", blob[i + 2 : i + 4])
            i += 2 + length
        raise PlayInputError(f"{path}: JPEG has no size marker")
    raise PlayInputError(f"{path}: not a PNG or JPEG")


def first_existing(directory, names):
    return next((directory / n for n in names if (directory / n).is_file()), None)


def load_assets(assets_dir):
    """{imageType: [Path, ...]} after checking Play's exact size rules."""
    root = pathlib.Path(assets_dir)
    if not root.is_dir():
        raise PlayInputError(f"{assets_dir}: not a directory")
    problems = []
    found = {}

    icon = first_existing(root, ["icon.png", "icon-512.png"])
    if icon is None:
        problems.append("icon.png missing")
    else:
        width, height, _alpha, mime = image_info(icon)
        if (width, height, mime) != (512, 512, "image/png"):
            problems.append(f"icon.png is {width}x{height} {mime}, need 512x512 image/png")
        found["icon"] = [icon]

    feature = first_existing(
        root, ["feature-graphic.png", "feature-graphic.jpg", "feature-graphic.jpeg", "feature-graphic-1024x500.png", "feature-graphic-1024x500.jpg", "featureGraphic.png", "featureGraphic.jpg"]
    )
    if feature is None:
        problems.append("feature-graphic.{png,jpg} missing")
    else:
        width, height, alpha, _mime = image_info(feature)
        if (width, height) != (1024, 500):
            problems.append(f"{feature.name} is {width}x{height}, need 1024x500")
        if alpha:
            problems.append(f"{feature.name} has an alpha channel; Play needs 24-bit PNG or JPEG")
        found["featureGraphic"] = [feature]

    shots_dir = next((root / n for n in ("phone-screenshots", "phoneScreenshots", "screenshots") if (root / n).is_dir()), None)
    shots = sorted(p for p in shots_dir.iterdir() if p.suffix.lower() in (".png", ".jpg", ".jpeg")) if shots_dir else []
    if not 2 <= len(shots) <= 8:
        problems.append(f"phone-screenshots needs 2-8 images, found {len(shots)}")
    for shot in shots:
        width, height, alpha, _mime = image_info(shot)
        if not (320 <= width <= 3840 and 320 <= height <= 3840):
            problems.append(f"{shot.name} is {width}x{height}, each side must be 320-3840")
        elif max(width, height) > 2 * min(width, height):
            problems.append(f"{shot.name} is {width}x{height}, long side exceeds 2x the short side")
        if alpha:
            problems.append(f"{shot.name} has an alpha channel; Play needs 24-bit PNG or JPEG")
    found["phoneScreenshots"] = shots

    if problems:
        raise PlayInputError(f"{assets_dir}: " + "; ".join(problems))
    return found


def load_data_safety_csv(path):
    """The CSV text, after checking the Play export schema."""
    text = pathlib.Path(path).read_text(encoding="utf-8")
    rows = list(csv.reader(io.StringIO(text, newline="")))
    if not rows or rows[0] != CSV_HEADER:
        raise PlayInputError(f"{path}: header must be exactly {CSV_HEADER}")
    problems = []
    top = {}
    for number, row in enumerate(rows[1:], start=2):
        if len(row) != 5:
            problems.append(f"line {number}: {len(row)} columns, need 5")
            continue
        question, _response, value, _requirement, _label = row
        if not question.startswith("PSL_"):
            problems.append(f"line {number}: question id {question!r} must start with PSL_")
        if value not in ("", "TRUE", "FALSE"):
            problems.append(f"line {number}: response value {value!r} must be TRUE, FALSE or empty")
        if question.startswith("PSL_DATA_COLLECTION_"):
            top[question] = value
    collects = top.get("PSL_DATA_COLLECTION_COLLECTS_PERSONAL_DATA", "")
    if collects == "":
        problems.append("PSL_DATA_COLLECTION_COLLECTS_PERSONAL_DATA must be TRUE or FALSE")
    if collects == "TRUE":
        for question in ("PSL_DATA_COLLECTION_ENCRYPTED_IN_TRANSIT", "PSL_DATA_COLLECTION_USER_REQUEST_DELETE"):
            if top.get(question, "") == "":
                problems.append(f"{question} is required when data is collected")
    if problems:
        raise PlayInputError(f"{path}: " + "; ".join(problems[:10]))
    return text


def require_real_contact(listing):
    if listing["contactEmail"].lower().endswith(".invalid"):
        raise PlayInputError(f"contactEmail {listing['contactEmail']} is a placeholder; set a real address before pushing")


def release_notes(args, listing=None):
    text = args.release_notes
    if args.release_notes_file:
        text = pathlib.Path(args.release_notes_file).read_text().strip()
    if text is None and listing:
        text = listing.get("releaseNotes")
    if text is not None and len(text) > NOTES_MAX:
        raise PlayInputError(f"release notes are {len(text)} chars, limit {NOTES_MAX}")
    return text


def require_aab(path):
    if not pathlib.Path(path).is_file():
        raise PlayInputError(f"{path}: AAB not found")
    return sha256(path)


# ---- API steps: each applies to an open edit ----


def is_draft_app_error(error):
    content = getattr(error, "content", b"") or b""
    text = content.decode("utf-8", "replace") if isinstance(content, bytes) else str(content)
    return "draft app" in text.lower()


def push_listing(edits, edit, listing):
    language = listing["language"]
    body = {key: listing[key] for key in ("title", "shortDescription", "fullDescription", "video") if listing.get(key)}
    edits.listings().update(
        packageName=PACKAGE, editId=edit, language=language, body={"language": language, **body}
    ).execute()
    details = {"contactEmail": listing["contactEmail"], "contactWebsite": listing["contactWebsite"]}
    edits.details().patch(packageName=PACKAGE, editId=edit, body=details).execute()


def push_images(edits, edit, language, assets):
    for image_type, files in assets.items():
        edits.images().deleteall(packageName=PACKAGE, editId=edit, language=language, imageType=image_type).execute()
        for path in files:
            mime = image_info(path)[3]
            edits.images().upload(
                packageName=PACKAGE, editId=edit, language=language, imageType=image_type, media_body=media(path, mime)
            ).execute()


def push_release(edits, edit, aab, track, status, notes):
    bundle = edits.bundles().upload(
        packageName=PACKAGE, editId=edit, media_body=media(aab, "application/octet-stream")
    ).execute()
    code = bundle["versionCode"]
    release = {"versionCodes": [str(code)], "status": status}
    if notes:
        release["releaseNotes"] = [{"language": "en-US", "text": notes}]
    edits.tracks().update(
        packageName=PACKAGE, editId=edit, track=track, body={"track": track, "releases": [release]}
    ).execute()
    return code


def in_edit(client, work):
    """Open an edit, run work(edits, edit), commit; delete the edit if anything fails."""
    edits = client.edits()
    edit = edits.insert(packageName=PACKAGE, body={}).execute()["id"]
    try:
        result = work(edits, edit)
        edits.commit(packageName=PACKAGE, editId=edit).execute()
    except BaseException:
        edits.delete(packageName=PACKAGE, editId=edit).execute()
        raise
    return result


def release_edit(client, status, work):
    """in_edit(work(edits, edit, status)); an unpublished draft app rejects `completed`, so retry as `draft`."""
    try:
        return in_edit(client, lambda e, i: work(e, i, status)), status
    except Exception as error:
        if status != "completed" or not is_draft_app_error(error):
            raise
    print("app is still a draft: saving the release as draft; roll it out in the Console", file=sys.stderr)
    return in_edit(client, lambda e, i: work(e, i, "draft")), "draft"


def submit_data_safety(client, csv_text):
    client.applications().dataSafety(packageName=PACKAGE, body={"safetyLabels": csv_text}).execute()


def describe(assets):
    return ", ".join(f"{k}={len(v)}" for k, v in assets.items()) if assets else "skipped (no --assets-dir)"


# ---- commands: each takes the client factory so --dry-run never needs credentials ----


def upload(make_client, args):
    notes = release_notes(args)
    digest = require_aab(args.aab)
    if args.dry_run:
        return print(f"dry-run: upload {args.aab} sha256={digest} -> {args.track} ({args.status}) notes={bool(notes)}")
    code, status = release_edit(
        make_client(), args.status, lambda e, i, s: push_release(e, i, args.aab, args.track, s, notes)
    )
    print(f"uploaded versionCode={code} to {args.track} ({status})")


def set_testers(make_client, args):
    def work(edits, edit):
        edits.testers().update(
            packageName=PACKAGE, editId=edit, track=args.track, body={"googleGroups": [args.group]}
        ).execute()

    in_edit(make_client(), work)
    print(f"{args.track}: tester group set to {args.group}")


def readback(make_client, args):
    edits = make_client().edits()
    edit = edits.insert(packageName=PACKAGE, body={}).execute()["id"]
    try:
        for track in args.track:
            testers = edits.testers().get(packageName=PACKAGE, editId=edit, track=track).execute()
            releases = edits.tracks().get(packageName=PACKAGE, editId=edit, track=track).execute()
            print(json.dumps({"track": track, "testers": testers, "releases": releases.get("releases", [])}))
    finally:
        edits.delete(packageName=PACKAGE, editId=edit).execute()


def cmd_listing(make_client, args):
    listing = load_listing(args.listing)
    if args.dry_run:
        return print(f"dry-run: listing {listing['language']} title={listing['title']!r} contact={listing['contactWebsite']}")
    require_real_contact(listing)
    in_edit(make_client(), lambda e, i: push_listing(e, i, listing))
    print(f"listing {listing['language']} and contact details updated")


def cmd_images(make_client, args):
    assets = load_assets(args.assets_dir)
    if args.dry_run:
        return print(f"dry-run: images {describe(assets)}")
    in_edit(make_client(), lambda e, i: push_images(e, i, args.language, assets))
    print(f"images uploaded: {describe(assets)}")


def cmd_data_safety(make_client, args):
    csv_text = load_data_safety_csv(args.csv)
    if args.dry_run:
        return print(f"dry-run: data-safety {args.csv} ({len(csv_text.splitlines())} rows)")
    submit_data_safety(make_client(), csv_text)
    print("data safety label submitted")


def sync_all(make_client, args):
    listing = load_listing(args.listing)
    csv_text = load_data_safety_csv(args.csv)
    assets = load_assets(args.assets_dir) if args.assets_dir else None
    digest = require_aab(args.aab)
    notes = release_notes(args, listing)
    if args.dry_run:
        print(f"dry-run: sync-all package={PACKAGE}")
        print(f"  data-safety {args.csv} ({len(csv_text.splitlines())} rows)")
        print(f"  listing {listing['language']} title={listing['title']!r} contact={listing['contactEmail']} {listing['contactWebsite']}")
        print(f"  images {describe(assets)}")
        print(f"  release {args.aab} sha256={digest} -> {args.track} ({args.status}) notes={bool(notes)}")
        return

    require_real_contact(listing)
    client = make_client()
    submit_data_safety(client, csv_text)
    print("data safety label submitted")

    def work(edits, edit, status):
        push_listing(edits, edit, listing)
        if assets:
            push_images(edits, edit, listing["language"], assets)
        return push_release(edits, edit, args.aab, args.track, status, notes)

    code, status = release_edit(client, args.status, work)
    print(f"synced listing{', images' if assets else ''} and versionCode={code} to {args.track} ({status})")
    readback(lambda: client, argparse.Namespace(track=[args.track]))


def build_parser():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    sub = parser.add_subparsers(dest="cmd", required=True)

    def dry(p):
        p.add_argument("--dry-run", action="store_true", help="validate inputs and print the plan; no network")

    def release(p):
        p.add_argument("--track", default="internal")
        p.add_argument("--status", default="completed", choices=["completed", "draft"])
        p.add_argument("--release-notes", help="en-US release notes, max 500 chars")
        p.add_argument("--release-notes-file", help="file holding en-US release notes")
        dry(p)

    up = sub.add_parser("upload")
    up.add_argument("aab")
    release(up)
    te = sub.add_parser("testers")
    te.add_argument("--track", default="alpha")
    te.add_argument("--group", required=True)
    rb = sub.add_parser("readback")
    rb.add_argument("--track", nargs="+", default=["internal", "alpha"])
    li = sub.add_parser("listing")
    li.add_argument("--listing", required=True)
    dry(li)
    im = sub.add_parser("images")
    im.add_argument("--assets-dir", required=True)
    im.add_argument("--language", default="en-US")
    dry(im)
    ds = sub.add_parser("data-safety")
    ds.add_argument("--csv", required=True)
    dry(ds)
    sa = sub.add_parser("sync-all")
    sa.add_argument("--listing", required=True)
    sa.add_argument("--csv", required=True)
    sa.add_argument("--aab", required=True)
    sa.add_argument("--assets-dir")
    release(sa)
    return parser


COMMANDS = {
    "upload": upload,
    "testers": set_testers,
    "readback": readback,
    "listing": cmd_listing,
    "images": cmd_images,
    "data-safety": cmd_data_safety,
    "sync-all": sync_all,
}


def main(argv=None):
    args = build_parser().parse_args(argv)
    socket.setdefaulttimeout(SOCKET_TIMEOUT)
    try:
        COMMANDS[args.cmd](service, args)
    except PlayInputError as error:
        sys.exit(f"invalid input: {error}")


if __name__ == "__main__":
    main()
