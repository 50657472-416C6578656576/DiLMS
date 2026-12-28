"""V2 never consumes V1 database, storage, secrets or session variables."""

import os
import re
from pathlib import Path
from secrets import token_urlsafe
from urllib.parse import urlsplit

from django.core.exceptions import ImproperlyConfigured

ROOT = Path(__file__).resolve().parents[2]


def env(key: str, default: str = "") -> str:
    return os.environ.get("V2_" + key, default)


def required(key: str) -> str:
    value = env(key)
    if not value:
        raise ImproperlyConfigured(f"V2_{key} is required")
    return value


INSTANCE = env("INSTANCE", "local")
if not re.fullmatch(r"[a-z0-9][a-z0-9_-]{0,47}", INSTANCE):
    raise ImproperlyConfigured("Invalid V2_INSTANCE")
RUNTIME = ROOT / ".runtime" / INSTANCE
RUNTIME.mkdir(mode=0o700, parents=True, exist_ok=True)
LIVE = env("ENV", "development") == "production"
MAINTENANCE = env("MAINTENANCE") == "1"
if env("ENV", "development") not in {"development", "production", "test"}:
    raise ImproperlyConfigured("Unknown V2_ENV")
SECRET_KEY = required("SECRET_KEY") if LIVE else env("SECRET_KEY") or token_urlsafe(48)
SETUP_TOKEN = env("SETUP_TOKEN")
DEBUG = False
ALLOWED_HOSTS = (required("HOSTS") if LIVE else env("HOSTS", "localhost,127.0.0.1")).split(",")
CSRF_TRUSTED_ORIGINS = (
    required("ORIGINS") if LIVE else env("ORIGINS", "http://localhost:5174,http://127.0.0.1:5174")
).split(",")
if LIVE and (len(SECRET_KEY) < 48 or any(not o.startswith("https://") for o in CSRF_TRUSTED_ORIGINS)):
    raise ImproperlyConfigured("Use a strong secret and HTTPS origins")
ROOT_URLCONF = "config.urls"
TEMPLATES = [{"BACKEND": "django.template.backends.django.DjangoTemplates", "APP_DIRS": True}]
ASGI_APPLICATION = "config.asgi.application"
INSTALLED_APPS = [
    "django.contrib.auth",
    "django.contrib.contenttypes",
    "django.contrib.sessions",
    "shared",
    "modules.identity",
    "modules.planning",
    "modules.content",
    "modules.practice",
    "modules.media",
    "modules.billing",
    "modules.notifications",
    "modules.classroom",
    "modules.vocabulary",
    "modules.progress",
    "modules.integrations",
    "transfer",
    "recovery",
]
MIDDLEWARE = [
    "django.middleware.security.SecurityMiddleware",
    "django.middleware.clickjacking.XFrameOptionsMiddleware",
    "config.middleware.PrivateResponse",
    "django.contrib.sessions.middleware.SessionMiddleware",
    "django.contrib.auth.middleware.AuthenticationMiddleware",
    "django.middleware.csrf.CsrfViewMiddleware",
]
CSRF_FAILURE_VIEW = "config.middleware.csrf_failure"
AUTH_PASSWORD_VALIDATORS = [
    {"NAME": "django.contrib.auth.password_validation." + cls}
    for cls in (
        "UserAttributeSimilarityValidator",
        "MinimumLengthValidator",
        "CommonPasswordValidator",
        "NumericPasswordValidator",
    )
]
DEFAULT_AUTO_FIELD = "django.db.models.BigAutoField"
USE_TZ = True
TIME_ZONE = "UTC"
APPEND_SLASH = False
SESSION_COOKIE_NAME = f"dilms_v2_{INSTANCE}"
CSRF_COOKIE_NAME = "v2_csrf" if INSTANCE == "local" else f"v2_csrf_{INSTANCE}"
SESSION_COOKIE_HTTPONLY = True
SESSION_COOKIE_SECURE = CSRF_COOKIE_SECURE = LIVE
SESSION_COOKIE_SAMESITE = CSRF_COOKIE_SAMESITE = "Lax"
SECURE_REFERRER_POLICY = "no-referrer"
if LIVE:
    SECURE_PROXY_SSL_HEADER = ("HTTP_X_FORWARDED_PROTO", "https")
    SECURE_SSL_REDIRECT = True
    SECURE_HSTS_SECONDS = int(env("HSTS_SECONDS", "300"))

