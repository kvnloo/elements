#!/usr/bin/env python3
"""python3 -B scripts/play-tracks.test.py — drives play-tracks.py against a recording fake client; no network."""
import contextlib
import importlib.util
import io
import socket
import sys
import json
import pathlib
import struct
import tempfile
import types
import unittest
from unittest import mock
import zlib

SCRIPT = pathlib.Path(__file__).resolve().with_name("play-tracks.py")
spec = importlib.util.spec_from_file_location("play_tracks", SCRIPT)
pt = importlib.util.module_from_spec(spec)
spec.loader.exec_module(pt)

ORIGINAL_MEDIA = pt.media
HEADER = ",".join(f'"{h}"' if "," in h else h for h in pt.CSV_HEADER)


def png(path, width, height, alpha=False):
    def chunk(kind, data):
        body = kind + data
        return struct.pack(">I", len(data)) + body + struct.pack(">I", zlib.crc32(body))

    color_type = 6 if alpha else 2
    header = struct.pack(">IIBBBBB", width, height, 8, color_type, 0, 0, 0)
    raw = b"".join(b"\x00" + b"\x00" * width * (4 if alpha else 3) for _ in range(height))
    path.write_bytes(
        b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", header) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")
    )


class HttpError(Exception):
    def __init__(self, text):
        self.content = text.encode()


class Call:
    def __init__(self, log, name, fail):
        self.log, self.name, self.fail = log, name, fail

    def execute(self):
        if self.name in self.fail and self.fail[self.name]:
            raise self.fail[self.name].pop(0)
        if self.name == "edits.insert":
            return {"id": f"edit{sum(1 for n, _ in self.log if n == 'edits.insert')}"}
        if self.name == "bundles.upload":
            return {"versionCode": 2026120802}
        return {}


class Node:
    """Records every `a.b(...).c(...)` call as (dotted name, kwargs)."""

    def __init__(self, log, fail, path=""):
        self._log, self._fail, self._path = log, fail, path

    def __getattr__(self, name):
        if name in ("tracks", "listings", "details", "images", "bundles", "testers"):
            return lambda: Node(self._log, self._fail, name)
        full = f"{self._path}.{name}"

        def call(**kwargs):
            self._log.append((full, kwargs))
            return Call(self._log, full, self._fail)

        return call


class Fake:
    def __init__(self, fail=None):
        self.log = []
        self.root = Node(self.log, fail or {})

    def names(self):
        return [n for n, _ in self.log]

    def get(self, name):
        return [kw for n, kw in self.log if n == name]

    def edits(self):
        return Node(self.log, self.root._fail, "edits")

    def applications(self):
        return Node(self.log, self.root._fail, "applications")


def csv_text(collects="FALSE"):
    rows = [
        HEADER,
        f"PSL_DATA_COLLECTION_COLLECTS_PERSONAL_DATA,,{collects},REQUIRED,Does your app collect?",
        "PSL_DATA_COLLECTION_ENCRYPTED_IN_TRANSIT,,,MAYBE_REQUIRED,Encrypted?",
        "PSL_DATA_COLLECTION_USER_REQUEST_DELETE,,,MAYBE_REQUIRED,Delete?",
        "PSL_DATA_TYPES_PERSONAL,PSL_NAME,,MULTIPLE_CHOICE,Name",
    ]
    return "\r\n".join(rows) + "\r\n"


