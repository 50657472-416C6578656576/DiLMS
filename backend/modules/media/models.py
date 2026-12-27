from django.db import models
from django.db.models import Q


class StoredObject(models.Model):
    object_key = models.CharField(max_length=255, unique=True)
    sha256 = models.CharField(max_length=64)
    size = models.PositiveBigIntegerField()
    mime = models.CharField(max_length=100)
    duration_ms = models.PositiveIntegerField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(size__gt=0, duration_ms__gt=0), name="media_size")
        ]


class Asset(models.Model):
    stored_object = models.ForeignKey(StoredObject, on_delete=models.PROTECT, related_name="assets")
    block_revision = models.ForeignKey("content.BlockRevision", on_delete=models.PROTECT, null=True)
    assignment = models.ForeignKey("practice.Assignment", on_delete=models.PROTECT, null=True)
    attempt = models.ForeignKey("practice.Attempt", on_delete=models.PROTECT, null=True)
    kind = models.CharField(max_length=16)
    filename = models.CharField(max_length=255)
    position = models.PositiveSmallIntegerField()

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=(
                    Q(block_revision__isnull=False, assignment=None, attempt=None)
                    | Q(block_revision=None, assignment__isnull=False, attempt=None)
                    | Q(block_revision=None, assignment=None, attempt__isnull=False)
                ),
                name="media_one_owner",
            ),
            *[
                models.UniqueConstraint(fields=[owner, "position"], name=f"media_{owner}_position")
                for owner in ("block_revision", "assignment", "attempt")
            ],
        ]
