"""Offline logical copies for the same V2 release. PostgreSQL COPY preserves full timestamps."""

import hashlib
import json
from pathlib import Path
from typing import cast

from django.apps import apps
from django.conf import settings
from django.core.files.base import ContentFile
from django.core.files.storage import default_storage
from django.core.management.base import CommandError
from django.core.management.color import no_style
from django.db import connection, transaction
from django.db.migrations.recorder import MigrationRecorder
from django.db.models import Model
from modules.media.public import StoredObject
from psycopg import Connection, sql

# Restoring a studio must not reactivate invitations, sessions, connections or live call seats.
EPHEMERAL = {
    "invitation",
    "call_seat",
    "mcp_connection",
    "oauth_code",
    "oauth_refresh_token",
    "openai_tunnel",
}


def require(ok: bool, reason: str) -> None:
    if not ok:
        raise CommandError(reason)


def models() -> list[type[Model]]:
    return sorted(
        [
            m
            for m in apps.get_models()
            if m._meta.label_lower == "auth.user"
            or m._meta.app_label not in {"auth", "sessions", "contenttypes"}
        ],
        key=lambda m: m._meta.db_table,
    )


def schema() -> str:
    applied = sorted(MigrationRecorder(connection).applied_migrations())
    columns = [
        (m._meta.db_table, [(f.column, f.db_type(connection)) for f in m._meta.local_concrete_fields])
        for m in models()
    ]
    return digest(json.dumps([1, applied, columns]).encode())


def digest(data: bytes) -> str:
    return hashlib.sha256(data).hexdigest()


def table_copy(model: type[Model], directory: Path, *, restore: bool) -> str:
    table = model._meta.db_table
    columns = sql.SQL(",").join(sql.Identifier(f.column) for f in model._meta.local_concrete_fields)
    direction = sql.SQL("FROM STDIN" if restore else "TO STDOUT")
    statement = sql.SQL("COPY {} ({}) {} WITH (FORMAT binary)").format(
        sql.Identifier(table), columns, direction
    )
    raw = cast(Connection[tuple[object, ...]], connection.connection)
    checksum = hashlib.sha256()
    with raw.cursor() as cursor, (directory / (table + ".copy")).open("rb" if restore else "xb") as file:
        with cursor.copy(statement) as transfer:
            if restore:
                while data := file.read(1024**2):
                    checksum.update(data)
                    transfer.write(data)
            else:
                for chunk in transfer:
                    checksum.update(chunk)
                    file.write(chunk)
    return checksum.hexdigest()


def check_media(obj: StoredObject, data: bytes) -> None:
    require(len(data) == obj.size and digest(data) == obj.sha256, "Object integrity check failed")


def media_copy(directory: Path, created: list[str], *, restore: bool) -> int:
    count = 0
    for obj in StoredObject.objects.order_by("pk").iterator():
        path = directory / f"media-{obj.pk}"
        if restore:
            with path.open("rb") as file:
                data = file.read(obj.size + 1)
            check_media(obj, data)
            require(not default_storage.exists(obj.object_key), "Destination object already exists")
            name = default_storage.save(obj.object_key, ContentFile(data))
            created.append(name)
            require(name == obj.object_key, "Destination object key changed")
        with default_storage.open(obj.object_key, "rb") as stream:
            data = stream.read(obj.size + 1)
        check_media(obj, data)
        if not restore:
            with path.open("xb") as file:
                file.write(data)
        count += 1
    return count


def check_operator() -> None:
    require(settings.MAINTENANCE, "Start with V2_MAINTENANCE=1 after draining the application")
    require(connection.vendor == "postgresql", "PostgreSQL required")


@transaction.atomic
def backup(directory: Path) -> str:
    check_operator()
    with connection.cursor() as cur:
        cur.execute("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
    directory.mkdir(mode=0o700, parents=False, exist_ok=False)
    hashes = {
        m._meta.db_table: table_copy(m, directory, restore=False)
        for m in models()
        if m._meta.db_table not in EPHEMERAL
    }
    count = media_copy(directory, [], restore=False)
    manifest = json.dumps(
        {"schema": schema(), "objects": count, "tables": hashes}, sort_keys=True
    ).encode()
    (directory / "manifest.json").write_bytes(manifest)
    return digest(manifest)


def finalize() -> None:
    # Session-backed support approvals also expire across a restore.
    apps.get_model("identity.SupportAdmin")._base_manager.update(
        approved_digest=None, approved_until=None
    )
    apps.get_model("planning.Lesson")._base_manager.exclude(class_until=None).update(class_until=None)
    with connection.cursor() as cursor:
        for statement in connection.ops.sequence_reset_sql(no_style(), models()):
            cursor.execute(statement)
    connection.check_constraints()


def restore(directory: Path, expected: str) -> None:
    check_operator()
    content = (directory / "manifest.json").read_bytes()
    require(digest(content) == expected, "Incorrect manifest digest")
    manifest = json.loads(content)
    created: list[str] = []
    try:
        with transaction.atomic():
            require(schema() == manifest["schema"], "Different schema or migration set")
            for model in [*models(), apps.get_model("sessions.Session")]:
                require(not model._base_manager.exists(), "Destination database must be empty")
            for model in models():
                table = model._meta.db_table
                if table not in EPHEMERAL:
                    require(
                        table_copy(model, directory, restore=True) == manifest["tables"][table],
                        "Incorrect table digest",
                    )
            require(
                media_copy(directory, created, restore=True) == manifest["objects"],
                "Object count mismatch",
            )
            finalize()
    except Exception:
        for key in created:
            default_storage.delete(key)
        raise
