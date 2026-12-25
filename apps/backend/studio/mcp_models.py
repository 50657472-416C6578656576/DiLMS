from django.contrib.auth.models import User
from django.db import models


class McpConnection(models.Model):
    """Both local keys and OAuth grants have a revocable, hashed bearer token."""

    user = models.ForeignKey(User, on_delete=models.CASCADE)
    digest = models.CharField(max_length=64, unique=True)
    name = models.CharField(max_length=80)
    resource = models.TextField()
    client_id = models.TextField(blank=True)
    read_lessons = models.BooleanField(default=False)
    read_answers = models.BooleanField(default=False)
    read_notes = models.BooleanField(default=False)
    read_profile_notes = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    expires_at = models.DateTimeField(db_index=True)


class OAuthCode(models.Model):
    digest = models.CharField(max_length=64, unique=True)
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    client_id = models.TextField()
    redirect_uri = models.TextField()
    challenge = models.CharField(max_length=128)
    resource = models.TextField()
    read_lessons = models.BooleanField(default=False)
    read_answers = models.BooleanField(default=False)
    read_notes = models.BooleanField(default=False)
    read_profile_notes = models.BooleanField(default=False)
    expires_at = models.DateTimeField(db_index=True)
