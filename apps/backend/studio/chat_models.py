from django.contrib.auth.models import User
from django.db import models


class ChatMessage(models.Model):
    lesson = models.ForeignKey("studio.Lesson", on_delete=models.CASCADE)
    author = models.ForeignKey(User, on_delete=models.PROTECT)
    request_id = models.UUIDField()
    created = models.DateTimeField(auto_now_add=True)
    # Deletion erases the body. The row still records ordering and guards against retries.
    text = models.CharField(max_length=2000, null=True)
    revision = models.PositiveBigIntegerField()

    class Meta:
        constraints = (
            models.UniqueConstraint(fields=["lesson", "author", "request_id"], name="chat_send_once"),
            models.UniqueConstraint(fields=["lesson", "revision"], name="chat_revision"),
        )
        indexes = (
            models.Index(fields=["lesson", "id"], name="chat_history"),
            models.Index(fields=["lesson", "author", "created"], name="chat_rate"),
        )
