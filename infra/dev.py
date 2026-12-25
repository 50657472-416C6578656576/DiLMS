"""Start the isolated development studio with a single shared ASGI application."""

import json
import os
import secrets
import signal
import socket
import subprocess
import sys
import time
from http.client import HTTPConnection, HTTPException
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "apps" / "backend"
MCP = ROOT / "apps" / "mcp"
FRONTEND = ROOT / "apps" / "frontend"
WORK = ROOT / ".local" / "playground"


def local_secret(filename, size):
    path = WORK / filename
    if not path.exists():
        if (WORK / "db.sqlite3").exists():
            raise SystemExit(f"Existing playground is missing {filename}. Restore it before starting.")
        with path.open("x", encoding="utf-8") as file:
            file.write(secrets.token_urlsafe(size) + "\n")
    return path.read_text(encoding="utf-8").strip()


def prepare():
    # Ignore ambient production settings, including shell exports from other installations.
    os.umask(0o077)
    WORK.mkdir(mode=0o700, parents=True, exist_ok=True)
    for key in (
        "POSTGRES_HOST",
        "REDIS_URL",
        "SETUP_TOKEN",
        "ENABLE_HTTPS",
        "DEBUG",
        "MEDIA_ROOT",
        "MEDIA_STORAGE",
    ):
        os.environ.pop(key, None)
    os.environ.update(
        SECRET_KEY=local_secret("django.key", 48),
        DJANGO_SETTINGS_MODULE="config.playground",
        DILMS_PLAYGROUND="1",
    )
    password = local_secret("password.txt", 12)
    sys.path.insert(0, str(BACKEND))
    import django
    from django.core.management import call_command

    django.setup()
    from django.conf import settings
    from django.db import connections
    from seed_demo import seed_demo
    from studio.models import Lesson

    if settings.DATABASES["default"]["NAME"] != WORK / "db.sqlite3":
        raise RuntimeError("Unexpected playground database")
    call_command("migrate", interactive=False, verbosity=0)
    seed_demo(password)
    first = Lesson.objects.order_by("pk").values_list("pk", flat=True).first()
    connections.close_all()
    return settings.HOSTS, first


def check_ports():
    for port in (8010, 8011, 5180):
        with socket.socket() as sock:
            sock.setsockopt(socket.SOL_SOCKET, socket.SO_REUSEADDR, 1)
            try:
                sock.bind(("127.0.0.1", port))
            except OSError as exc:
                raise SystemExit(
                    f"Cannot use local port {port}. Is the playground already running?"
                ) from exc


def wait_ready(port, processes):
    deadline = time.monotonic() + 30
    while time.monotonic() < deadline and all(child.poll() is None for child in processes):
        connection = HTTPConnection("127.0.0.1", port, timeout=1)
        try:
            connection.request("GET", "/health" if port == 8011 else "/api/health/")
            response = connection.getresponse()
            if response.status == 200 and json.load(response) == {"ok": True}:
                return
        except (OSError, HTTPException, ValueError):
            pass
        finally:
            connection.close()
        time.sleep(0.25)
    raise SystemExit(f"Playground server on {port} did not start. See its log above.")


def serve(hosts, first):
    def stop(signum, frame):
        raise SystemExit(0)

    signal.signal(signal.SIGTERM, stop)
    processes = []
    try:
        processes.append(
            subprocess.Popen(
                [
                    sys.executable,
                    "-m",
                    "uvicorn",
                    "config.asgi:application",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    "8010",
                    "--no-access-log",
                    "--lifespan",
                    "off",
                    "--reload",
                    "--reload-dir",
                    str(BACKEND),
                ],
                cwd=BACKEND,
            )
        )
        wait_ready(8010, processes)
        node_env = {key: os.environ[key] for key in ("PATH", "HOME", "TMPDIR") if key in os.environ}
        processes.append(subprocess.Popen(["node", "--watch", "server.mjs"], cwd=MCP, env=node_env))
        wait_ready(8011, processes)
        processes.append(
            subprocess.Popen(
                [
                    "node",
                    "node_modules/vite/bin/vite.js",
                    "--mode",
                    "playground",
                    "--host",
                    "127.0.0.1",
                    "--port",
                    "5180",
                    "--strictPort",
                ],
                cwd=FRONTEND,
                env=node_env,
            )
        )
        wait_ready(5180, processes)
        for host in hosts:
            print(f"http://{host}:5180/  ({host.split('.')[0]})", flush=True)
            if first and host != "admin.localhost":
                print(f"  http://{host}:5180/#lesson/{first}", flush=True)
        print(f"Local test password: {WORK / 'password.txt'}", flush=True)
        while all(child.poll() is None for child in processes):
            time.sleep(0.5)
        raise SystemExit("A development server exited. See its log above.")
    except KeyboardInterrupt:
        pass
    finally:
        for child in processes:
            if child.poll() is None:
                child.terminate()
        for child in processes:
            try:
                child.wait(timeout=8)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()


if __name__ == "__main__":
    check_ports()
    serve(*prepare())
