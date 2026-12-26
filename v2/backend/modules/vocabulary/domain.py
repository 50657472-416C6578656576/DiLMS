import re
from dataclasses import dataclass
from typing import Literal
from unicodedata import normalize

type Source = Literal["translation", "definition", "context"]
type Mode = Literal["choice", "write", "definition", "context", "cards"]
type Direction = Literal["en", "ru"]
PUNCTUATION = str.maketrans("’‘ʼ‐‑", "'''--", "\u00ad\u200b\u200c\u200d\u2060\ufeff")
INTERVALS = (1, 3, 7, 14, 30, 60)


def clean(text: str) -> str:
    return " ".join(normalize("NFC", text.translate(PUNCTUATION)).split())


def key(text: str) -> str:
    return clean(text).casefold()


@dataclass(frozen=True, slots=True)
class Word:
    id: int
    term: str
    translation: str
    aliases: tuple[str, ...]
    examples: tuple[str, ...]
    definition: str

    def answers(self, direction: Direction) -> tuple[str, ...]:
        return (self.term, *self.aliases) if direction == "en" else (self.translation,)


def pattern(term: str) -> re.Pattern[str]:
    return re.compile(r"(?<![\w-])(?<!\w')" + re.escape(clean(term)) + r"(?![\w-]|'\w)", re.IGNORECASE)


def clues(word: Word, source: Source, index: int | None = None) -> list[str]:
    if source == "translation":
        return [word.translation] if clean(word.translation) else []
    terms = [pattern(term) for term in word.answers("en")]
    if source == "definition":
        definition = clean(word.definition)
        return [definition] if definition and not any(p.search(definition) for p in terms) else []
    result = []
    for position, example in enumerate(word.examples):
        if index is not None and index != position:
            continue
        text = clean(example)
        masked, count = terms[0].subn("___", text)
        if (
            count == 1
            and "__" not in text
            and any(c.isalnum() for c in masked)
            and not any(p.search(masked) for p in terms)
        ):
            result.append(masked)
    return result


def display(clue: str, source: Source) -> str:
    match source:
        case "translation":
            return f"Как сказать по-английски? «{clue}» — ___"
        case "definition":
            return f"Какое слово описывает определение? {clue} — ___"
        case "context":
            return clue


@dataclass(frozen=True, slots=True)
class Question:
    prompt: str
    accepted: tuple[str, ...]
    entry_ids: tuple[int, ...]


def answer_set(
    word: Word,
    words: list[Word],
    source: Source,
    clue: str,
    direction: Direction = "en",
) -> tuple[str, ...]:
    values: dict[str, str] = {}
    for candidate in [word, *words]:
        possible = candidate.answers("en") if direction == "ru" else clues(candidate, source)
        if candidate.id == word.id or any(key(option) == key(clue) for option in possible):
            for value in candidate.answers(direction):
                values.setdefault(key(value), value)
    return tuple(values.values())


def match_clues(selected: list[Word], options: dict[int, dict[str, str]]) -> dict[str, list[Word]]:
    """Find a maximum matching between words and clues before grouping duplicates."""
    owners: dict[str, int] = {}
    chosen: dict[int, str] = {}

    def assign(entry_id: int, visited: set[str]) -> bool:
        for clue in options[entry_id]:
            if clue in visited:
                continue
            visited.add(clue)
            if clue not in owners or assign(owners[clue], visited):
                owners[clue] = entry_id
                chosen[entry_id] = clue
                return True
        return False

    for word in selected:
        if not options[word.id]:
            raise ValueError("Нет подходящей подсказки")
        if not assign(word.id, set()):
            chosen[word.id] = next(iter(options[word.id]))
    groups: dict[str, list[Word]] = {}
    for word in selected:
        groups.setdefault(chosen[word.id], []).append(word)
    return groups


def build_questions(selected: list[Word], words: list[Word], source: Source) -> list[Question]:
    options: dict[int, dict[str, str]] = {word.id: {} for word in selected}
    competitors: dict[str, list[Word]] = {}
    for candidate in words:
        for value in clues(candidate, source):
            if source != "context" and "___" in value:
                continue
            normalized = key(value)
            competitors.setdefault(normalized, []).append(candidate)
            if candidate.id in options:
                options[candidate.id].setdefault(normalized, value)
    result = []
    for normalized, group in match_clues(selected, options).items():
        first = group[0]
        clue = options[first.id][normalized]
        answers: dict[str, str] = {}
        for candidate in [first, *competitors[normalized]]:
            for value in candidate.answers("en"):
                answers.setdefault(key(value), value)
        result.append(
            Question(display(clue, source), tuple(answers.values()), tuple(w.id for w in group))
        )
    return result


def one_typo(answer: str, term: str) -> bool:
    if min(len(term), len(answer)) < 4 or len(term) < 5 or abs(len(term) - len(answer)) > 1:
        return False
    i = next(
        (i for i, pair in enumerate(zip(answer, term, strict=False)) if pair[0] != pair[1]),
        min(len(answer), len(term)),
    )
    if len(term) == len(answer):
        return answer != term and (
            term[i + 1 :] == answer[i + 1 :]
            or (term[i : i + 2] == answer[i : i + 2][::-1] and term[i + 2 :] == answer[i + 2 :])
        )
    if len(term) > len(answer):
        return term[i + 1 :] == answer[i:]
    return term[i:] == answer[i + 1 :]


def next_interval(
    stage: int, mode: Mode, correct: bool, assisted: bool, alternative: bool
) -> tuple[int, int]:
    if alternative:
        return stage, 1
    if not correct or assisted:
        return 0, 1
    if mode == "choice":
        return max(1, stage), 1
    advanced = min(6, stage + 1)
    return advanced, INTERVALS[advanced - 1]
