"""Use real V1 reports and storage only inside a newly created disposable studio."""

import hashlib
import os
import secrets
import subprocess
import sys
from pathlib import Path
from uuid import UUID

import django
from django.apps import apps
from django.conf import settings
from django.core.management import call_command
from django.db import connection
from django.test import Client

ROOT = Path(__file__).resolve().parents[1]
EDIT = "Saved after return to V1"


def version(directory: Path) -> str:
    hasher = hashlib.sha256()
    for path in [directory / "previous.sqlite3", *sorted((directory / "media/resources").iterdir())]:
        hasher.update(path.name.encode())
        hasher.update(path.read_bytes())
    return hasher.hexdigest()


def reopen() -> None:
    # Use the V1 URL configuration and request handlers for both sides of the report.
    teacher = Client(enforce_csrf_checks=True)
    student = Client(enforce_csrf_checks=True)
    assert teacher.login(username="tutor", password="Synthetic-only-411")
    assert student.login(username="learner", password="Synthetic-only-411")
    url = "/1/2027-02/"
    report = teacher.get(url).json()
    assert report["draft"]["goals"] == "private draft"
    assert report["published"]["achievements"] == "published"
    figure = apps.get_model("studio.Block")._base_manager.get(pk=3)
    with figure.file.open("rb") as file:
        assert hashlib.sha256(file.read()).hexdigest() == figure.file_sha256
    result = teacher.post(
        url + "save/",
        {"revision": report["revision"], "draft": {"goals": EDIT}},
        content_type="application/json",
        HTTP_X_CSRFTOKEN=teacher.cookies["csrftoken"].value,
    )
    assert result.status_code == 200 and result.json()["revision"] == report["revision"] + 1
    assert teacher.get(url).json()["draft"]["goals"] == EDIT
    public = student.get(url).json()
    assert "draft" not in public and public["published"]["achievements"] == "published"
    teacher.logout()
    student.logout()


def snapshot(directory: Path, run: UUID, resume: bool) -> None:
    folder = directory / f"v1-{run.hex}"
    media = folder / "media"
    db = folder / "previous.sqlite3"
    if resume:
        if folder.is_symlink() or db.is_symlink() or (folder / "closed").read_text() != version(folder):
            raise RuntimeError("The closed V1 copy was changed before rollback")
    else:
        folder.mkdir(mode=0o700, exist_ok=False)
        media.mkdir(mode=0o700)
    sys.path[:0] = [str(ROOT / "legacy/apps/backend"), str(ROOT / "backend")]
    settings.configure(
        SECRET_KEY=secrets.token_urlsafe(48),
        ALLOWED_HOSTS=["testserver"],
        DEFAULT_AUTO_FIELD="django.db.models.BigAutoField",
        USE_TZ=True,
        TIME_ZONE="UTC",
        ROOT_URLCONF="studio.reports",
        DATABASES={"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": db}},
        MEDIA_ROOT=media,
        INSTALLED_APPS=[
            "django.contrib.auth",
            "django.contrib.contenttypes",
            "django.contrib.sessions",
            "studio",
        ],
        MIDDLEWARE=[
            "django.contrib.sessions.middleware.SessionMiddleware",
            "django.middleware.csrf.CsrfViewMiddleware",
            "django.contrib.auth.middleware.AuthenticationMiddleware",
        ],
    )
    django.setup()
    if resume:
        reopen()
    else:
        from transfer.fixture import populate

        call_command("migrate", interactive=False, verbosity=0)
        populate(media)
    connection.close()
    before = version(folder)
    if not resume:
        (folder / "closed").write_text(before)
    subprocess.run(
        [
            sys.executable,
            "-B",
            str(Path(__file__).with_name("export_v1.py")),
            "--sqlite",
            str(db),
            "--media-root",
            str(media),
            "--output",
            str(directory / ("after" if resume else "before")),
        ],
        check=True,
    )
    assert version(folder) == before


if __name__ == "__main__":
    if os.environ.get("V2_ENV") != "test" or sys.argv[1] not in ("create", "resume"):
        raise SystemExit("V2_ENV=test and a disposable drill directory are required")
    snapshot(Path(sys.argv[2]).resolve(strict=True), UUID(sys.argv[3]), sys.argv[1] == "resume")
