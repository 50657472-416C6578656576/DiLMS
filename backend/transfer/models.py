"""Operator-only provenance. No HTTP, WS or MCP interface."""

from django.db import models


class MigrationRun(models.Model):
    id = models.SmallIntegerField(primary_key=True, default=1)
    run_id = models.UUIDField(unique=True)
    importer = models.CharField(max_length=32)
    source_digest = models.CharField(max_length=64)
    target_digest = models.CharField(max_length=64)
    cutoff = models.DateTimeField()
    report = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "migration_run"
        constraints = [models.CheckConstraint(condition=models.Q(id=1), name="migration_singleton")]


class MigrationMapping(models.Model):
    source_table = models.CharField(max_length=64)
    source_key = models.CharField(max_length=100)
    part = models.CharField(max_length=120)
    target_table = models.CharField(max_length=100)
    target_key = models.CharField(max_length=100)
    source_digest = models.CharField(max_length=64)

    class Meta:
        db_table = "migration_mapping"
        constraints = [
            models.UniqueConstraint(fields=["source_table", "source_key", "part"], name="mapping_part")
        ]
        indexes = [models.Index(fields=["target_table", "target_key"])]


class MigrationArchive(models.Model):
    source_table = models.CharField(max_length=64)
    source_key = models.CharField(max_length=100)
    reason = models.CharField(max_length=100)
    payload = models.JSONField()
    source_digest = models.CharField(max_length=64)
    archived_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "migration_archive"
        constraints = [
            models.UniqueConstraint(fields=["source_table", "source_key"], name="archive_record")
        ]