DATABASES: dict[str, dict[str, object]]
if LIVE or env("POSTGRES_HOST"):
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.postgresql",
            "HOST": required("POSTGRES_HOST"),
            "PORT": env("POSTGRES_PORT", "5432"),
            "NAME": required("POSTGRES_DB"),
            "USER": required("POSTGRES_USER"),
            "PASSWORD": required("POSTGRES_PASSWORD"),
            "CONN_MAX_AGE": 0,
            "OPTIONS": {"connect_timeout": 3},
        }
    }
else:
    DATABASES = {
        "default": {
            "ENGINE": "django.db.backends.sqlite3",
            "NAME": str(RUNTIME / "studio.sqlite3"),
            "OPTIONS": {"transaction_mode": "IMMEDIATE"},
        }
    }

REDIS_URL = required("REDIS_URL") if LIVE else env("REDIS_URL")
# Channels waits five seconds in BZPOPMIN. The socket must outlive an empty poll.
CHANNEL_LAYERS: dict[str, dict[str, object]] = (
    {
        "default": {
            "BACKEND": "channels_redis.core.RedisChannelLayer",
            "CONFIG": {
                "hosts": [{"address": REDIS_URL, "socket_timeout": 12, "socket_connect_timeout": 2}],
                "prefix": f"dilms.v2.{INSTANCE}",
            },
        }
    }
    if REDIS_URL
    else {"default": {"BACKEND": "channels.layers.InMemoryChannelLayer"}}
)

MEDIA_ROOT = RUNTIME / "media"
if LIVE or env("S3_BUCKET"):
    endpoint = urlsplit(required("S3_ENDPOINT"))
    if (
        not endpoint.hostname
        or endpoint.username
        or endpoint.query
        or endpoint.fragment
        or endpoint.path.strip("/")
        or (endpoint.scheme != "https" and (LIVE or endpoint.hostname not in {"127.0.0.1", "localhost"}))
    ):
        raise ImproperlyConfigured("Invalid private object store endpoint")
    STORAGES = {
        "default": {
            "BACKEND": "storages.backends.s3.S3Storage",
            "OPTIONS": {
                "bucket_name": required("S3_BUCKET"),
                "region_name": required("S3_REGION"),
                "access_key": required("S3_ACCESS_KEY"),
                "secret_key": required("S3_SECRET_KEY"),
                "endpoint_url": endpoint.geturl(),
                "location": f"v2/{INSTANCE}",
                "querystring_auth": True,
                "default_acl": None,
                "file_overwrite": False,
                "addressing_style": "path",
            },
        },
        "staticfiles": {"BACKEND": "django.contrib.staticfiles.storage.StaticFilesStorage"},
    }

RTC_RELAY_ONLY = env("RTC_RELAY_ONLY") == "1"
TURN_URLS = list(filter(None, env("TURN_URLS").split(",")))
TURN_SECRET = env("TURN_SECRET")
if RTC_RELAY_ONLY and not (TURN_URLS and TURN_SECRET):
    raise ImproperlyConfigured("TURN must be configured for relay-only calls")

VOCABULARY_PATH = env("VOCABULARY_PATH")
MCP_ORIGIN = env("MCP_ORIGIN", "http://127.0.0.1:8012")
MCP_INTERNAL_TOKEN = env("MCP_INTERNAL_TOKEN")
MCP_REDIRECT_URIS = env(
    "MCP_REDIRECT_URIS", "https://chatgpt.com/connector_platform_oauth_redirect"
).split(",")
TUNNEL_ENCRYPTION_KEY = env("TUNNEL_ENCRYPTION_KEY")
TUNNEL_RESOURCE_ORIGIN = env("TUNNEL_RESOURCE_ORIGIN", "https://api.openai.com")
MCP_CLIENT_ID = env("MCP_CLIENT_ID", "dilms-chatgpt")

REQUEST_METRICS = env("REQUEST_METRICS", "1" if LIVE else "0") == "1"
LOGGING = {
    "version": 1,
    "disable_existing_loggers": False,
    "handlers": {
        "metrics": {"class": "logging.StreamHandler"},
        "discard": {"class": "logging.NullHandler"},
    },
    "loggers": {
        "dilms.request": {"handlers": ["metrics"], "level": "INFO", "propagate": False},
        # Django's default access and exception logs can include raw URLs and query text.
        "django.request": {"handlers": ["discard"], "propagate": False},
        "django.security": {"handlers": ["discard"], "propagate": False},
    },
}
