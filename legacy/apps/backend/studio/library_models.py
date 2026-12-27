from django.db import models


class LibraryItem(models.Model):
    """Reusable teaching material in the single teacher's studio."""

    title = models.CharField(max_length=240)
    category = models.CharField(max_length=12)
    level = models.CharField(max_length=2, blank=True)
    folder = models.CharField(max_length=80, blank=True)
    tags = models.JSONField(default=list, blank=True)
    blocks = models.JSONField()
    revision = models.PositiveIntegerField(default=0)
    updated_at = models.DateTimeField(auto_now=True)


class LibraryReceipt(models.Model):
    """A retry must never recreate a deleted item or duplicate lesson blocks."""

    request_id = models.UUIDField(primary_key=True)
    fingerprint = models.CharField(max_length=64)
    result = models.JSONField()
