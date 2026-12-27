"""Use a fresh, synthetic V1 demo and an isolated copy of the V2 settings."""

import os
import shutil
import sqlite3
import subprocess
import sys
import tempfile
import unittest
from contextlib import closing
from pathlib import Path
from unittest.mock import patch

import playground
from PIL import Image


def demo(root: Path) -> None:
    source = playground.ROOT.parent
    (root / "infra").mkdir()
    for name in ("dev.py", "seed_demo.py"):
        shutil.copyfile(source / "infra" / name, root / "infra" / name)
    shutil.copytree(source / "apps/backend/config", root / "apps/backend/config")
    (root / "apps/backend/studio").symlink_to(source / "apps/backend/studio", target_is_directory=True)
    subprocess.run(
        [sys.executable, "-B", "-c", "from dev import prepare; prepare()"],
        cwd=root / "infra",
        env=playground.clean_env(),
        check=True,
    )
    shutil.copytree(source / "v2/backend/config", root / "v2/backend/config")
    shutil.copyfile(source / "v2/backend/manage.py", root / "v2/backend/manage.py")
    for name in ("shared", "modules", "readmodels", "workflows", "transfer", "recovery"):
        (root / "v2/backend" / name).symlink_to(source / "v2/backend" / name, target_is_directory=True)
    (root / "v2/tools").symlink_to(source / "v2/tools", target_is_directory=True)


class PlaygroundTest(unittest.TestCase):
    def test_import_once(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            demo(root)
            source = root / ".local/playground"
            target = root / "v2/.runtime/playground"
            picture = source / "media/picture.png"
            picture.parent.mkdir()
            Image.new("RGB", (4, 4), "navy").save(picture)
            for name in ("password.txt", "django.key"):
                (source / name).unlink()
            ambient = {"V2_ENV": "production", "V2_REDIS_URL": "unused", "V2_POSTGRES_HOST": "unused"}
            with (
                patch.object(playground, "ROOT", root / "v2"),
                patch.dict(os.environ, ambient),
                closing(sqlite3.connect(source / "db.sqlite3")) as live,
            ):
                live.execute("PRAGMA journal_mode=WAL")
                live.execute("UPDATE auth_user SET username='changed' WHERE username='student'")
                live.execute(
                    "UPDATE studio_block SET kind='file', file='picture.png', filename='picture.png' "
                    "WHERE kind='text'"
                )
                live.execute(
                    "UPDATE auth_user SET last_login='2026-01-02 15:00:00' WHERE username='teacher'"
                )
                live.commit()
                before = live.execute("PRAGMA data_version").fetchone()
                env = playground.prepare()
                self.assertEqual(live.execute("PRAGMA data_version").fetchone(), before)
                self.assertEqual(env["V2_INSTANCE"], "playground")
                self.assertEqual(env["V2_ENV"], "development")
                self.assertNotIn("V2_REDIS_URL", env)
                self.assertNotIn("V2_POSTGRES_HOST", env)
                self.assertEqual((target / "django.key").stat().st_mode & 0o777, 0o600)
                (copied,) = (target / "media/objects").iterdir()
                self.assertEqual(copied.read_bytes(), picture.read_bytes())
                with closing(sqlite3.connect(target / "studio.sqlite3")) as db:
                    self.assertEqual(
                        {name for (name,) in db.execute("SELECT username FROM auth_user")},
                        {"admin", "teacher", "changed"},
                    )
                    self.assertIsNone(
                        db.execute(
                            "SELECT last_login FROM auth_user WHERE username='teacher'"
                        ).fetchone()[0]
                    )
                    db.execute("UPDATE auth_user SET username='edited' WHERE username='changed'")
                    db.commit()
                    with patch.object(playground, "export_demo", side_effect=AssertionError):
                        second = playground.prepare()
                    self.assertEqual(second["V2_SECRET_KEY"], env["V2_SECRET_KEY"])
                    self.assertEqual(
                        db.execute("SELECT count(*) FROM auth_user WHERE username='edited'").fetchone(),
                        (1,),
                    )

    def test_refuse_unmarked_database(self) -> None:
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory).resolve()
            source = root / ".local/playground"
            source.mkdir(parents=True)
            (source / "db.sqlite3").touch()
            with (
                patch.object(playground, "ROOT", root / "v2"),
                self.assertRaisesRegex(SystemExit, "marker"),
            ):
                playground.prepare()
            self.assertFalse((root / "v2/.runtime").exists())
