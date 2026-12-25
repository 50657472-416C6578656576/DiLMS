from django.conf import settings
from django.db import models


class BoardAction(models.Model):
    """Append-only history. A clear starts a new generation numbered by its own id."""

    lesson = models.ForeignKey("studio.Lesson", on_delete=models.CASCADE)
    author = models.ForeignKey(settings.AUTH_USER_MODEL, on_delete=models.PROTECT)
    request_id = models.UUIDField()
    generation = models.PositiveBigIntegerField()
    kind = models.CharField(max_length=8)
    payload = models.JSONField(default=dict)
    undo_of = models.OneToOneField("self", null=True, on_delete=models.CASCADE, related_name="undo")
    created = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = (
            models.UniqueConstraint(
                fields=["lesson", "author", "request_id"], name="board_request_once"
            ),
        )
        indexes = (models.Index(fields=["lesson", "id"], name="board_lesson_action"),)
