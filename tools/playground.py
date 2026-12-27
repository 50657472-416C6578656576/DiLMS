"""Start the loopback V2 playground, importing the existing V1 demo only once."""

import json
import os
import secrets
import shutil
import signal
import sqlite3
import subprocess
import sys
import tempfile
import time
from contextlib import closing
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
LOOPBACK = "127.0.0.1"
API_PORT = 8021
WEB_PORT = 5174
ROLES = ("teacher.localhost", "student.localhost", "admin.localhost")
HOSTS = (*ROLES, "localhost", LOOPBACK)


def clean_env() -> dict[str, str]:
    return {key: os.environ[key] for key in ("PATH", "HOME", "TMPDIR") if key in os.environ}


def backend_env(secret: str) -> dict[str, str]:
    return clean_env() | {
        "V2_ENV": "development",
        "V2_INSTANCE": "playground",
        "V2_HOSTS": ",".join(HOSTS),
        "V2_ORIGINS": ",".join(f"http://{host}:{WEB_PORT}" for host in HOSTS),
        "V2_SECRET_KEY": secret,
    }


def manage(env: dict[str, str], *args: str) -> None:
    subprocess.run([sys.executable, "-B", "manage.py", *args], cwd=ROOT / "backend", env=env, check=True)


def export_demo(work: Path) -> tuple[Path, str]:
    source = ROOT / "legacy" / ".local" / "playground"
    database = source / "db.sqlite3"
    media = source / "media"
    if not database.is_file() or database.resolve() != database or media.resolve() != media:
        raise SystemExit(
            "Expected the local V1 demo at legacy/.local/playground/db.sqlite3 (no symlinks)."
        )
    snapshot = work / "snapshot.sqlite3"
    with (
        closing(sqlite3.connect(database.as_uri() + "?mode=ro", uri=True)) as live,
        closing(sqlite3.connect(snapshot)) as copy,
    ):
        live.backup(copy)
        if (
            not copy.execute(
                "SELECT 1 FROM sqlite_master WHERE type='table' AND name='playground_seed'"
            ).fetchone()
            or not copy.execute("SELECT 1 FROM playground_seed WHERE id=1").fetchone()
        ):
            raise SystemExit("Missing V1 playground marker. Refusing to import this database.")
    if not media.exists():
        # V1 creates media only when the first file is uploaded.
        media = work / "empty-media"
        media.mkdir()
    output = work / "export"
    result = subprocess.run(
        [
            sys.executable,
            "-B",
            str(ROOT / "tools/export_v1.py"),
            "--sqlite",
            str(snapshot),
            "--media-root",
            str(media),
            "--output",
            str(output),
        ],
        env=clean_env(),
        check=True,
        stdout=subprocess.PIPE,
        text=True,
    )
    return output, json.loads(result.stdout)["manifest_sha256"]


def prepare() -> dict[str, str]:
    runtime = ROOT / ".runtime" / "playground"
    key = runtime / "django.key"
    verified = runtime / "verified"
    database = runtime / "studio.sqlite3"
    if any(path.resolve() != path for path in (key, database, verified, runtime / "media")):
        raise SystemExit("Symlinks are not allowed in the V2 playground paths.")
    if runtime.exists():
        if not all(path.is_file() for path in (database, verified, key)):
            raise SystemExit("Incomplete V2 playground. Check .runtime/playground before restarting.")
        if key.stat().st_mode & 0o077:
            raise SystemExit("Expected private permissions (0600) on the V2 playground key.")
        secret = key.read_text().strip()
        if len(secret) < 48:
            raise SystemExit("Invalid V2 playground key.")
        env = backend_env(secret)
        manage(env, "migrate", "--noinput")
        return env

    with tempfile.TemporaryDirectory(prefix="v2-playground-") as directory:
        output, digest = export_demo(Path(directory))
        # Exclusive creation keeps concurrent launches out until verification has succeeded.
        runtime.mkdir(mode=0o700, parents=True)
        try:
            secret = secrets.token_urlsafe(48)
            with key.open("x") as stream:
                os.fchmod(stream.fileno(), 0o600)
                stream.write(secret + "\n")
            env = backend_env(secret)
            manage(env, "migrate", "--noinput")
            for command in ("import_v1", "verify_v1"):
                manage(env | {"V2_MAINTENANCE": "1"}, command, str(output), "--manifest-sha256", digest)
            verified.touch(exist_ok=False)
        except BaseException:
            # Only this newly created, never served target is disposable.
            shutil.rmtree(runtime)
            raise
        return env


def serve(env: dict[str, str]) -> None:
    api = [
        sys.executable,
        "-B",
        "-m",
        "uvicorn",
        "config.asgi:application",
        "--host",
        LOOPBACK,
        "--port",
        str(API_PORT),
        "--lifespan",
        "off",
        "--no-access-log",
    ]
    vite = [
        "node",
        "node_modules/vite/bin/vite.js",
        "--host",
        LOOPBACK,
        "--port",
        str(WEB_PORT),
        "--strictPort",
    ]
    frontend = clean_env() | {"V2_API_ORIGIN": f"http://{LOOPBACK}:{API_PORT}"}
    children: list[subprocess.Popen[bytes]] = []
    try:
        children.append(subprocess.Popen(api, cwd=ROOT / "backend", env=env))
        children.append(subprocess.Popen(vite, cwd=ROOT / "frontend", env=frontend))
        for host in ROLES:
            print(f"http://{host}:{WEB_PORT}/", flush=True)
        while all(child.poll() is None for child in children):
            time.sleep(0.5)
        raise SystemExit("A V2 playground server exited. See its log above.")
    finally:
        for child in children:
            if child.poll() is None:
                child.terminate()
        for child in children:
            try:
                child.wait(timeout=8)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


if __name__ == "__main__":
    os.umask(0o077)
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        serve(prepare())
    except KeyboardInterrupt:
        pass
