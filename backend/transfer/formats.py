import json
from collections import defaultdict, deque

from .snapshot import Row, ensure

EXERCISES = {"gap", "choice", "open", "fix", "multi", "order", "voice", "match", "listening"}


def ids(options: list[str], values: list[str], offset: int = 0) -> list[int]:
    remaining: dict[str, deque[int]] = defaultdict(deque)
    for number, item in enumerate(options, offset + 1):
        remaining[item].append(number)
    result = []
    for value in values:
        ensure(bool(remaining[value]), "unknown_option")
        result.append(remaining[value].popleft())
    return result


def question(row: Row) -> Row:
    kind = row["kind"]
    ensure(kind in EXERCISES | {"text", "link", "file", "table"}, "block_format")
    options = row.get("choices", [])
    accepted = row.get("accepted", [])
    values: list[Row] = [{"id": number, "text": text} for number, text in enumerate(options, 1)]
    if kind in {"choice", "order", "multi"}:
        accepted = ids(options, accepted)
    if kind == "match":
        split = len(accepted)
        ensure(len(options) == 2 * split, "matching_options")
        for index, value in enumerate(values):
            value["side"] = "left" if index < split else "right"
        accepted = ids(options[split:], accepted, split)
    return {"kind": kind, "prompt": row["prompt"], "options": values, "answer_key": accepted}


def spec(row: Row) -> Row:
    return {
        **question(row),
        "hint": row.get("hint", ""),
        "skill": row.get("skill", ""),
        "url": row.get("url", ""),
        "warmup": row.get("review", False),
        "minutes": row.get("minutes", 0),
    }


def answer(block: Row, raw: str) -> Row:
    kind = block["kind"]
    if kind in {"gap", "open", "fix"}:
        return {"type": "text", "value": raw}
    if kind == "voice":
        return {"type": "voice", "value": "audio"}
    options = block["choices"]
    if kind == "choice":
        return {"type": "choice", "value": ids(options, [raw])[0]}
    parts = json.loads(raw)
    ensure(isinstance(parts, list), "answer_shape")
    if kind == "listening":
        return {"type": kind, "value": [{"id": i, "text": v} for i, v in enumerate(parts, 1) if v]}
    if kind == "match":
        split = len(block["accepted"])
        return {
            "type": kind,
            "value": [
                {"left": i, "right": ids(options[split:], [v], split)[0]}
                for i, v in enumerate(parts, 1)
                if v
            ],
        }
    ensure(kind in ("multi", "order"), "answer_format")
    return {"type": kind, "value": ids(options, parts)}
