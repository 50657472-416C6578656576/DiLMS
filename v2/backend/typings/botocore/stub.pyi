from collections.abc import Mapping
from types import TracebackType
from typing import Self

class Stubber:
    def __init__(self, client: object) -> None: ...
    def __enter__(self) -> Self: ...
    def __exit__(
        self,
        exc_type: type[BaseException] | None,
        exc_value: BaseException | None,
        traceback: TracebackType | None,
    ) -> None: ...
    def add_response(
        self, method: str, service_response: Mapping[str, object], expected_params: Mapping[str, object]
    ) -> None: ...
    def assert_no_pending_responses(self) -> None: ...
