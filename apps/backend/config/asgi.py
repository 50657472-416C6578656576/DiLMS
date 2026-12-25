import os

from channels.auth import AuthMiddlewareStack
from channels.routing import ProtocolTypeRouter, URLRouter
from channels.security.websocket import OriginValidator
from django.conf import settings
from django.core.asgi import get_asgi_application
from django.urls import path

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")
http = get_asgi_application()
from studio.calls import CallEvents
from studio.live import LessonEvents

origins = settings.CSRF_TRUSTED_ORIGINS or ["http://localhost:5173", "http://127.0.0.1:5173"]
application = ProtocolTypeRouter(
    {
        "http": http,
        "websocket": OriginValidator(
            AuthMiddlewareStack(
                URLRouter(
                    [
                        path("ws/call/<int:lid>/", CallEvents.as_asgi()),
                        path("ws/room/<int:lid>/", LessonEvents.as_asgi()),
                    ]
                )
            ),
            origins,
        ),
    }
)
