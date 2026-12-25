"""No network or installation credentials. A real S3 gateway is exercised by infra/ci_stack.py."""

import io
import os
import runpy
import tarfile
import tempfile
from pathlib import Path
from unittest.mock import MagicMock, patch

from botocore.exceptions import ClientError
from django.core.exceptions import ImproperlyConfigured
from django.core.files.base import ContentFile
from django.core.files.storage import FileSystemStorage
from django.core.management.base import CommandError
from django.test import SimpleTestCase, TestCase

from studio.management.commands.media_backup import write_archive
from studio.management.commands.media_check import checked_keys, private_storage
from studio.management.commands.media_import import copy_object, import_archive, import_volume
from studio.models import Attempt, Block, Material, Snapshot
from studio.storage import PROBE, PrivateStorage, media_key


def error(status):
    return ClientError(
        {
            "Error": {"Code": str(status), "Message": "private provider detail"},
            "ResponseMetadata": {"HTTPStatusCode": status},
        },
        "Test",
    )


class ObjectConfiguration(SimpleTestCase):
    def config(self, **changes):
        env = {
            "SECRET_KEY": "test" * 16,
            "MEDIA_STORAGE": "s3",
            "S3_REGION": "us-east-1",
            "S3_BUCKET": "test-media",
            "S3_ENDPOINT": "http://objects:8333",
            "S3_ACCESS_KEY": "fixture",
            "S3_SECRET_KEY": "fixture",
        }
        with patch.dict(os.environ, env | changes, clear=True):
            return runpy.run_module("config.settings")

    def test_require_complete_private_configuration(self):
        for changes in (
            {"MEDIA_STORAGE": "unknown"},
            {"S3_SECRET_KEY": ""},
            {"S3_ACCESS_KEY": " "},
            {"S3_REGION": ""},
            {"S3_BUCKET": "test,another"},
            {"S3_ENDPOINT": "http://remote.example"},
            {"S3_ENDPOINT": "https://user:pass@remote.example"},
            {"S3_ENDPOINT": "https://remote.example/subpath"},
            {"MEDIA_STORAGE": "filesystem", "ENABLE_HTTPS": "1", "POSTGRES_HOST": "db"},
            {"DILMS_PLAYGROUND": "1"},
        ):
            with self.subTest(changes=changes), self.assertRaises(ImproperlyConfigured):
                self.config(**changes)

    def test_local_and_cloud_backends(self):
        for endpoint in ("http://objects:8333", "https://s3.example.org"):
            self.assertEqual(
                self.config(S3_ENDPOINT=endpoint)["STORAGES"]["default"]["BACKEND"],
                "studio.storage.PrivateStorage",
            )
        self.assertNotIn("STORAGES", self.config(MEDIA_STORAGE="filesystem"))
        with self.assertRaises(CommandError):
            private_storage()


class PrivateObjects(SimpleTestCase):
    def setUp(self):
        self.session = self.enterContext(patch("studio.storage.Session")).return_value
        self.storage = PrivateStorage(
            endpoint="https://s3.example.org",
            bucket="test-media",
            region="region",
            access_key="fixture",
            secret_key="fixture",
        )
        self.api = self.storage.client
        self.key = "resources/lesson"

    def test_conditional_put_seekable_read_and_no_direct_urls(self):
        self.api.head_object.side_effect = error(404)
        upload = ContentFile(b"fixture")
        self.assertEqual(self.storage.save(self.key, upload), self.key)
        self.api.put_object.assert_called_once_with(
            Bucket="test-media", Key=self.key, Body=upload, IfNoneMatch="*"
        )
        data = b"x" * 550000
        body = io.BytesIO(data)
        self.api.get_object.return_value = {"Body": body, "ContentLength": len(data)}
        with self.storage.open(self.key) as file:
            self.assertTrue(body.closed)
            self.assertEqual(file.size, len(data))
            self.assertEqual(file.read(), data)
        with self.assertRaises(NotImplementedError):
            self.storage.url(self.key)
        self.storage.delete(self.key)
        self.api.delete_object.assert_called_once_with(Bucket="test-media", Key=self.key)

    def test_denial_and_short_download_do_not_look_like_missing_keys(self):
        self.api.head_object.side_effect = error(403)
        with self.assertRaises(OSError) as exc:
            self.storage.save(self.key, ContentFile(b"fixture"))
        self.assertNotIn("private provider detail", str(exc.exception))
        self.api.put_object.assert_not_called()
        self.api.get_object.return_value = {"Body": io.BytesIO(b"short"), "ContentLength": 10}
        with self.assertRaises(OSError):
            self.storage.open(self.key)

    def test_globally_public_or_partially_public_bucket_refused(self):
        anonymous = MagicMock(spec=["list_objects_v2", "get_object", "close"])
        self.session.client.return_value = anonymous
        for public in ("list", "get", None):
            anonymous.close.reset_mock()
            self.api.get_object.return_value = {"Body": io.BytesIO(b"dilms")}
            anonymous.list_objects_v2.side_effect = None if public == "list" else error(403)
            anonymous.get_object.side_effect = None if public == "get" else error(403)
            if public:
                with self.assertRaises(PermissionError):
                    self.storage.check_private()
            else:
                self.storage.check_private()
            anonymous.close.assert_called_once_with()

    def test_paginated_listing_and_unsafe_names(self):
        self.api.get_paginator.return_value.paginate.return_value = [
            {"Contents": [{"Key": PROBE}, {"Key": self.key}]},
            {"Contents": [{"Key": "resources/second"}]},
        ]
        self.assertEqual(list(self.storage.iter_keys()), [self.key, "resources/second"])
        for name in ("../file", "resources/../file", "/etc/passwd", PROBE, "other/asset"):
            with self.assertRaises(ValueError):
                media_key(name)


