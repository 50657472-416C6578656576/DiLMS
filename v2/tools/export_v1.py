"""Export a cold, isolated V1 copy. Does not import either installation's settings."""

import argparse
import hashlib
import json
import os
import secrets
import sys
import tempfile
from datetime import UTC, datetime
from pathlib import Path
from typing import Any
from uuid import uuid4

import django
from django.apps import apps
from django.conf import settings
from django.core.management import call_command
from django.core.serializers.json import DjangoJSONEncoder
from django.db import connection, transaction
from django.db.migrations.recorder import MigrationRecorder

ROOT = Path(__file__).resolve().parents[2]
PUBLIC_FIELDS = {
    "User": ["id", "username", "password", "is_active", "date_joined"],
    "SupportAdmin": ["id", "user_id"],
    "OAuthCode": ["id"],
    "OAuthRefreshToken": ["id"],
    "OpenAITunnel": ["id", "name", "tunnel_id"],
    "McpConnection": ["id", "name", "user_id"],
    "CallSeat": ["id"],
}
OMIT = {"Student": {"invite_digest", "expires"}}


class Encoder(DjangoJSONEncoder):
    def default(self, value: Any) -> Any:
        if isinstance(value, datetime):
            return value.isoformat()
        return super().default(value)


def encode(data: object) -> bytes:
    return json.dumps(
        data, cls=Encoder, ensure_ascii=False, sort_keys=True, separators=(",", ":"), allow_nan=False
    ).encode("utf-8")


def sha(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def write(path: Path, data: bytes) -> None:
    with path.open("xb") as stream:
        os.fchmod(stream.fileno(), 0o600)
        stream.write(data)


def rows() -> dict[str, list[dict[str, Any]]]:
    models = [apps.get_model("auth", "User"), *apps.get_app_config("studio").get_models()]
    result = {}
    for model in models:
        name = model.__name__
        cols = PUBLIC_FIELDS.get(name) or [
            f.attname for f in model._meta.concrete_fields if f.attname not in OMIT.get(name, set())
        ]
        result[name] = list(model._base_manager.order_by("pk").values(*cols))
    return result


def copy_objects(
    source: Path, out: Path, data: dict[str, list[dict[str, Any]]]
) -> dict[str, dict[str, Any]]:
    keys = {row["file"] for table in ("Block", "HomeworkFile") for row in data[table]}
    keys.update(row["audio"] for row in data["Attempt"])
    keys.update(row["payload"].get("file", "") for row in data["Snapshot"])
    objects: dict[str, dict[str, Any]] = {}
    media = out / "media"
    media.mkdir(mode=0o700)
    for key in sorted(keys - {""}):
        path = (source / key).resolve()
        if (
            not path.is_relative_to(source.resolve())
            or not path.is_file()
            or path.stat().st_size > 32 * 1024 * 1024
        ):
            raise ValueError("invalid or missing media")
        content = path.read_bytes()
        digest = sha(content)
        if not (media / digest).exists():
            write(media / digest, content)
        objects[key] = {"size": len(content), "sha256": digest}
    return objects


def export(source: Path, out: Path, synthetic: bool) -> None:
    out.mkdir(mode=0o700, parents=True, exist_ok=False)
    with transaction.atomic():
        if connection.vendor == "postgresql":
            with connection.cursor() as cursor:
                cursor.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        migrations = sorted(
            name for app, name in MigrationRecorder(connection).applied_migrations() if app == "studio"
        )
        data = rows()
    body = encode(data)
    objects = copy_objects(source, out, data)
    manifest = {
        "format": "dilms-transfer-1",
        "application": "DiLMS-V1",
        "importer": "v2.1",
        "run_id": str(uuid4()),
        "cutoff": datetime.now(UTC).isoformat(),
        "synthetic": synthetic,
        "migrations": migrations,
        "data_sha256": sha(body),
        "media_sha256": sha(encode(objects)),
        "objects": objects,
        "counts": {name: len(records) for name, records in data.items()},
    }
    write(out / "rows.json", body)
    write(out / "manifest.json", encode(manifest))
    print(
        json.dumps(
            {
                "tables": len(data),
                "rows": sum(map(len, data.values())),
                "objects": len(objects),
                "manifest_sha256": sha(encode(manifest)),
            }
        )
    )


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("--synthetic", action="store_true")
    source.add_argument("--sqlite", type=Path)
    source.add_argument("--postgres-service")
    parser.add_argument("--media-root", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    if not args.synthetic and (not args.media_root or not args.media_root.is_dir()):
        parser.error("Provide a local snapshot with --media-root")
    if args.synthetic and args.media_root:
        parser.error("Synthetic export has its own temporary media")
    sys.path.insert(0, str(ROOT / "v2" / "backend"))
    sys.path.insert(0, str(ROOT / "apps" / "backend"))
    with tempfile.TemporaryDirectory(prefix="v1-synthetic-") as temp:
        media = Path(temp) if args.synthetic else args.media_root
        database: dict[str, Any] = {"ENGINE": "django.db.backends.sqlite3", "NAME": ":memory:"}
        if args.sqlite:
            database["NAME"] = args.sqlite.resolve(strict=True).as_uri() + "?mode=ro&immutable=1"
            database["OPTIONS"] = {"uri": True}
        if args.postgres_service:
            database = {
                "ENGINE": "django.db.backends.postgresql",
                "OPTIONS": {
                    "service": args.postgres_service,
                    "options": "-c default_transaction_read_only=on",
                },
            }
        settings.configure(
            SECRET_KEY=secrets.token_urlsafe(48),
            DEFAULT_AUTO_FIELD="django.db.models.BigAutoField",
            USE_TZ=True,
            TIME_ZONE="UTC",
            DATABASES={"default": database},
            MEDIA_ROOT=media,
            INSTALLED_APPS=["django.contrib.auth", "django.contrib.contenttypes", "studio"],
        )
        django.setup()
        if args.synthetic:
            from transfer.fixture import populate

            call_command("migrate", interactive=False, verbosity=0)
            populate(media)
        export(media, args.output, args.synthetic)


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        # Never put source fields, connection strings or file paths into the report.
        raise SystemExit(f"Export failed: {type(error).__name__}") from None
