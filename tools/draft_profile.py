"""Repeat the R0 local profile in a dedicated Python process, never using a studio database."""

import argparse
import json
import os
import platform
import secrets
import sys
import tempfile
from collections.abc import Callable
from contextlib import nullcontext
from datetime import timedelta
from pathlib import Path
from statistics import median
from time import perf_counter_ns
from typing import Any
from uuid import uuid4

import django
from lab import studio

ROOT = Path(__file__).resolve().parents[1]
type Save = Callable[[int, str], Any]


def prepare(version: str, tmp: str, env: dict[str, str] | None) -> None:
    os.environ.clear()
    os.environ.update(
        SECRET_KEY=secrets.token_urlsafe(48),
        ALLOWED_HOSTS="testserver",
        V2_HOSTS="testserver",
        V2_INSTANCE="benchmark",
        DJANGO_SETTINGS_MODULE="config.settings",
        MEDIA_ROOT=tmp,
    )
    if env:
        for key, value in env.items():
            if key.startswith("V2_POSTGRES_"):
                os.environ[key if version == "v2" else key.removeprefix("V2_")] = value
    sys.path.insert(0, str(ROOT / ("legacy/apps/backend" if version == "v1" else "backend")))
    from django.conf import settings

    if env:
        settings.CHANNEL_LAYERS = {
            "default": {
                "BACKEND": "channels_redis.core.RedisChannelLayer",
                "CONFIG": {
                    "prefix": "profile." + env["V2_INSTANCE"],
                    "hosts": [{"address": env["V2_REDIS_URL"], "socket_timeout": 12}],
                },
            }
        }
    else:
        settings.DATABASES = {"default": {"ENGINE": "django.db.backends.sqlite3", "NAME": ":memory:"}}
    settings.MEDIA_ROOT = tmp
    django.setup()
    from django.core.management import call_command

    call_command("migrate", verbosity=0, interactive=False)


def v1(size: int, history: bool) -> Save:
    from django.contrib.auth.models import User
    from django.test import Client
    from django.utils import timezone

    # The V1 package is intentionally outside the V2 import graph and loaded only in this subprocess.
    from studio.models import Attempt, Block, Lesson, Material, Student, Studio  # type: ignore[import-not-found]

    owner = User.objects.get_or_create(username="owner")[0]
    Studio.objects.get_or_create(
        owner=owner, defaults={"teacher": "Tutor", "name": "Test", "timezone": "UTC"}
    )
    user = User.objects.create_user(username=str(uuid4()))
    student = Student.objects.create(name="Pupil", user=user, timezone="UTC")
    lesson = Lesson.objects.create(
        student=student,
        start=timezone.now() + timedelta(days=student.pk),
        duration=60,
        material=Material.objects.create(title="Test"),
    )
    blocks = [
        Block.objects.create(
            material=lesson.material,
            position=i,
            kind="gap",
            prompt="Use the ___",
            accepted=["word"],
            visible=True,
            homework=True,
        )
        for i in range(size)
    ]
    if history:
        Attempt.objects.bulk_create(
            [
                Attempt(
                    block=b,
                    request_id=str(uuid4()),
                    value="test",
                    correct=False,
                    assisted=False,
                    homework=True,
                )
                for b in blocks[1:]
                for _ in range(3)
            ]
        )
    client = Client()
    client.force_login(user)

    def save(version: int, value: str) -> Any:
        return client.post(
            f"/api/room/{lesson.pk}/save/",
            {"id": blocks[0].pk, "value": value, "version": version},
            content_type="application/json",
        )

    return save


def v2(size: int, history: bool) -> Save:
    from django.contrib.auth.models import User
    from django.test import Client
    from django.utils import timezone
    from modules.content.public import add_block, create_material
    from modules.identity.public import Student, Studio
    from modules.planning.public import Lesson
    from modules.practice.public import Attempt, issue

    owner = User.objects.get_or_create(username="owner")[0]
    Studio.objects.get_or_create(owner=owner)
    user = User.objects.create_user(username=str(uuid4()))
    student = Student.objects.create(name="Pupil", user=user)
    material = create_material(student.pk, "Test", published=True)
    lesson = Lesson.objects.create(
        student=student, start=timezone.now() + timedelta(days=student.pk), material=material
    )
    works = [
        issue(
            lesson.pk,
            add_block(
                material, owner.pk, kind="gap", prompt="Use the ___", answer_key=["word"], visible=True
            ),
            "homework",
        )
        for _ in range(size)
    ]
    if history:
        Attempt.objects.bulk_create(
            [
                Attempt(
                    assignment=work,
                    number=i,
                    author=user,
                    answer={"type": "text", "value": "test"},
                    correct=False,
                )
                for work in works[1:]
                for i in range(1, 4)
            ]
        )
    client = Client()
    client.force_login(user)

    def save(version: int, value: str) -> Any:
        return client.put(
            f"/api/v2/assignments/{works[0].pk}/draft",
            {"expected_version": version, "answer": {"type": "text", "value": value}},
            content_type="application/json",
            HTTP_IDEMPOTENCY_KEY=str(uuid4()),
        )

    return save


def measure(save: Save, warmup: int, count: int) -> dict[str, object]:
    from django.db import connection
    from django.test.utils import CaptureQueriesContext

    times = []
    for i in range(warmup + count):
        start = perf_counter_ns()
        response = save(i, ("word", "test")[i % 2])
        elapsed = perf_counter_ns() - start
        if response.status_code != 200:
            raise RuntimeError(f"Autosave failed ({response.status_code})")
        if i >= warmup:
            times.append(elapsed / 1e6)
    with CaptureQueriesContext(connection) as sql:
        probe = save(warmup + count, ("word", "test")[(warmup + count) % 2])
    if probe.status_code != 200:
        raise RuntimeError("SQL probe failed")
    return {
        "bytes": len(probe.content),
        "p50_ms": round(median(times), 3),
        "p95_ms": round(sorted(times)[(95 * count - 1) // 100], 3),
        "sql": len(sql),
    }


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("version", choices=("v1", "v2"))
    parser.add_argument("--warmup", default=5, type=int)
    parser.add_argument("--count", default=60, type=int)
    parser.add_argument(
        "--postgres", action="store_true", help="Use a new local lab database for this process"
    )
    args = parser.parse_args()
    if args.warmup < 0 or args.count < 1:
        parser.error("Use a positive sample count and a nonnegative warmup")
    with studio(migrate=False) if args.postgres else nullcontext(None) as isolated:
        try:
            profile(args, isolated)
        finally:
            if isolated:
                from django.db import connections

                connections.close_all()


def profile(args: argparse.Namespace, isolated: dict[str, str] | None) -> None:
    with tempfile.TemporaryDirectory() as tmp:
        prepare(args.version, tmp, isolated)
        build = v1 if args.version == "v1" else v2
        results = [
            {"blocks": n, "attempts": 297 if h else 0, **measure(build(n, h), args.warmup, args.count)}
            for n, h in ((1, False), (10, False), (30, False), (100, False), (100, True))
        ]
        if args.version == "v2" and len({row["sql"] for row in results}) != 1:
            raise RuntimeError("Query count varies with room size")
        print(
            json.dumps(
                {
                    **vars(args),
                    "python": platform.python_version(),
                    "django": django.get_version(),
                    "database": "postgresql" if isolated else "sqlite-memory",
                    "results": results,
                },
                indent=2,
            )
        )


if __name__ == "__main__":
    main()
