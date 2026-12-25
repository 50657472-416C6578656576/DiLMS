from django.contrib.auth.models import User
from django.db import models


class McpConnection(models.Model):
    """Both local keys and OAuth grants have a revocable, hashed bearer token."""

    user = models.ForeignKey(User, on_delete=models.CASCADE)
    digest = models.CharField(max_length=64, unique=True)
    name = models.CharField(max_length=80)
    resource = models.TextField()
    client_id = models.TextField(blank=True)
    oauth_role = models.CharField(max_length=7, blank=True)
    refresh_expires_at = models.DateTimeField(null=True, db_index=True)
    read_lessons = models.BooleanField(default=False)
    read_answers = models.BooleanField(default=False)
    read_notes = models.BooleanField(default=False)
    read_profile_notes = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField(db_index=True)


class OAuthRefreshToken(models.Model):
    """Keep spent digests until family expiry to detect replay, without storing bearer secrets."""

    connection = models.ForeignKey(
        McpConnection, on_delete=models.CASCADE, related_name="refresh_tokens"
    )
    digest = models.CharField(max_length=64, unique=True)
    used = models.BooleanField(default=False)

    class Meta:
        constraints = (
            models.UniqueConstraint(
                fields=["connection"], condition=models.Q(used=False), name="one_live_refresh_token"
            ),
        )


class OAuthCode(models.Model):
    digest = models.CharField(max_length=64, unique=True)
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    client_id = models.TextField()
    redirect_uri = models.TextField()
    challenge = models.CharField(max_length=128)
    resource = models.TextField()
    oauth_role = models.CharField(max_length=7, blank=True)
    offline_access = models.BooleanField(default=False)
    read_lessons = models.BooleanField(default=False)
    read_answers = models.BooleanField(default=False)
    read_notes = models.BooleanField(default=False)
    read_profile_notes = models.BooleanField(default=False)
    expires_at = models.DateTimeField(db_index=True)
