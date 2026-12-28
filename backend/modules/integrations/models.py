from uuid import uuid4

from django.db import models
from django.db.models import Q


class TeachingDraft(models.Model):
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT)
    author_role = models.CharField(max_length=8)
    request_id = models.CharField(max_length=100, null=True)
    fingerprint = models.BinaryField(max_length=32, null=True)
    lesson = models.ForeignKey("planning.Lesson", on_delete=models.PROTECT, null=True)
    material = models.ForeignKey("content.Material", on_delete=models.PROTECT, null=True)
    title = models.CharField(max_length=240)
    blocks = models.JSONField(default=list)
    mode = models.CharField(max_length=12)
    due = models.DateField(null=True)
    state = models.CharField(max_length=12, default="pending")
    created_at = models.DateTimeField(auto_now_add=True)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "teaching_draft"
        indexes = [models.Index(fields=["author", "state", "created_at", "id"])]
        constraints = [
            models.UniqueConstraint(fields=["author", "request_id"], name="draft_command"),
            models.CheckConstraint(
                condition=Q(lesson=None, material=None)
                | Q(lesson__isnull=False, material__isnull=False),
                name="draft_lesson",
            ),
            models.CheckConstraint(
                condition=Q(request_id=None, fingerprint=None)
                | Q(request_id__isnull=False, fingerprint__isnull=False),
                name="draft_fingerprint",
            ),
            models.CheckConstraint(
                condition=Q(state__in=["pending", "applied", "discarded"]), name="draft_state"
            ),
            models.CheckConstraint(
                condition=Q(mode="lesson", due=None) | Q(mode="homework"), name="draft_mode"
            ),
        ]


class GrantFields(models.Model):
    user = models.ForeignKey("auth.User", on_delete=models.PROTECT)
    role = models.CharField(max_length=8)
    digest = models.BinaryField(max_length=32, unique=True)
    resource = models.CharField(max_length=512)
    expires_at = models.DateTimeField(db_index=True)
    read_lessons = models.BooleanField(default=False)
    read_answers = models.BooleanField(default=False)
    read_notes = models.BooleanField(default=False)
    read_profile_notes = models.BooleanField(default=False)

    class Meta:
        abstract = True
        constraints = [
            models.CheckConstraint(
                condition=Q(role="teacher", read_lessons=True)
                | Q(
                    role__in=["teacher", "support"],
                    read_lessons=False,
                    read_answers=False,
                    read_notes=False,
                    read_profile_notes=False,
                ),
                name="%(class)s_scope",
            ),
        ]


class McpConnection(GrantFields):
    name = models.CharField(max_length=100)
    client_id = models.CharField(max_length=512, null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    refresh_expires_at = models.DateTimeField(null=True, db_index=True)
    revoked_at = models.DateTimeField(null=True)

    class Meta(GrantFields.Meta):
        db_table = "mcp_connection"
        indexes = [models.Index(fields=["user", "expires_at"])]


class OAuthCode(GrantFields):
    client_id = models.CharField(max_length=512)
    redirect_uri = models.URLField(max_length=1024)
    challenge = models.CharField(max_length=43)
    offline_access = models.BooleanField(default=False)
    used_at = models.DateTimeField(null=True)

    class Meta(GrantFields.Meta):
        db_table = "oauth_code"


class OAuthRefreshToken(models.Model):
    connection = models.ForeignKey(
        McpConnection, on_delete=models.PROTECT, related_name="refresh_tokens"
    )
    digest = models.BinaryField(max_length=32, unique=True)
    used_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "oauth_refresh_token"
        constraints = [
            models.UniqueConstraint(
                fields=["connection"], condition=Q(used_at=None), name="refresh_live"
            )
        ]


class OpenAITunnel(models.Model):
    owner = models.ForeignKey("auth.User", on_delete=models.PROTECT, null=True)
    name = models.CharField(max_length=60)
    tunnel_id = models.CharField(max_length=44, unique=True)
    sealed_key = models.BinaryField()
    enabled = models.BooleanField(default=True)
    revision = models.UUIDField(default=uuid4)
    last_seen = models.DateTimeField(null=True)
    last_status = models.CharField(max_length=7, default="unknown")
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "openai_tunnel"
