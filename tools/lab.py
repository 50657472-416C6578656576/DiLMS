"""Test helpers. Only create and clean up fresh, randomly named local databases."""

import os
import secrets
import subprocess
import sys
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path
from urllib.parse import urlsplit

import psycopg
from psycopg import sql

ROOT = Path(__file__).resolve().parents[1]
BACKEND = ROOT / "backend"
WEB = ROOT / "frontend"
LOCAL = {"127.0.0.1", "localhost", "::1"}


def test_environment() -> dict[str, str]:
    if os.environ.get("V2_ENV") != "test":
        raise RuntimeError("Run only with V2_ENV=test on disposable services")
    pg = os.environ["V2_POSTGRES_HOST"]
    redis = urlsplit(os.environ["V2_REDIS_URL"])
    if pg not in LOCAL and not pg.startswith("/"):
        raise RuntimeError("A local PostgreSQL test service is required")
    if redis.hostname not in LOCAL and not (redis.scheme == "unix" and redis.path.startswith("/")):
        raise RuntimeError("A local Redis test service is required")
    keys = {
        "V2_ENV",
        "V2_POSTGRES_HOST",
        "V2_POSTGRES_PORT",
        "V2_POSTGRES_USER",
        "V2_POSTGRES_PASSWORD",
        "V2_REDIS_URL",
        "V2_CHROMIUM_PATH",
        "V2_MEASURE_SMOKE",
    }
    env = {
        k: v
        for k, v in os.environ.items()
        if not k.startswith(("V2_", "PG", "DJANGO_", "AWS_")) or k in keys
    }
    return env | {
        "V2_SECRET_KEY": secrets.token_urlsafe(48),
        "V2_SETUP_TOKEN": secrets.token_urlsafe(32),
    }


@contextmanager
def studio(*, migrate: bool = True) -> Iterator[dict[str, str]]:
    env = test_environment()
    name = "lab_" + secrets.token_hex(8)
    env.update(V2_POSTGRES_DB=name, V2_INSTANCE=name)
    with psycopg.connect(
        host=env["V2_POSTGRES_HOST"],
        port=env.get("V2_POSTGRES_PORT", "5432"),
        dbname="postgres",
        user=env["V2_POSTGRES_USER"],
        password=env["V2_POSTGRES_PASSWORD"],
        autocommit=True,
    ) as db:
        db.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(name)))
        try:
            if migrate:
                manage(env, "migrate", "--noinput", "--verbosity", "0")
            yield env
        finally:
            db.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(name)))


def manage(env: dict[str, str], *args: str) -> None:
    subprocess.run([sys.executable, "-B", "manage.py", *args], check=True, cwd=BACKEND, env=env)
