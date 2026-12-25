import uuid

from django.db import models


class CallSeat(models.Model):
    """A pending ticket becomes a leased channel. Never store media or signalling payloads."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    lesson = models.ForeignKey("studio.Lesson", on_delete=models.CASCADE)
    epoch = models.PositiveIntegerField()
    teacher = models.BooleanField()
    user = models.ForeignKey("auth.User", on_delete=models.CASCADE)
    session_digest = models.CharField(max_length=64)
    ticket_digest = models.CharField(max_length=64)
    channel = models.CharField(max_length=100, blank=True)
    expires = models.DateTimeField()

    class Meta:
        constraints = (models.UniqueConstraint(fields=["lesson", "teacher"], name="one_call_per_role"),)
