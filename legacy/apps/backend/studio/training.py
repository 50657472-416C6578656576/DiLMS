"""Automatic vocabulary exercises and the first scheduled attempt per pupil day."""

import re
from datetime import timedelta
from unicodedata import category, normalize
from uuid import UUID

from django.db.models import F
from django.shortcuts import get_object_or_404

from .http import check, check_revision, endpoint, number, require, string
from .models import VocabularyAttempt

REVIEW_DAYS = (1, 3, 7, 14, 30, 60)
# Match the browser's treatment of pasted punctuation and invisible formatting.
PUNCTUATION = str.maketrans("’‘ʼ‐‑", "'''--", "\u00ad\u200b\u200c\u200d\u2060\ufeff")
# Keep the original question type on retries even if the matching synonym
# has since been edited or removed. These codes are never valid client modes.
ALTERNATIVES = {
    "choice": "alt_choice",
    "write": "alt_write",
    "definition": "alt_def",
    "context": "alt_ctx",
}
MODES = (*ALTERNATIVES, "cards")


def _clean(text):
    return " ".join(normalize("NFC", text.translate(PUNCTUATION)).split())


def normalize_answer(text):
    return _clean(text).lower()


def _continues(text, pos, step):
    # Quotation marks are boundaries. Apostrophes within words join both parts.
    if 0 <= pos < len(text) and text[pos] == "'":
        pos += step
    return 0 <= pos < len(text) and (text[pos] == "-" or category(text[pos])[0] in "LNM")


def _occurrences(text, term):
    # Mirror the browser's Unicode boundaries, including contractions and hyphens.
    term = _clean(term)
    if not term:
        return
    for match in re.finditer(re.escape(term), text, flags=re.IGNORECASE):
        if _continues(text, match.start() - 1, -1):
            continue
        if _continues(text, match.end(), 1):
            continue
        yield match


def prompts_for(entry, mode, direction="en", *, example=None):
    """Every usable clue can make another entry's answer correct."""
    if mode not in ("definition", "context"):
        yield entry.translation if direction == "en" else entry.term
        return

    def reveals(text):
        return any(any(_occurrences(text, term)) for term in (entry.term, *entry.aliases))

    if mode == "definition":
        definition = _clean(entry.definition)
        if definition and not reveals(definition):
            yield definition
        return
    for index, raw in enumerate(entry.examples):
        if example is not None and index != example:
            continue
        text = _clean(raw)
        if "__" in text:
            continue
        matches = list(_occurrences(text, entry.term))
        if len(matches) != 1:
            continue
        match = matches[0]
        masked = text[: match.start()] + "___" + text[match.end() :]
        if any(c.isalnum() for c in masked) and not reveals(masked):
            yield masked


def prompt_for(entry, mode, direction="en", *, example=None):
    return next(prompts_for(entry, mode, direction, example=example), "")


def _own_answers(entry, direction):
    return (entry.term, *entry.aliases) if direction == "en" else (entry.translation,)


def unique_answers(entries, direction="en"):
    answers = {}
    for word in entries:
        for value in _own_answers(word, direction):
            if normalized := normalize_answer(value):
                answers.setdefault(normalized, value)
    return list(answers.values())


def _matching_entries(entry, entries, mode, direction, prompt):
    """Include alternatives for identical prompts anywhere in the visible vocabulary."""
    key = normalize_answer(prompt)
    if not key:
        return
    yield entry
    for word in entries:
        if word.pk == entry.pk:
            continue
        if direction == "ru":
            # An English prompt can also be another word's accepted synonym.
            if any(normalize_answer(term) == key for term in (word.term, *word.aliases)):
                yield word
        elif any(normalize_answer(clue) == key for clue in prompts_for(word, mode, direction)):
            yield word


def accepted_answers(entry, entries, mode="write", direction="en", *, prompt=None):
    if prompt is None:
        prompt = prompt_for(entry, mode, direction)
    return unique_answers(_matching_entries(entry, entries, mode, direction, prompt), direction)


def _one_edit(answer, expected):
    """A missing, extra, substituted or transposed character is feedback, never a pass."""
    if len(expected) < 5 or abs(len(answer) - len(expected)) > 1:
        return False
    i = 0
    while i < min(len(answer), len(expected)) and answer[i] == expected[i]:
        i += 1
    if len(answer) == len(expected):
        return answer[i + 1 :] == expected[i + 1 :] or (
            answer[i : i + 2] == expected[i : i + 2][::-1] and answer[i + 2 :] == expected[i + 2 :]
        )
    if len(answer) < len(expected):
        return answer[i:] == expected[i + 1 :]
    return answer[i + 1 :] == expected[i:]


def update_schedule(entry, today, remembered, *, choice=False, alternative=False):
    require(
        entry.review_due is None or entry.review_due <= today,
        "Эту карточку уже повторили. Обновите словарь.",
        409,
    )
    # A valid answer from a different entry says nothing about recall of this
    # word. Keep the existing stage and offer it again tomorrow.
    days = 1
    if not alternative:
        if not remembered:
            entry.review_stage = 0
        elif choice:
            # Recognition never advances an existing interval. Check again tomorrow.
            entry.review_stage = max(entry.review_stage, 1)
        else:
            entry.review_stage = min(entry.review_stage + 1, len(REVIEW_DAYS))
            days = REVIEW_DAYS[entry.review_stage - 1]
    entry.review_due = today + timedelta(days=days)
    entry.review_count += 1
    entry.save(update_fields=["review_count", "review_stage", "review_due"])


