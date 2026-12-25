import os
import re
from pathlib import Path
from urllib.parse import urlsplit

from django.core.exceptions import ImproperlyConfigured

BASE_DIR = Path(__file__).resolve().parent.parent
DEBUG = os.getenv("DEBUG", "0") == "1"
ENABLE_HTTPS = os.getenv("ENABLE_HTTPS") == "1"
SECRET_KEY = os.getenv("SECRET_KEY", "")
if not SECRET_KEY:
    raise ImproperlyConfigured("Set SECRET_KEY in the process environment.")
SETUP_TOKEN = os.getenv("SETUP_TOKEN", "")
ALLOWED_HOSTS = os.getenv("ALLOWED_HOSTS", "localhost,127.0.0.1").split(",")
CSRF_TRUSTED_ORIGINS = list(filter(None, os.getenv("CSRF_TRUSTED_ORIGINS", "").split(",")))
ROOT_URLCONF = "config.urls"
ASGI_APPLICATION = "config.asgi.application"
INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "channels",
    "studio",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.middleware.common.CommonMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
]
SECURE_REFERRER_POLICY = "same-origin"
CSRF_FAILURE_VIEW = "studio.http.csrf_error"
SESSION_COOKIE_SECURE = CSRF_COOKIE_SECURE = ENABLE_HTTPS
SESSION_COOKIE_NAME = "dilms_session"
SESSION_COOKIE_AGE = 14 * 86400
SESSION_COOKIE_HTTPONLY = True
if ENABLE_HTTPS:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_SSL_REDIRECT = True
    if len(SECRET_KEY) < 48 or DEBUG or not os.getenv("POSTGRES_HOST"):
        raise ImproperlyConfigured("Production requires a strong secret, PostgreSQL and DEBUG=0")
USE_TZ = True
TIME_ZONE = "UTC"
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
MEDIA_ROOT = os.getenv("MEDIA_ROOT", str(BASE_DIR / "media"))
MEDIA_STORAGE = os.getenv("MEDIA_STORAGE", "filesystem")
if MEDIA_STORAGE == "s3":
    if os.getenv("DILMS_PLAYGROUND") == "1":
        raise ImproperlyConfigured("Playground requires local media.")
    endpoint = os.getenv("S3_ENDPOINT", "")
    try:
        remote = urlsplit(endpoint)
        secure = (
            remote.scheme == "https"
            and remote.hostname
            and remote.port != 0
            and remote.username is None
            and not remote.path.strip("/")
            and not remote.query
            and not remote.fragment
        )
    except ValueError:
        secure = False
    if endpoint != "http://objects:8333" and not secure:
        raise ImproperlyConfigured("S3 requires an HTTPS origin or the internal objects service.")
    bucket = os.getenv("S3_BUCKET", "")
    if not re.fullmatch(r"[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]", bucket) or ".." in bucket:
        raise ImproperlyConfigured("Set a valid S3_BUCKET.")
    if any(not os.getenv(key, "").strip() for key in ("S3_ACCESS_KEY", "S3_SECRET_KEY", "S3_REGION")):
        raise ImproperlyConfigured("S3 requires explicit access keys and region.")
    STORAGES = {
        "default": {
            "BACKEND": "studio.storage.PrivateStorage",
            "OPTIONS": {
                "endpoint": endpoint,
                "bucket": bucket,
                "region": os.environ["S3_REGION"],
                "access_key": os.environ["S3_ACCESS_KEY"],
                "secret_key": os.environ["S3_SECRET_KEY"],
            },
        },
        "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    }
elif MEDIA_STORAGE != "filesystem" or ENABLE_HTTPS:
    raise ImproperlyConfigured("Use MEDIA_STORAGE=s3 in production or filesystem for local development.")
DATA_UPLOAD_MAX_MEMORY_SIZE = 12 * 1024 * 1024
FILE_UPLOAD_PERMISSIONS = 0o600
if os.getenv("POSTGRES_HOST"):
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "HOST": os.environ["POSTGRES_HOST"],
            "USER": os.environ["POSTGRES_USER"],
            "PASSWORD": os.environ["POSTGRES_PASSWORD"],
            "NAME": os.environ["POSTGRES_DB"],
            "PORT": os.getenv("POSTGRES_PORT", "5432"),
        }
    }
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": BASE_DIR / "dev.sqlite3",
            "OPTIONS": {"transaction_mode": "IMMEDIATE"},
        }
    }
if os.getenv("REDIS_URL"):
    CHANNEL_LAYERS = {
        "default": {
            "BACKEND": "channels_redis.core.RedisChannelLayer",
            "CONFIG": {"hosts": [os.environ["REDIS_URL"]]},
        }
    }
else:
    CHANNEL_LAYERS = {"default": {"BACKEND": "channels.layers.InMemoryChannelLayer"}}

# Optional, independent of SECRET_KEY. Keep these out of the database and application logs.
TUNNEL_ENCRYPTION_KEY = os.getenv("TUNNEL_ENCRYPTION_KEY", "")
TUNNEL_WORKER_TOKEN = os.getenv("TUNNEL_WORKER_TOKEN", "")
# Exact connector-facing origin for resource indicators, never an outbound proxy target.
TUNNEL_RESOURCE_ORIGIN = os.getenv("TUNNEL_RESOURCE_ORIGIN", "https://api.openai.com")

# Prefer a private relay when configured. Direct mode is useful on a local network.
RTC_TURN_URLS = [s.strip() for s in os.getenv("RTC_TURN_URLS", "").split(",") if s.strip()]
RTC_TURN_SECRET = os.getenv("RTC_TURN_SECRET", "")
_relay = os.getenv("RTC_RELAY_ONLY", "")
if _relay not in {"", "0", "1"}:
    raise ImproperlyConfigured("Set RTC_RELAY_ONLY to 0 or 1")
RTC_RELAY_ONLY = _relay == "1" if _relay else bool(RTC_TURN_URLS)
if (RTC_RELAY_ONLY and not RTC_TURN_URLS) or (
    RTC_TURN_URLS
    and (
        len(RTC_TURN_SECRET) < 32
        or len(RTC_TURN_URLS) > 4
        or any(
            not re.fullmatch(
                r"turns?:(?:[\w.-]+|\[[0-9A-Fa-f:]+\])(?::\d{1,5})?(?:\?transport=(?:udp|tcp))?", url
            )
            for url in RTC_TURN_URLS
        )
    )
):
    raise ImproperlyConfigured("Check RTC_TURN_URLS, RTC_RELAY_ONLY and RTC_TURN_SECRET")
