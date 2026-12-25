from django.db import models


class WorkGrade(models.Model):
    """A teacher's mark applies to the submitted answer, never to a later retry."""

    attempt = models.OneToOneField("studio.Attempt", on_delete=models.CASCADE, related_name="grade")
    score = models.PositiveSmallIntegerField(null=True)
    is_test = models.BooleanField(default=False)
    revision = models.PositiveIntegerField(default=0)

    class Meta:
        constraints = (
            models.CheckConstraint(condition=models.Q(score__lte=100), name="work_score_percent"),
        )
