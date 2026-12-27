import json
from typing import Literal
from urllib.parse import urlsplit

type Kind = Literal[
    "text",
    "link",
    "file",
    "table",
    "gap",
    "choice",
    "multi",
    "order",
    "open",
    "fix",
    "voice",
    "match",
    "listening",
]
EXERCISES = frozenset({"gap", "choice", "multi", "order", "open", "fix", "voice", "match", "listening"})
AUTO = EXERCISES - {"voice", "open"}
COPYABLE = (EXERCISES | {"text", "table"}) - {"listening"}


def valid_link(url: str) -> bool:
    try:
        split = urlsplit(url)
        return bool(
            split.scheme in {"http", "https"}
            and split.hostname
            and not split.username
            and not split.password
            and len(url) <= 2048
        )
    except ValueError:
        return False


def valid_table(options: list[dict[str, object]]) -> bool:
    if not options:
        return True
    try:
        rows = [json.loads(str(o["text"])) for o in options]
    except (ValueError, RecursionError):
        return False
    return 2 <= len(rows) <= 20 and all(
        isinstance(row, list)
        and 2 <= len(row) == len(rows[0]) <= 6
        and all(isinstance(cell, str) and len(cell) <= 300 for cell in row)
        for row in rows
    )


def valid_key(kind: str, options: list[dict[str, object]], key: list[str | int]) -> bool:
    if kind == "table":
        return not key and valid_table(options)
    if kind == "listening" and any(not part.strip() for k in key for part in str(k).split("|")):
        return False
    if kind in {"gap", "fix", "listening"}:
        count_ok = len(key) == len(options) if kind == "listening" else not options
        return count_ok and bool(key) and all(isinstance(s, str) and s.strip() for s in key)
    if kind not in {"choice", "multi", "match", "order"}:
        return not key and not options
    if len(options) < 2 or not key or len(set(key)) != len(key):
        return False
    ids = {option["id"] for option in options}
    if kind == "match":
        left = [o for o in options if o.get("side") == "left"]
        right = {o["id"] for o in options if o.get("side") == "right"}
        return len(left) == len(right) >= 2 and len(options) == 2 * len(left) and set(key) == right
    if kind == "order":
        return ids == set(key) and len({o["text"] for o in options}) > 1
    return set(key) <= ids and (kind == "multi" or len(key) == 1)


def valid_content(
    kind: str, prompt: str, options: list[dict[str, object]], key: list[str | int], url: str
) -> bool:
    if kind not in EXERCISES | {"file", "link", "text", "table"} or not prompt.strip():
        return False
    if len(prompt) > 16000 or len(options) > 100 or len(key) > 100:
        return False
    if any(not isinstance(o.get("id"), int) or not str(o.get("text", "")).strip() for o in options):
        return False
    if len({o["id"] for o in options}) != len(options):
        return False
    if not (valid_link(url) if kind == "link" else not url):
        return False
    return valid_key(kind, options, key)
