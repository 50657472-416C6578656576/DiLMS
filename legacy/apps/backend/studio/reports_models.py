from django.db import models


class MonthlyReport(models.Model):
    """Publishing copies the teacher's draft. Further edits leave the pupil's copy intact."""

    student = models.ForeignKey("studio.Student", on_delete=models.CASCADE)
    month = models.CharField(max_length=7)
    revision = models.PositiveIntegerField(default=0)
    draft = models.JSONField(default=dict)
    published = models.JSONField(default=dict)
    published_at = models.DateTimeField(null=True)

    class Meta:
        constraints = (models.UniqueConstraint(fields=["student", "month"], name="one_monthly_report"),)
