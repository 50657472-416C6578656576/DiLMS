from django.db import models


class IndependentAttempt(models.Model):
    """Keep practice separate from course work, without copying the pupil's answer."""

    student = models.ForeignKey("studio.Student", on_delete=models.CASCADE)
    block = models.ForeignKey("studio.Block", on_delete=models.CASCADE)
    request_id = models.UUIDField()
    request_digest = models.CharField(max_length=64)
    assisted = models.BooleanField()
    correct = models.BooleanField()
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = (
            models.UniqueConstraint(
                fields=["student", "request_id"], name="one_independent_attempt_per_request"
            ),
        )
