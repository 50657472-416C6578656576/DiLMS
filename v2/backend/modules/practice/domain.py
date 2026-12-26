from dataclasses import dataclass

EDITABLE = {"draft", "incorrect", "returned"}


def normalize(text: str) -> str:
    return " ".join(text.replace("’", "'").casefold().split())


class InvalidAnswer(ValueError):
    pass


def valid(condition: bool) -> None:
    if not condition:
        raise InvalidAnswer


@dataclass(frozen=True)
class QuestionData:
    kind: str
    options: list[dict[str, str | int]]
    key: list[str | int]


def _sequence(q: QuestionData, value: list[int], submit: bool) -> bool:
    values = {o["id"]: o["text"] for o in q.options}
    valid(len(set(value)) == len(value) and set(value) <= values.keys())
    if q.kind == "multi":
        valid(not submit or bool(value))
        return set(q.key) == set(value)
    valid(not submit or len(value) == len(values))
    return [values[i] for i in value] == [values[i] for i in q.key]


def _pairs(q: QuestionData, value: list[dict[str, int]], submit: bool) -> bool:
    left = [o["id"] for o in q.options if o.get("side") == "left"]
    right = {o["id"] for o in q.options if o.get("side") == "right"}
    pairs = {p["left"]: p["right"] for p in value}
    valid(len(pairs) == len(value) == len(set(pairs.values())))
    valid(set(pairs) <= set(left) and set(pairs.values()) <= right)
    valid(not submit or len(pairs) == len(left))
    return pairs == dict(zip(left, q.key, strict=True))


def _listening(q: QuestionData, value: list[dict[str, str | int]], submit: bool) -> bool:
    ids = [o["id"] for o in q.options]
    answers = {item["id"]: normalize(str(item["text"])) for item in value}
    valid(len(answers) == len(value) and set(answers) <= set(ids))
    valid(not submit or (len(answers) == len(ids) and all(answers.values())))
    return all(
        answers.get(i) in {normalize(option) for option in str(key).split("|")}
        for i, key in zip(ids, q.key, strict=True)
    )


def check(q: QuestionData, answer: dict[str, object], *, submit: bool, files: bool) -> bool | None:
    kind, value = answer["type"], answer["value"]
    expected = "text" if q.kind in {"gap", "fix", "open"} else q.kind
    valid(kind == expected)
    if kind == "text":
        valid(isinstance(value, str))
        text = normalize(str(value))
        valid(not submit or bool(text) or (q.kind == "open" and files))
        return None if q.kind == "open" else text in {normalize(str(x)) for x in q.key}
    if kind == "choice":
        valid(value in {o["id"] for o in q.options})
        return value in q.key
    if kind == "voice":
        valid(submit and files and value == "audio")
        return None
    if not isinstance(value, list):
        raise InvalidAnswer
    if kind in {"order", "multi"}:
        return _sequence(q, value, submit)
    if kind == "match":
        return _pairs(q, value, submit)
    if kind == "listening":
        return _listening(q, value, submit)
    raise InvalidAnswer
