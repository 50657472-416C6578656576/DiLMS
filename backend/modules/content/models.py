from typing import Any

from django.db import models
from django.db.models import Q
from django.utils import timezone


class Material(models.Model):
    student = models.ForeignKey("identity.Student", on_delete=models.PROTECT, related_name="materials")
    title = models.CharField(max_length=250)
    published = models.BooleanField(default=False)
    outline = models.JSONField(default=list)
    outline_version = models.PositiveBigIntegerField(default=0)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        indexes = [models.Index(fields=["student", "published", "id"])]


class MaterialNote(models.Model):
    material = models.ForeignKey(Material, on_delete=models.CASCADE, related_name="notes")
    field = models.CharField(max_length=16)
    body = models.TextField()
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT, null=True)
    updated_at = models.DateTimeField(default=timezone.now, null=True)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["material", "field"], name="content_unique_note"),
            models.CheckConstraint(
                condition=Q(field__in=["summary", "private_note", "continuation", "revision"]),
                name="content_note_field",
            ),
        ]


class Block(models.Model):
    material = models.ForeignKey(Material, on_delete=models.PROTECT, related_name="blocks")
    current_revision = models.ForeignKey(
        "BlockRevision", on_delete=models.PROTECT, related_name="+", null=True
    )
    position = models.PositiveIntegerField()
    visible = models.BooleanField(default=False)
    minutes = models.PositiveSmallIntegerField(default=0)
    warmup = models.BooleanField(default=False)
    archived = models.BooleanField(default=False)
    archived_at = models.DateTimeField(null=True)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["material", "position"], condition=Q(archived=False), name="content_unique_slot"
            ),
            models.CheckConstraint(condition=Q(minutes__lte=120), name="content_minutes"),
        ]


class BlockRevision(models.Model):
    block = models.ForeignKey(Block, on_delete=models.PROTECT, related_name="revisions")
    number = models.PositiveIntegerField()
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT, null=True)
    created_at = models.DateTimeField(default=timezone.now, null=True)
    kind = models.CharField(max_length=16)
    prompt = models.TextField()
    skill = models.CharField(max_length=120, blank=True)
    options = models.JSONField(default=list)
    answer_key = models.JSONField(default=list)
    hint = models.TextField(blank=True)
    url = models.URLField(max_length=2048, blank=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["block", "number"], name="content_revision_number")
        ]

    def save(self, *args: Any, **kwargs: Any) -> None:
        if not self._state.adding:
            raise ValueError("Редакции неизменяемы")
        super().save(*args, **kwargs)


class LibraryItem(models.Model):
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT, null=True)
    category = models.CharField(max_length=16)
    title = models.CharField(max_length=250)
    level = models.CharField(max_length=50, blank=True)
    folder = models.CharField(max_length=100, blank=True)
    tags = models.JSONField(default=list)
    blocks = models.JSONField(default=list)
    updated_at = models.DateTimeField(auto_now=True)
    archived_at = models.DateTimeField(null=True)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        indexes = [models.Index(fields=["category", "folder", "level"])]
