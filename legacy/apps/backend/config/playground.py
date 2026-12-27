"""Loopback-only settings for infra/dev.py. Never reuse installation data or keys."""

import os

from django.core.exceptions import ImproperlyConfigured

if os.environ.get("DILMS_PLAYGROUND") != "1" or os.environ.get("ENABLE_HTTPS") == "1":
    raise ImproperlyConfigured("Use infra/dev.py to start the local playground.")

from .settings import *
from .settings import BASE_DIR

PLAYGROUND = BASE_DIR.parents[1] / ".local" / "playground"
HOSTS = ["admin.localhost", "teacher.localhost", "student.localhost"]
ALLOWED_HOSTS = [*HOSTS, "localhost", "127.0.0.1"]
CSRF_TRUSTED_ORIGINS = [f"http://{host}:5180" for host in ALLOWED_HOSTS]
DATABASES = {
    "default": {
        "ENGINE": "django.db.backends.sqlite3",
        "NAME": PLAYGROUND / "db.sqlite3",
        "OPTIONS": {"transaction_mode": "IMMEDIATE"},
    }
}
CHANNEL_LAYERS = {"default": {"BACKEND": "channels.layers.InMemoryChannelLayer"}}
MEDIA_ROOT = PLAYGROUND / "media"
SETUP_TOKEN = ""
SESSION_COOKIE_NAME = "dilms_demo_session"
CSRF_COOKIE_NAME = "csrftoken"
