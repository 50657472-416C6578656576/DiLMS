import os
from collections.abc import Callable
from typing import cast

from asgiref.typing import ASGI3Application
from channels.auth import AuthMiddlewareStack
from channels.routing import ProtocolTypeRouter, URLRouter
from channels.security.websocket import OriginValidator
from django.conf import settings
from django.core.asgi import get_asgi_application
from django.urls import path
from django.urls.resolvers import URLPattern

os.environ.setdefault("DJANGO_SETTINGS_MODULE", "config.settings")


def build_application() -> ProtocolTypeRouter:
    http = cast(ASGI3Application, get_asgi_application())
    # Channels uses Django's path builder with ASGI callables, outside the HTTP view overloads.
    socket_path = cast(Callable[[str, ASGI3Application], URLPattern], path)
    # Initialize Django's app registry before loading consumers that use models.
    from modules.classroom.consumers import CallEvents, RoomEvents

    sockets = URLRouter(
        [
            socket_path("ws/v2/rooms/<int:lesson_id>", RoomEvents.as_asgi()),
            socket_path("ws/v2/calls/<int:lesson_id>", CallEvents.as_asgi()),
        ]
    )
    return ProtocolTypeRouter(
        {
            "http": http,
            "websocket": OriginValidator(AuthMiddlewareStack(sockets), settings.CSRF_TRUSTED_ORIGINS),
        }
    )


application = build_application()
