from typing import Literal

from shared.errors import require

type MarkKind = Literal["stroke", "text", "clear", "undo"]


def _point(value: object) -> bool:
    return (
        isinstance(value, list)
        and len(value) == 2
        and all(type(n) is int and 0 <= n <= bound for n, bound in zip(value, (1000, 600), strict=True))
    )


def _valid(kind: MarkKind, payload: dict[str, object]) -> bool:
    if kind == "clear":
        return not payload
    if kind == "undo":
        target = payload.get("target")
        return set(payload) == {"target"} and type(target) is int and target > 0
    if payload.get("color") not in ("ink", "red", "blue", "green"):
        return False
    if kind == "stroke":
        points = payload.get("points")
        return (
            set(payload) == {"points", "color"}
            and isinstance(points, list)
            and 1 <= len(points) <= 256
            and all(_point(p) for p in points)
        )
    text = payload.get("text")
    return (
        set(payload) == {"at", "text", "color"}
        and _point(payload.get("at"))
        and isinstance(text, str)
        and bool(text.strip())
        and len(text) <= 80
        and text.isprintable()
        and "<" not in text
        and ">" not in text
    )


def validate_mark(kind: MarkKind, payload: dict[str, object]) -> None:
    require(_valid(kind, payload), 422, "board.invalid", "Проверьте действие на доске")
