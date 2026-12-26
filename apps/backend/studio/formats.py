"""Public rows and private answer keys for the classroom and self-practice."""

import json
from random import SystemRandom

from .http import Invalid, check, string
from .training import normalize_answer


def _list(raw):
    try:
        values = json.loads(raw) if isinstance(raw, str) else raw
    except RecursionError:
        raise Invalid("Проверьте строки упражнения.") from None
    check(isinstance(values, list))
    return values


def clean(kind, data):
    choices = _list(data["choices"])
    if kind == "table":
        check(2 <= len(choices) <= 20, "Добавьте заголовок и от 1 до 19 строк.")
        rows = []
        width = 0
        for line in choices:
            row = _list(string(line, 12000, True))
            width = width or len(row)
            check(2 <= len(row) == width <= 6, "Проверьте число столбцов в таблице.")
            cells = [string(value, 300, not rows) for value in row]
            check(any(cells), "Заполните хотя бы одну ячейку в каждой строке.")
            rows.append(json.dumps(cells, ensure_ascii=False, separators=(",", ":")))
        return rows, []

    accepted = _list(data["accepted"])
    count = len(accepted)
    if kind == "listening":
        check(1 <= len(choices) == count <= 8, "Заполните от 1 до 8 вопросов и ответов.")
        answers = [string(value, 500, True) for value in accepted]
        check(
            all(normalize_answer(x) for a in answers for x in a.split("|")),
            "Уберите пустые варианты ответа.",
        )
        return [string(value, 500, True) for value in choices], answers

    check(2 <= count <= 12 and len(choices) in (count, count * 2), "Заполните от 2 до 12 пар.")
    left = [string(value, 300, True) for value in choices[:count]]
    answers = [string(value, 300, True) for value in accepted]
    check(len(set(left)) == len(set(answers)) == count, "В каждом столбце нужны разные значения.")
    # Library preview and confirmation must use exactly the same public permutation.
    right = [string(value, 300, True) for value in choices[count:]]
    if right:
        check(set(right) == set(answers))
    else:
        right = answers.copy()
        SystemRandom().shuffle(right)
    return left + right, answers


def evaluate(block, value, *, draft=False):
    if not value and draft:
        return None
    values = _list(value)
    check(len(values) == len(block.accepted), "Проверьте количество ответов.")
    match = block.kind == "match"
    parts = [string(v, 300 if match else 500, not draft) for v in values]
    if match:
        used = [v for v in parts if v]
        check(
            len(used) == len(set(used)) and set(used) <= set(block.accepted), "Проверьте выбранные пары."
        )
        return parts == block.accepted
    return all(
        normalize_answer(part).casefold() in {normalize_answer(a).casefold() for a in key.split("|")}
        for part, key in zip(parts, block.accepted, strict=True)
    )