class PlayTracksTest(unittest.TestCase):
    def setUp(self):
        self.tmp = pathlib.Path(tempfile.mkdtemp())
        self.addCleanup(lambda: __import__("shutil").rmtree(self.tmp, ignore_errors=True))
        self.listing = self.tmp / "listing.json"
        self.listing.write_text(
            json.dumps(
                {
                    "title": "elements",
                    "shortDescription": "short",
                    "fullDescription": "full",
                    "contactEmail": "help@example.com",
                    "contactWebsite": "https://elements-launch.vercel.app",
                    "releaseNotes": "notes from listing",
                }
            )
        )
        self.csv = self.tmp / "ds.csv"
        self.csv.write_text(csv_text())
        self.aab = self.tmp / "app.aab"
        self.aab.write_bytes(b"aab")
        self.assets = self.tmp / "assets"
        (self.assets / "phone-screenshots").mkdir(parents=True)
        png(self.assets / "icon.png", 512, 512, alpha=True)
        png(self.assets / "feature-graphic.png", 1024, 500)
        for n in range(2):
            png(self.assets / "phone-screenshots" / f"{n}.png", 1080, 1920)
        pt.media = lambda path, mime: ("media", str(path), mime)

    def run_cmd(self, fake, *argv):
        out, err = io.StringIO(), io.StringIO()
        original = pt.service
        pt.service = lambda: fake
        try:
            with contextlib.redirect_stdout(out), contextlib.redirect_stderr(err):
                pt.main(list(argv))
        finally:
            pt.service = original
        return out.getvalue(), err.getvalue()

    def test_listing_updates_listing_and_contact_then_commits(self):
        fake = Fake()
        self.run_cmd(fake, "listing", "--listing", str(self.listing))
        self.assertEqual(fake.names(), ["edits.insert", "listings.update", "details.patch", "edits.commit"])
        listing = fake.get("listings.update")[0]
        self.assertEqual(listing["language"], "en-US")
        self.assertEqual(listing["body"]["title"], "elements")
        self.assertEqual(
            fake.get("details.patch")[0]["body"],
            {"contactEmail": "help@example.com", "contactWebsite": "https://elements-launch.vercel.app"},
        )

    def test_listing_rejects_over_limit_before_any_call(self):
        data = json.loads(self.listing.read_text())
        data["shortDescription"] = "x" * 81
        data["title"] = "t" * 31
        self.listing.write_text(json.dumps(data))
        fake = Fake()
        with self.assertRaises(SystemExit) as raised:
            self.run_cmd(fake, "listing", "--listing", str(self.listing))
        self.assertIn("shortDescription is 81 chars", str(raised.exception))
        self.assertIn("title is 31 chars", str(raised.exception))
        self.assertEqual(fake.log, [])

    def test_listing_refuses_placeholder_contact_email(self):
        data = json.loads(self.listing.read_text())
        data["contactEmail"] = "x@example.invalid"
        self.listing.write_text(json.dumps(data))
        fake = Fake()
        with self.assertRaises(SystemExit):
            self.run_cmd(fake, "listing", "--listing", str(self.listing))
        self.assertEqual(fake.log, [])

    def test_images_delete_then_upload_each_type(self):
        fake = Fake()
        self.run_cmd(fake, "images", "--assets-dir", str(self.assets))
        self.assertEqual(
            fake.names(),
            ["edits.insert"]
            + ["images.deleteall", "images.upload"]
            + ["images.deleteall", "images.upload"]
            + ["images.deleteall", "images.upload", "images.upload"]
            + ["edits.commit"],
        )
        self.assertEqual([c["imageType"] for c in fake.get("images.deleteall")], ["icon", "featureGraphic", "phoneScreenshots"])

    def test_images_validate_exact_sizes_before_api_call(self):
        png(self.assets / "icon.png", 500, 512)
        png(self.assets / "feature-graphic.png", 1024, 500, alpha=True)
        png(self.assets / "phone-screenshots" / "0.png", 1000, 3000)
        fake = Fake()
        with self.assertRaises(SystemExit) as raised:
            self.run_cmd(fake, "images", "--assets-dir", str(self.assets))
        message = str(raised.exception)
        self.assertIn("icon.png is 500x512", message)
        self.assertIn("alpha channel", message)
        self.assertIn("exceeds 2x", message)
        self.assertEqual(fake.log, [])

    def test_data_safety_posts_csv_through_applications_client(self):
        fake = Fake()
        self.run_cmd(fake, "data-safety", "--csv", str(self.csv))
        self.assertEqual(fake.names(), ["applications.dataSafety"])
        call = fake.get("applications.dataSafety")[0]
        self.assertEqual(call["packageName"], "com.z0.elements")
        self.assertEqual(call["body"], {"safetyLabels": self.csv.read_text()})

    def test_data_safety_rejects_bad_header_value_and_missing_answer(self):
        self.csv.write_text(csv_text().replace("Question ID (machine readable)", "Question"))
        with self.assertRaises(SystemExit):
            self.run_cmd(Fake(), "data-safety", "--csv", str(self.csv), "--dry-run")
        self.csv.write_text(csv_text(collects="MAYBE"))
        with self.assertRaises(SystemExit) as raised:
            self.run_cmd(Fake(), "data-safety", "--csv", str(self.csv), "--dry-run")
        self.assertIn("must be TRUE, FALSE or empty", str(raised.exception))
        self.csv.write_text(csv_text(collects=""))
        with self.assertRaises(SystemExit) as raised:
            self.run_cmd(Fake(), "data-safety", "--csv", str(self.csv), "--dry-run")
        self.assertIn("COLLECTS_PERSONAL_DATA must be TRUE or FALSE", str(raised.exception))

    def test_data_safety_collected_requires_follow_up_answers(self):
        self.csv.write_text(csv_text(collects="TRUE"))
        with self.assertRaises(SystemExit) as raised:
            self.run_cmd(Fake(), "data-safety", "--csv", str(self.csv), "--dry-run")
        self.assertIn("required when data is collected", str(raised.exception))

    def test_upload_sends_release_notes_from_text_and_file(self):
        fake = Fake()
        self.run_cmd(fake, "upload", str(self.aab), "--track", "alpha", "--release-notes", "hello")
        release = fake.get("tracks.update")[0]["body"]["releases"][0]
        self.assertEqual(release["releaseNotes"], [{"language": "en-US", "text": "hello"}])
        self.assertEqual(release["versionCodes"], ["2026120802"])
        notes = self.tmp / "notes.txt"
        notes.write_text("from file\n")
        fake = Fake()
        self.run_cmd(fake, "upload", str(self.aab), "--release-notes-file", str(notes))
        self.assertEqual(fake.get("tracks.update")[0]["body"]["releases"][0]["releaseNotes"][0]["text"], "from file")

    def test_upload_rejects_notes_over_500(self):
        with self.assertRaises(SystemExit):
            self.run_cmd(Fake(), "upload", str(self.aab), "--release-notes", "x" * 501)

    def test_upload_status_draft_is_sent_as_is(self):
        fake = Fake()
        self.run_cmd(fake, "upload", str(self.aab), "--status", "draft")
        self.assertEqual(fake.get("tracks.update")[0]["body"]["releases"][0]["status"], "draft")

    def test_completed_on_draft_app_retries_as_draft_when_track_update_rejects(self):
        fake = Fake({"tracks.update": [HttpError("Only releases with status draft may be created on draft app.")]})
        _out, err = self.run_cmd(fake, "upload", str(self.aab))
        statuses = [c["body"]["releases"][0]["status"] for c in fake.get("tracks.update")]
        self.assertEqual(statuses, ["completed", "draft"])
        self.assertEqual(fake.names().count("edits.delete"), 1)
        self.assertEqual(fake.names().count("edits.commit"), 1)
        self.assertIn("still a draft", err)

    def test_completed_on_draft_app_retries_as_draft_when_commit_rejects(self):
        fake = Fake({"edits.commit": [HttpError("Only releases with status draft may be created on draft app.")]})
        self.run_cmd(fake, "upload", str(self.aab))
        statuses = [c["body"]["releases"][0]["status"] for c in fake.get("tracks.update")]
        self.assertEqual(statuses, ["completed", "draft"])

    def test_other_errors_are_not_swallowed_and_edit_is_deleted(self):
        fake = Fake({"tracks.update": [HttpError("quota exceeded")]})
        with self.assertRaises(HttpError):
            self.run_cmd(fake, "upload", str(self.aab))
        self.assertEqual(fake.names().count("edits.delete"), 1)
        self.assertEqual(fake.names().count("edits.commit"), 0)

    def test_sync_all_dry_run_needs_no_credentials_and_makes_no_calls(self):
        original = pt.service
        pt.service = lambda: self.fail("dry-run must not build a client")
        out = io.StringIO()
        try:
            with contextlib.redirect_stdout(out):
                pt.main(
                    ["sync-all", "--listing", str(self.listing), "--csv", str(self.csv), "--aab", str(self.aab), "--dry-run"]
                )
        finally:
            pt.service = original
        text = out.getvalue()
        self.assertIn("dry-run: sync-all", text)
        self.assertIn("images skipped", text)
        self.assertIn("sha256=", text)

    def test_sync_all_dry_run_validates_assets_when_given(self):
        png(self.assets / "icon.png", 100, 100)
        with self.assertRaises(SystemExit):
            self.run_cmd(
                Fake(),
                "sync-all", "--listing", str(self.listing), "--csv", str(self.csv), "--aab", str(self.aab),
                "--assets-dir", str(self.assets), "--dry-run",
            )  # fmt: skip

    def test_sync_all_runs_data_safety_then_one_edit_then_readback(self):
        fake = Fake()
        self.run_cmd(
            fake,
            "sync-all", "--listing", str(self.listing), "--csv", str(self.csv), "--aab", str(self.aab),
            "--assets-dir", str(self.assets), "--track", "alpha",
        )  # fmt: skip
        names = fake.names()
        self.assertEqual(names[0], "applications.dataSafety")
        self.assertEqual(names.count("edits.insert"), 2)
        sync_edit = names[1 : names.index("edits.commit") + 1]
        self.assertEqual(sync_edit[0], "edits.insert")
        for step in ("listings.update", "details.patch", "images.upload", "bundles.upload", "tracks.update"):
            self.assertIn(step, sync_edit)
        self.assertLess(sync_edit.index("listings.update"), sync_edit.index("tracks.update"))
        release = fake.get("tracks.update")[0]["body"]["releases"][0]
        self.assertEqual(release["releaseNotes"][0]["text"], "notes from listing")
        self.assertEqual(names[-4:], ["edits.insert", "testers.get", "tracks.get", "edits.delete"])

    def test_listing_patches_details_never_update(self):
        fake = Fake()
        self.run_cmd(fake, "listing", "--listing", str(self.listing))
        self.assertEqual(len(fake.get("details.patch")), 1)
        self.assertEqual(fake.get("details.update"), [])

    def test_media_uploads_in_8mb_resumable_chunks(self):
        seen = {}

        class FakeUpload:
            def __init__(self, filename, **kwargs):
                seen.update(kwargs)

        module = types.ModuleType("googleapiclient.http")
        module.MediaFileUpload = FakeUpload
        with mock.patch.dict(sys.modules, {"googleapiclient": types.ModuleType("googleapiclient"), "googleapiclient.http": module}):
            ORIGINAL_MEDIA("x.aab", "application/octet-stream")
        self.assertEqual(seen["chunksize"], 8 * 1024 * 1024)
        self.assertTrue(seen["resumable"])

    def test_main_raises_socket_timeout_to_300s(self):
        before = socket.getdefaulttimeout()
        self.addCleanup(socket.setdefaulttimeout, before)
        socket.setdefaulttimeout(60)
        self.run_cmd(Fake(), "listing", "--listing", str(self.listing))
        self.assertEqual(socket.getdefaulttimeout(), 300)

    def test_images_accept_store_assets_naming(self):
        store = self.tmp / "store-assets"
        (store / "screenshots").mkdir(parents=True)
        png(store / "icon-512.png", 512, 512)
        png(store / "feature-graphic-1024x500.png", 1024, 500)
        for n in range(2):
            png(store / "screenshots" / f"{n}.png", 1080, 1920)
        found = pt.load_assets(store)
        self.assertEqual(found["icon"][0].name, "icon-512.png")
        self.assertEqual(found["featureGraphic"][0].name, "feature-graphic-1024x500.png")
        self.assertEqual(len(found["phoneScreenshots"]), 2)
        fake = Fake()
        self.run_cmd(fake, "images", "--assets-dir", str(store))
        self.assertEqual(len(fake.get("images.upload")), 4)


if __name__ == "__main__":
    unittest.main()
