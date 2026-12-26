from django.db import models
from django.db.models import Q


class BoardAction(models.Model):
    lesson = models.ForeignKey("planning.Lesson", on_delete=models.PROTECT)
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT)
    epoch = models.PositiveBigIntegerField(null=True)
    legacy = models.BooleanField(default=False)
    generation = models.PositiveBigIntegerField()
    kind = models.CharField(max_length=8)
    payload = models.JSONField(default=dict)
    undo_of = models.OneToOneField("self", null=True, on_delete=models.PROTECT, related_name="undo")
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "board_action"
        indexes = [models.Index(fields=["lesson", "id"])]
        constraints = [
            models.CheckConstraint(
                condition=Q(legacy=True) | Q(epoch__isnull=False), name="board_epoch"
            ),
            models.CheckConstraint(
                condition=Q(kind="undo", undo_of__isnull=False)
                | Q(kind__in=["stroke", "text", "clear"], undo_of=None),
                name="board_kind",
            ),
        ]


class ChatMessage(models.Model):
    lesson = models.ForeignKey("planning.Lesson", on_delete=models.PROTECT)
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT)
    epoch = models.PositiveBigIntegerField(null=True)
    legacy = models.BooleanField(default=False)
    revision = models.PositiveBigIntegerField()
    body = models.CharField(max_length=2000, null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    deleted_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "chat_message"
        indexes = [
            models.Index(fields=["lesson", "id"]),
            models.Index(fields=["lesson", "author", "created_at"]),
        ]
        constraints = [
            models.UniqueConstraint(fields=["lesson", "revision"], name="chat_seq"),
            models.CheckConstraint(condition=Q(legacy=True) | Q(epoch__isnull=False), name="chat_epoch"),
            models.CheckConstraint(
                condition=Q(body__isnull=False, deleted_at=None)
                | Q(body=None, deleted_at__isnull=False)
                | Q(legacy=True, body=None),
                name="chat_deletion",
            ),
        ]


class CallSeat(models.Model):
    lesson = models.ForeignKey("planning.Lesson", on_delete=models.PROTECT)
    user = models.ForeignKey("auth.User", on_delete=models.PROTECT)
    role = models.CharField(max_length=8)
    epoch = models.PositiveBigIntegerField()
    session_digest = models.BinaryField(max_length=32)
    ticket_digest = models.BinaryField(max_length=32, unique=True, null=True)
    channel = models.CharField(max_length=200, null=True)
    expires_at = models.DateTimeField()

    class Meta:
        db_table = "call_seat"
        constraints = [
            models.UniqueConstraint(fields=["lesson", "role"], name="seat_role"),
            models.CheckConstraint(
                condition=Q(ticket_digest=None, channel__isnull=False)
                | Q(channel=None, ticket_digest__isnull=False),
                name="seat_claim",
            ),
        ]
