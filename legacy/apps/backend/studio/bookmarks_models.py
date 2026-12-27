from django.contrib.auth.models import User
from django.db import models
from django.db.models import Q


class Bookmark(models.Model):
    """Keep consent tied to the actual accounts, even if a profile changes hands."""

    student = models.ForeignKey("studio.Student", on_delete=models.CASCADE)
    owner = models.ForeignKey(User, on_delete=models.CASCADE, related_name="+")
    shared_with = models.ForeignKey(User, null=True, on_delete=models.SET_NULL, related_name="+")
    # Consent covers only the teacher and source content the pupil approved.
    shared_key = models.CharField(max_length=64, blank=True)
    revision = models.PositiveIntegerField(default=0)
    block = models.ForeignKey("studio.Block", null=True, on_delete=models.CASCADE)
    entry = models.ForeignKey("studio.VocabularyEntry", null=True, on_delete=models.CASCADE)
    fragment = models.CharField(max_length=500, blank=True)

    class Meta:
        constraints = (
            models.CheckConstraint(
                condition=Q(block__isnull=False, entry__isnull=True)
                | Q(block__isnull=True, entry__isnull=False, fragment=""),
                name="bookmark_one_source",
            ),
            models.UniqueConstraint(
                fields=["owner", "student", "block", "fragment"], name="bookmark_block_once"
            ),
            models.UniqueConstraint(fields=["owner", "student", "entry"], name="bookmark_word_once"),
        )
