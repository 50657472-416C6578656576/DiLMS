from collections.abc import Sequence

from asgiref.typing import ASGI3Application

def OriginValidator(
    application: ASGI3Application, allowed_origins: Sequence[str]
) -> ASGI3Application: ...
