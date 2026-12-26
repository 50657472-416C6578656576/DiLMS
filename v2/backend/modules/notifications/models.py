from django.db import models


class Notice(models.Model):
    user = models.ForeignKey("auth.User", on_delete=models.CASCADE)
    event_digest = models.BinaryField(max_length=32)
    read_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "notice"
        constraints = [models.UniqueConstraint(fields=["user", "event_digest"], name="notice_read_once")]
