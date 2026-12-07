#!/usr/bin/env -S uv run --quiet --with google-api-python-client --with google-auth python3
"""Google Play track automation for elements (com.z0.elements).

  play-tracks.py upload   <aab> [--track internal] [--status completed|draft]
  play-tracks.py testers  --track alpha --group elements-testers@googlegroups.com
  play-tracks.py readback [--track alpha ...]

Credentials: a service account JSON path in GOOGLE_PLAY_SERVICE_ACCOUNT_FILE (or the JSON itself in
GOOGLE_PLAY_SERVICE_ACCOUNT_JSON). The account needs Play Console access with release permissions.
The very first release of an app must be created in the Console; this script covers every later one.
Play's testers API accepts Google Groups only, so sign-ups join the group and become testers.
Each command runs in its own edit and commits it. `readback` opens a throwaway edit and deletes it.
"""

import argparse
import json
import os
import sys

PACKAGE = os.environ.get("PLAY_PACKAGE_NAME", "com.z0.elements")
SCOPE = "https://www.googleapis.com/auth/androidpublisher"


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
    return build("androidpublisher", "v3", credentials=creds, cache_discovery=False).edits()


def upload(edits, args):
    from googleapiclient.http import MediaFileUpload

    edit = edits.insert(packageName=PACKAGE, body={}).execute()["id"]
    bundle = edits.bundles().upload(
        packageName=PACKAGE,
        editId=edit,
        media_body=MediaFileUpload(args.aab, mimetype="application/octet-stream", resumable=True),
    ).execute()
    code = bundle["versionCode"]
    edits.tracks().update(
        packageName=PACKAGE,
        editId=edit,
        track=args.track,
        body={"track": args.track, "releases": [{"versionCodes": [str(code)], "status": args.status}]},
    ).execute()
    edits.commit(packageName=PACKAGE, editId=edit).execute()
    print(f"uploaded versionCode={code} to {args.track} ({args.status})")


def set_testers(edits, args):
    edit = edits.insert(packageName=PACKAGE, body={}).execute()["id"]
    edits.testers().update(
        packageName=PACKAGE, editId=edit, track=args.track, body={"googleGroups": [args.group]}
    ).execute()
    edits.commit(packageName=PACKAGE, editId=edit).execute()
    print(f"{args.track}: tester group set to {args.group}")


def readback(edits, args):
    edit = edits.insert(packageName=PACKAGE, body={}).execute()["id"]
    try:
        for track in args.track:
            testers = edits.testers().get(packageName=PACKAGE, editId=edit, track=track).execute()
            releases = edits.tracks().get(packageName=PACKAGE, editId=edit, track=track).execute()
            print(json.dumps({"track": track, "testers": testers, "releases": releases.get("releases", [])}))
    finally:
        edits.delete(packageName=PACKAGE, editId=edit).execute()


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    sub = parser.add_subparsers(dest="cmd", required=True)
    up = sub.add_parser("upload")
    up.add_argument("aab")
    up.add_argument("--track", default="internal")
    up.add_argument("--status", default="completed", choices=["completed", "draft"])
    te = sub.add_parser("testers")
    te.add_argument("--track", default="alpha")
    te.add_argument("--group", required=True)
    rb = sub.add_parser("readback")
    rb.add_argument("--track", nargs="+", default=["internal", "alpha"])
    args = parser.parse_args()
    {"upload": upload, "testers": set_testers, "readback": readback}[args.cmd](service(), args)


if __name__ == "__main__":
    main()