class PortableMedia(TestCase):
    def setUp(self):
        self.root = Path(self.enterContext(tempfile.TemporaryDirectory()))
        self.store = FileSystemStorage(location=self.root / "bucket")
        self.old = self.root / "old"
        (self.old / "resources").mkdir(parents=True)
        self.current, self.historical, self.voice = [
            "resources/" + name for name in ("now", "old", "voice")
        ]
        for name in (self.current, self.historical, self.voice):
            (self.old / name).write_bytes(name.encode())
        self.store.iter_keys = lambda: iter((self.current, self.historical, self.voice))
        block = Block.objects.create(
            material=Material.objects.create(title="Fixture"),
            kind="file",
            position=1,
            file=self.current,
        )
        Snapshot.objects.create(block=block, payload={"file": self.historical})
        Attempt.objects.create(
            block=block, request_id="fixture", audio=self.voice, value="recording", assisted=False
        )

    def test_repeatable_disk_import_and_portable_roundtrip(self):
        for _ in range(2):
            self.assertEqual(import_volume(self.store, self.old), 3)
        output = io.BytesIO()
        write_archive(self.store, output)
        output.seek(0)
        restored = FileSystemStorage(location=self.root / "restored")
        self.assertEqual(import_archive(restored, output), 3)
        for key in self.store.iter_keys():
            with restored.open(key) as stream:
                self.assertEqual(stream.read(), key.encode())
        with self.assertRaises(CommandError):
            copy_object(restored, self.current, io.BytesIO(b"changed"))
        self.assertEqual((self.root / "restored" / self.current).read_bytes(), self.current.encode())

    def test_unattached_uploads_are_never_read_or_archived(self):
        import_volume(self.store, self.old)
        expected = set(self.store.iter_keys())
        self.store.iter_keys = lambda: iter(["resources/rejected", *expected])
        output = io.BytesIO()
        write_archive(self.store, output)
        output.seek(0)
        with tarfile.open(fileobj=output) as archive:
            self.assertEqual(set(archive.getnames()), expected)

    def test_all_references_are_required(self):
        for missing in (self.current, self.historical, self.voice):
            present = {self.current, self.historical, self.voice} - {missing}
            with self.subTest(missing=missing), self.assertRaises(CommandError):
                list(checked_keys(MagicMock(iter_keys=MagicMock(return_value=iter(present)))))

    def test_legacy_tar_and_hostile_members(self):
        for path in ("./resources/file", "../escape", "/resources/key"):
            source = io.BytesIO()
            with tarfile.open(fileobj=source, mode="w") as archive:
                item = tarfile.TarInfo(path)
                item.size = 3
                archive.addfile(item, io.BytesIO(b"abc"))
            source.seek(0)
            if path.startswith("./"):
                self.assertEqual(import_archive(self.store, source), 1)
            else:
                with self.assertRaises(ValueError):
                    import_archive(self.store, source)
