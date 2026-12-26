"""Paginate an already authorized, deterministically ordered sequence."""

from collections.abc import Iterable
from typing import Protocol

from django.core import signing

from shared.errors import Problem, require


class _Sliceable[T](Protocol):
    def __getitem__(self, key: slice, /) -> Iterable[T]: ...


def page[T](
    rows: _Sliceable[T],
    *,
    scope: str,
    limit: int = 25,
    cursor: str | None = None,
) -> tuple[list[T], str | None]:
    require(1 <= limit <= 100, 422, "page.limit", "Размер страницы от 1 до 100")
    salt = f"dilms.page.{scope}"
    start = 0
    if cursor is not None:
        try:
            start = int(signing.loads(cursor, salt=salt))
        except (signing.BadSignature, TypeError, ValueError) as error:
            raise Problem(422, "page.cursor", "Устаревшая ссылка на страницу") from error
    fetched = list(rows[start : start + limit + 1])
    next_cursor = signing.dumps(start + limit, salt=salt) if len(fetched) > limit else None
    return fetched[:limit], next_cursor
