from collections import defaultdict
from typing import Any

from django.apps import apps
from django.db import connection
from django.db.models import Model

from .models import MigrationArchive, MigrationMapping
from .snapshot import Row, Snapshot, digest, ensure, primary

APPS = frozenset(
    [
        "identity",
        "planning",
        "content",
        "media",
        "practice",
        "classroom",
        "progress",
        "billing",
        "notifications",
        "vocabulary",
        "integrations",
        "shared",
    ]
)


def targets() -> list[type[Model]]:
    return [
        apps.get_model("auth.User"),
        *(model for model in apps.get_models() if model._meta.app_label in APPS),
    ]


def target_digest() -> str:
    models: list[type[Model]] = [*targets(), MigrationMapping, MigrationArchive]
    return digest(
        {
            m._meta.label_lower: [
                digest(row) for row in m._base_manager.order_by("pk").values().iterator()
            ]
            for m in models
        }
    )


def require_empty() -> None:
    models: list[type[Model]] = [
        *targets(),
        MigrationMapping,
        MigrationArchive,
        apps.get_model("sessions.Session"),
    ]
    ensure(
        not any(model._base_manager.exists() for model in models),
        "target_not_empty",
    )


def reset_sequences() -> None:
    from django.core.management.color import no_style

    with connection.cursor() as cursor:
        for statement in connection.ops.sequence_reset_sql(no_style(), targets()):
            cursor.execute(statement)


class Store:
    def __init__(self, source: Snapshot) -> None:
        self.source = source
        self.data = source.tables
        self.index = {table: {primary(row): row for row in rows} for table, rows in self.data.items()}
        self.mapped: dict[tuple[str, str, str], int] = {}
        self.meetings: dict[int, list[Row]] = defaultdict(list)
        self.owners: dict[int, int] = {}
        self.created_files: list[str] = []
        self.objects: dict[str, int] = {}

    def record(self, table: str, row: Row, target: Model, part: str = "row") -> int:
        label = target._meta.label_lower
        MigrationMapping.objects.create(
            source_table=table,
            source_key=primary(row),
            part=part,
            target_table=label,
            target_key=str(target.pk),
            source_digest=digest(row),
        )
        self.mapped[table, primary(row), part] = int(target.pk)
        return int(target.pk)

    def put(self, table: str, row: Row, label: str, part: str = "row", **values: Any) -> int:
        model = apps.get_model(label)
        ensure(model in targets(), "invalid_destination")
        instance = model(**values)
        # Match Django fixture loading. auto_now* would invent the import time for historical rows.
        instance.save_base(raw=True, force_insert=True)
        return self.record(table, row, instance, part)

    def ref(self, table: str, key: object, part: str = "row") -> int:
        return self.mapped[table, str(key), part]

    def get(self, table: str, key: object) -> Row:
        return self.index[table][str(key)]

    def archive(self, table: str, row: Row, reason: str, payload: Row | None = None) -> None:
        MigrationArchive.objects.create(
            source_table=table,
            source_key=primary(row),
            reason=reason,
            payload=row if payload is None else payload,
            source_digest=digest(row),
        )
