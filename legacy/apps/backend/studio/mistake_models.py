from django.db import models


class Mistake(models.Model):
    """Teacher's register. Source answers stay on the original, immutable attempts."""

    student = models.ForeignKey("studio.Student", on_delete=models.CASCADE)
    material = models.ForeignKey("studio.Material", null=True, on_delete=models.PROTECT)
    source = models.OneToOneField(
        "studio.Block", null=True, on_delete=models.PROTECT, related_name="mistake"
    )
    request_id = models.UUIDField(unique=True, null=True)
    created = models.DateTimeField(auto_now_add=True)
    revision = models.PositiveIntegerField(default=0)
    skill = models.CharField(max_length=80, blank=True)
    category = models.CharField(max_length=16, default="other")
    answer = models.TextField()
    correction = models.TextField(blank=True)
    note = models.TextField(blank=True)
    due = models.DateField(null=True)
    resolved = models.BooleanField(default=False)

    class Meta:
        ordering = ("-pk",)


class MistakeWarmup(models.Model):
    """Keep earlier checks even if the teacher schedules another review."""

    mistake = models.ForeignKey(Mistake, on_delete=models.CASCADE, related_name="warmups")
    block = models.OneToOneField("studio.Block", on_delete=models.PROTECT, related_name="mistake_warmup")

    class Meta:
        ordering = ("pk",)
