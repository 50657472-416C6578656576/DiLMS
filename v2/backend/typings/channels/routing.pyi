from collections.abc import Mapping, Sequence

from asgiref.typing import ASGI3Application, ASGIReceiveCallable, ASGISendCallable, Scope
from django.urls.resolvers import URLPattern

class ProtocolTypeRouter:
    def __init__(self, application_mapping: Mapping[str, ASGI3Application]) -> None: ...
    async def __call__(
        self, scope: Scope, receive: ASGIReceiveCallable, send: ASGISendCallable
    ) -> None: ...

def URLRouter(routes: Sequence[URLPattern]) -> ASGI3Application: ...
