from django.db import models


class Adaptation(models.Model):
    """Teacher-approved snapshots and a single private draft for the current step."""

    block = models.OneToOneField("studio.Block", on_delete=models.CASCADE, related_name="adaptation")
    explanation = models.TextField()
    steps = models.JSONField()
    warmup = models.JSONField(null=True)
    failures = models.PositiveIntegerField(default=0)
    issued = models.BooleanField(default=False)
    completed = models.PositiveSmallIntegerField(default=0)
    version = models.PositiveIntegerField(default=0)
    value = models.TextField(blank=True)


class AdaptiveAttempt(models.Model):
    adaptation = models.ForeignKey(
        "studio.Adaptation", on_delete=models.PROTECT, related_name="attempts"
    )
    step = models.PositiveSmallIntegerField()
    request_id = models.CharField(max_length=100)
    value = models.TextField()
    correct = models.BooleanField()
    assisted = models.BooleanField()
    comment = models.TextField(blank=True)
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        ordering = ("id",)
        constraints = (
            models.UniqueConstraint(fields=["adaptation", "request_id"], name="one_adaptive_request"),
        )
