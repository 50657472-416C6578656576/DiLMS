from datetime import date
from typing import Annotated, Literal, Self

from ninja import Schema
from pydantic import AfterValidator, BeforeValidator, Field, model_validator
from shared.schemas import Input

from ..domain import Direction, Mode, Source, clean


def trimmed(text: str) -> str:
    text = clean(text)
    if not text or "\x00" in text:
        raise ValueError("Пустое или недопустимое значение")
    return text


def date_value(value: object) -> date:
    if not isinstance(value, str) or len(value) != 10:
        raise ValueError("Нужна календарная дата")
    return date.fromisoformat(value)


type Id = Annotated[int, Field(ge=1, le=9007199254740991)]
type Version = Annotated[int, Field(ge=0)]
type Term = Annotated[str, Field(max_length=160), AfterValidator(trimmed)]
type Translation = Annotated[str, Field(max_length=500), AfterValidator(trimmed)]
type WordTranslation = Annotated[
    str, Field(max_length=500), AfterValidator(lambda text: trimmed(text) if clean(text) else "")
]
type Aliases = Annotated[list[Term], Field(max_length=10)]
type Examples = Annotated[
    list[Annotated[str, Field(max_length=1000), AfterValidator(trimmed)]], Field(max_length=20)
]
type WordTopic = Annotated[str, Field(max_length=80)]
type Definition = Annotated[str, Field(max_length=1000)]


class Attached(Input):
    lesson_id: Id | None = None
    lesson_version: Version | None = None


class NewWord(Attached):
    term: Term
    translation: WordTranslation = ""
    aliases: Aliases = []
    examples: Examples = []
    topic: WordTopic = ""
    definition: Definition = ""


class WordPatch(Input):
    expected_version: Version
    term: Term | None = None
    translation: WordTranslation | None = None
    aliases: Aliases | None = None
    examples: Examples | None = None
    definition: Definition | None = None
    topic: WordTopic | None = None
    archived: bool | None = None

    @model_validator(mode="after")
    def fields(self) -> Self:
        fields = self.model_fields_set - {"expected_version"}
        if (
            not fields
            or any(getattr(self, name) is None for name in fields)
            or ("archived" in fields and len(fields) > 1)
        ):
            raise ValueError("Проверьте поля для редактирования")
        return self


class WordProgress(Schema):
    due_on: date | None
    choices: int
    recognized: int
    written: int
    produced: int
    assisted: int
    recent: list[Literal["correct", "assisted", "wrong"]]


class EntryInfo(Schema):
    review: WordProgress | None = None
    id: int
    student_id: int
    version: int
    term: str
    translation: str
    aliases: list[str]
    topic: str
    examples: list[str]
    definition: str
    archived: bool
    own: bool
    meaning_version: int
    examples_version: int
    lesson_id: int | None


class AskPhrase(Attached):
    student_id: Id
    phrase: Translation


class ResolvePhrase(Input):
    expected_version: Version
    action: Literal["answer", "withdraw"]
    term: Term | None = None
    lesson_version: Version | None = None


class QuestionInfo(Schema):
    id: int
    phrase: str
    version: int
    lesson_id: int | None


class PhraseResult(Schema):
    id: int
    version: int
    entry_id: int | None


class VocabularyPage(Schema):
    items: list[EntryInfo]
    next_cursor: str | None
    questions: list[QuestionInfo]
    questions_cursor: str | None


class ExampleInfo(Schema):
    id: int
    set_version: int
    position: int
    body: str
    own: bool


class ExamplesPage(Schema):
    items: list[ExampleInfo]
    next_cursor: str | None


class Lookup(Input):
    term: Term
    external: bool = False


class Suggestion(Schema):
    term: str
    translation: str = ""
    definition: str = ""
    example: str = ""
    phonetic: str = ""
    collocations: list[str] = Field(default_factory=list)
    synonyms: list[str] = Field(default_factory=list)
    antonyms: list[str] = Field(default_factory=list)
    source: str


class Suggestions(Schema):
    items: list[Suggestion]


class ReviewCard(Schema):
    entry_id: int
    fresh: bool
    version: int
    meaning_version: int
    term: str
    translation: str
    definition: str
    examples: list[str]
    stage: int
    due_on: date | None


class ReviewPage(Schema):
    items: list[ReviewCard]
    next_cursor: str | None


class ReviewInput(Input):
    entry_id: Id
    expected_version: Version
    meaning_version: Version
    mode: Mode
    direction: Direction
    answer: Annotated[str, Field(max_length=500)]
    assisted: bool = False
    example_index: Annotated[int, Field(ge=0, le=19)] | None = None


class WordReviewResult(Schema):
    id: int
    correct: bool
    alternative: bool
    typo: bool
    stage: int
    due_on: date


class SelectedWord(Input):
    id: Id
    version: Version


class BatchRequest(Input):
    student_id: Id
    lesson_id: Id
    lesson_version: Version
    material_id: Id
    expected_version: Version
    source: Source
    target: Literal["homework", "warmup"]
    due: Annotated[date, BeforeValidator(date_value)] | None = None
    words: Annotated[list[SelectedWord], Field(min_length=1, max_length=20)]

    @model_validator(mode="after")
    def unique(self) -> Self:
        if (
            len({word.id for word in self.words}) != len(self.words)
            or self.target == "warmup"
            and self.due is not None
        ):
            raise ValueError("Повтор слова или лишний срок")
        return self


class Prompt(Input):
    prompt: str
    accepted: list[str]


class BatchPreview(Schema):
    preview: list[Prompt]


class BatchCommand(BatchRequest):
    confirmed: Annotated[list[Prompt], Field(min_length=1, max_length=20)]


class BatchResult(Schema):
    id: int
    created: int
    lesson_id: int | None
    material_id: int