def statistics(entries):
    """No self-ratings, retired meanings or answer text in the shared summary."""
    versions = {word.pk: word for word in entries if word.review_count}
    rows = (
        VocabularyAttempt.objects.filter(
            entry_id__in=versions, training_version=F("entry__training_version")
        )
        .exclude(mode__in=("cards", *ALTERNATIVES.values()))
        .order_by("entry_id", "pk")
        .values_list("entry_id", "training_version", "review_revision", "mode", "assisted", "correct")
    )
    result = {}
    for pk, version, revision, mode, assisted, correct in rows.iterator():
        # A concurrent edit or submission between the two SELECTs belongs to the next poll.
        word = versions[pk]
        if word.training_version != version or revision >= word.review_count:
            continue
        if pk not in result:
            result[pk] = {
                "id": pk,
                "choices": 0,
                "recognized": 0,
                "written": 0,
                "produced": 0,
                "assisted": 0,
                "recent": [],
            }
        stat = result[pk]
        success = correct and not assisted
        stat["choices" if mode == "choice" else "written"] += 1
        stat["recognized" if mode == "choice" else "produced"] += int(success)
        stat["assisted"] += int(assisted)
        stat["last"] = "wrong" if not correct else "assisted" if assisted else "correct"
        stat["recent"] = [*stat["recent"][-4:], success]
    return list(result.values())


def _grade(entry, visible, mode, direction, answer, remembered, example):
    if mode not in ("context", "definition"):
        check(entry.translation.strip(), "Сначала добавьте перевод.")
    if mode == "cards":
        return remembered, False, False
    prompt = prompt_for(entry, mode, direction, example=example)
    check(prompt, "Для этого слова нет подходящей подсказки.")
    value = normalize_answer(answer)
    if not value:
        return False, False, False
    if any(normalize_answer(v) == value for v in _own_answers(entry, direction)):
        return True, False, False
    fields = ["term", "aliases", "translation"]
    if mode == "context":
        fields.append("examples")
    if mode == "definition":
        fields.append("definition")
    # Avoid loading lesson text and unrelated examples for every potential synonym.
    pool = visible.select_related(None).only(*fields).iterator()
    accepted = {
        normalize_answer(v) for v in accepted_answers(entry, pool, mode, direction, prompt=prompt)
    }
    if value in accepted:
        return True, False, True
    typo = mode != "choice" and any(_one_edit(value, v) for v in accepted)
    return False, typo, False


@endpoint("POST")
def train(request, student_id, data):
    # Shared visibility checks and the studio write lock also protect cross-tab retries.
    from .vocabulary import _today, access, serialize, visible_entries

    student, teacher = access(request.user, student_id, write=True)
    require(not teacher)
    fields = {
        "id",
        "revision",
        "review_revision",
        "request_id",
        "mode",
        "direction",
        "answer",
        "assisted",
    }
    mode = data["mode"]
    direction = data["direction"]
    check(mode in MODES and direction in ("en", "ru"))
    check(direction == "en" or mode not in ("definition", "context"))
    # Older clients always show the first usable example. New clients send
    # the original list index, never a browser-supplied prompt or solution.
    example = data.get("example")
    if "example" in data:
        check(mode == "context" and type(example) is int)
        fields.add("example")
    check(data.keys() == (fields | {"remembered"} if mode == "cards" else fields))
    answer = string(data["answer"], 500)
    assisted = data["assisted"]
    check(isinstance(assisted, bool))
    if mode == "cards":
        check(isinstance(data["remembered"], bool) and not answer)
    request_id = UUID(string(data["request_id"], 36, True))
    visible = visible_entries(student.pk, teacher=False)
    entry = get_object_or_404(visible, pk=number(data["id"]))
    check_revision(data, entry.revision)
    if example is not None:
        check(0 <= example < len(entry.examples))
    previous = entry.training_attempts.filter(request_id=request_id).first()
    if previous:
        alternative = previous.mode == ALTERNATIVES.get(mode)
        require(
            previous.training_version == entry.training_version
            and previous.review_revision == number(data["review_revision"], 0)
            and (previous.mode == mode or alternative)
            and previous.example == example
            and previous.direction == direction
            and previous.answer == answer
            and previous.assisted == assisted
            and (mode != "cards" or previous.correct == data["remembered"]),
            "Этот запрос уже использован для другого ответа.",
            409,
        )
        correct, typo = previous.correct, previous.typo
    else:
        check_revision(data, entry.review_count, "review_revision")
        correct, typo, alternative = _grade(
            entry, visible, mode, direction, answer, data.get("remembered"), example
        )
        today = _today(student)
        revision = entry.review_count
        update_schedule(
            entry, today, correct and not assisted, choice=mode == "choice", alternative=alternative
        )
        entry.training_attempts.create(
            training_version=entry.training_version,
            request_id=request_id,
            review_revision=revision,
            reviewed_on=today,
            mode=ALTERNATIVES[mode] if alternative else mode,
            example=example,
            direction=direction,
            answer=answer,
            assisted=assisted,
            correct=correct,
            typo=typo,
        )
    stats = statistics([entry])
    return {
        "entry": serialize(entry, student),
        "correct": correct,
        "alternative": alternative,
        "typo": typo,
        "stat": stats[0] if stats else None,
    }
