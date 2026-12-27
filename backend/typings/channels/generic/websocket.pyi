from typing import Any

from asgiref.typing import ASGI3Application, ASGIReceiveCallable, ASGISendCallable, Scope
from channels.layers import BaseChannelLayer

class AsyncJsonWebsocketConsumer:
    scope: dict[str, Any]
    channel_layer: BaseChannelLayer
    channel_name: str
    groups: list[str]
    async def __call__(
        self, scope: Scope, receive: ASGIReceiveCallable, send: ASGISendCallable
    ) -> None: ...
    @classmethod
    def as_asgi(cls) -> ASGI3Application: ...
    async def accept(self) -> None: ...
    async def close(self, code: int | None = ...) -> None: ...
    async def send_json(self, content: object) -> None: ...
