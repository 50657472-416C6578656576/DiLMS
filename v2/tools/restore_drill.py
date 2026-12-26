"""Exercise cold V1 import and V2 logical recovery on disposable local installations."""

import json
import os
import subprocess
import sys
import tempfile
from pathlib import Path
from time import perf_counter
from unittest.mock import patch
from uuid import uuid4

from lab import BACKEND, ROOT, manage, studio
from rollback_v1 import EDIT


def configure() -> None:
    import django

    if os.environ.get("V2_ENV") != "test":
        raise RuntimeError("Only a disposable test studio is supported")
    sys.path.insert(0, str(BACKEND))
    os.environ.update(DJANGO_SETTINGS_MODULE="config.settings", V2_HOSTS="testserver")
    django.setup()


def interrupt(source: Path, signature: str) -> None:
    configure()
    from django.conf import settings
    from django.core.management import call_command
    from django.core.management.base import CommandError
    from django.test import Client
    from modules.media.public import StoredObject
    from transfer.models import MigrationRun
    from transfer.snapshot import Rejected, Snapshot
    from transfer.store import require_empty

    def stop_after_upload(snapshot: Snapshot) -> None:
        assert StoredObject.objects.count() == len(snapshot.objects) == 2
        assert MigrationRun.objects.filter(run_id=snapshot.run).exists()
        raise Rejected("rehearsed_interruption")

    assert settings.MAINTENANCE
    require_empty()
    with patch("transfer.runner.verify", side_effect=stop_after_upload):
        try:
            call_command("import_v1", str(source), manifest_sha256=signature)
        except CommandError as error:
            assert str(error) == "rehearsed_interruption"
        else:
            raise RuntimeError("Interrupted transfer unexpectedly completed")
    require_empty()
    assert not MigrationRun.objects.exists()
    assert not any(file.is_file() for file in Path(settings.MEDIA_ROOT).rglob("*"))
    assert Client().post("/api/v2/students", {}, content_type="application/json").status_code == 503
    print("Interrupted after copying media. Target empty and V2 writes closed.", flush=True)


def probe(mutate: bool) -> None:
    configure()
    from django.contrib.sessions.models import Session
    from django.test import Client
    from modules.classroom.public import ChatMessage
    from modules.identity.public import Student
    from modules.media.public import Asset
    from modules.practice.public import Attempt

    assert not Session.objects.exists()
    assert ChatMessage.objects.filter(body=None, epoch=None, legacy=True).exists()
    assert Attempt.objects.count() == 6
    asset = Asset.objects.get(block_revision_id=3)
    for name, status in (("tutor", 200), ("learner", 200), ("another", 404), ("support", 403)):
        client = Client()
        assert client.login(username=name, password="Synthetic-only-411")
        room = client.get("/api/v2/lessons/1/room")
        assert room.status_code == status
        assert client.get(f"/api/v2/assets/{asset.pk}").status_code == status
        report = client.get("/api/v2/students/1/reports/2027-02")
        assert report.status_code == status
        if status == 200:
            assert report.json()["text"] == (EDIT if name == "tutor" else "published")
        if name == "learner":
            assert b"private_note" not in room.content and b"answer_key" not in room.content
        if name == "tutor" and mutate:
            result = client.post(
                "/api/v2/students",
                {"name": "After import", "timezone": "UTC"},
                content_type="application/json",
                HTTP_IDEMPOTENCY_KEY=str(uuid4()),
            )
            assert result.status_code == 201 and result.json()["id"] > 3
    assert Student.objects.filter(name="After import").count() == 1


def check(env: dict[str, str], action: str, *args: str) -> None:
    subprocess.run(
        [sys.executable, "-B", str(Path(__file__).resolve()), action, *args], env=env, check=True
    )


def timed(env: dict[str, str], *args: str) -> None:
    start = perf_counter()
    manage(env, *args)
    print(f"{args[0]} {perf_counter() - start:.3f}s", flush=True)


def rollback(env: dict[str, str], directory: Path) -> None:
    closed = env | {"V2_MAINTENANCE": "1"}
    run = str(uuid4())

    def export(action: str) -> str:
        result = subprocess.check_output(
            [sys.executable, "-B", str(ROOT / "tools/rollback_v1.py"), action, str(directory), run],
            env=env,
            text=True,
        )
        return str(json.loads(result)["manifest_sha256"])

    first = export("create")
    check(closed, "interrupt", str(directory / "before"), first)
    latest = export("resume")
    assert first != latest
    print(
        "V1 reopened. Teacher saved a new draft and student still sees the published copy.", flush=True
    )
    args = (str(directory / "after"), "--manifest-sha256", latest)
    timed(closed, "import_v1", *args)
    timed(closed, "import_v1", *args)
    timed(closed, "verify_v1", *args)


def drill(directory: Path) -> None:
    out = str(directory / "backup")
    with studio() as env:
        rollback(env, directory)
        check(env, "write")
        signature = subprocess.check_output(
            [sys.executable, "-B", "manage.py", "studio_copy", "backup", out],
            env=env | {"V2_MAINTENANCE": "1"},
            cwd=BACKEND,
            text=True,
        ).strip()
    with studio() as target:
        maintenance = target | {"V2_MAINTENANCE": "1"}
        args = ("studio_copy", "restore", out, "--manifest-sha256", signature)
        obj = next(Path(out).glob("media-*"))
        original = obj.read_bytes()
        obj.write_bytes(b"damaged")
        broken = subprocess.run(
            [sys.executable, "-B", "manage.py", *args], cwd=BACKEND, env=maintenance, capture_output=True
        )
        assert broken.returncode and b"Object integrity check failed" in broken.stderr
        obj.write_bytes(original)
        timed(maintenance, *args)
        check(target, "read")
    print("New write survived, no sessions restored, role checks and both media verified.")


if __name__ == "__main__":
    if sys.argv[1:2] == ["interrupt"]:
        interrupt(Path(sys.argv[2]), sys.argv[3])
    elif len(sys.argv) > 1:
        probe(sys.argv[1] == "write")
    else:
        with tempfile.TemporaryDirectory() as tmp:
            drill(Path(tmp))
