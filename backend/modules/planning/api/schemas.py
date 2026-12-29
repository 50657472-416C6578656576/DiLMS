from datetime import datetime
from typing import Annotated, Literal, Self

from django.core.exceptions import ValidationError
from django.core.validators import URLValidator
from ninja import Schema
from pydantic import AfterValidator, BeforeValidator, Field, model_validator
from shared.schemas import Input

from ..domain import parse_instant, valid_zone


def safe_call(value: str) -> str:
    if value:
        try:
            URLValidator(schemes=["https"])(value)
        except ValidationError as error:
            raise ValueError("Нужна ссылка HTTPS") from error
    return value


type Instant = Annotated[datetime, BeforeValidator(parse_instant)]
type Identifier = Annotated[int, Field(ge=1, le=9007199254740991)]
type Version = Annotated[int, Field(ge=0)]
type Title = Annotated[str, Field(max_length=250)]
type Duration = Annotated[int, Field(ge=1, le=120)]
type Zone = Annotated[str, Field(max_length=64), AfterValidator(valid_zone)]
type Call = Annotated[str, Field(max_length=2048), AfterValidator(safe_call)]
type State = Literal["planned", "completed", "missed", "cancelled"]


class ExpectedLesson(Input):
    expected_version: Version


class TimeSlot(Input):
    start: Instant
    duration: Duration


class NewSlot(TimeSlot):
    title: Title = ""
    material_id: Identifier | None = None


class NewLesson(NewSlot):
    expected_published: bool | None = None
    student_id: Identifier
    call_url: Call = ""


class LessonPatch(ExpectedLesson):
    start: Instant | None = None
    duration: Duration | None = None
    status: State | None = None
    call_url: Call | None = None

    @model_validator(mode="after")
    def check_fields(self) -> Self:
        fields = self.model_fields_set - {"expected_version"}
        if not fields or any(getattr(self, name) is None for name in fields):
            raise ValueError("Не указаны значения полей")
        return self


class LessonInfo(Schema):
    id: int
    student_id: int
    material_id: int
    title: str
    start: datetime
    duration: int
    status: State
    version: int


class TeacherLesson(LessonInfo):
    published: bool
    call_url: str
    series_id: int | None
    series_version: int | None
    individual_time: bool
    deleted_at: datetime | None


class LessonPage(Schema):
    items: list[TeacherLesson | LessonInfo]
    next_cursor: str | None


class HistoryItem(Schema):
    version: int
    changed_at: datetime | None
    reason: str
    start: datetime | None
    duration: int | None
    status: str | None
    material_id: int | None
    deleted_at: datetime | None


class LessonHistory(Schema):
    items: list[HistoryItem]
    next_cursor: str | None


class SeriesInput(Input):
    student_id: Identifier
    timezone: Zone
    dates: Annotated[list[NewSlot], Field(min_length=2, max_length=52)]


class SeriesCreate(SeriesInput):
    confirmed: str


class PreviewDate(Schema):
    start: datetime
    duration: int
    title: str


class SeriesPreview(Schema):
    confirmed: str
    items: list[PreviewDate]


class SeriesResult(Schema):
    series_id: int
    items: list[TeacherLesson]


class NewTime(ExpectedLesson):
    lesson_id: Identifier
    start: Instant
    duration: Duration | None = None


class SeriesMove(ExpectedLesson):
    timezone: Zone
    include_individual: bool
    dates: Annotated[list[NewTime], Field(min_length=1, max_length=52)]


class Swap(Input):
    first_id: Identifier
    first_version: Version
    second_id: Identifier
    second_version: Version


class SwapResult(Schema):
    first: TeacherLesson
    second: TeacherLesson


class Topic(Input):
    material_id: Identifier | None = None
    title: Title = ""


class UpdatePlan(Input):
    expected_version: Version | None
    goal: Annotated[str, Field(max_length=4000)]
    items: Annotated[list[Topic], Field(max_length=100)] | None = None


class PlanItemInfo(Schema):
    published: bool = False
    material_id: int
    title: str
    position: int


class PlanGoal(Schema):
    id: int
    month: str
    goal: str
    version: int


class PlanInfo(PlanGoal):
    items: list[PlanItemInfo]


class PlanPage(Schema):
    items: list[PlanInfo | PlanGoal]
    next_cursor: str | None


class CopyOutline(Schema):
    material_id: int
    version: int
    outline: list[str]


class CopyDate(TimeSlot):
    lesson_id: Identifier
    block_ids: Annotated[list[Identifier], Field(max_length=100)] = []
    include_outline: bool = False
    title: Annotated[str, Field(min_length=1, max_length=250)] | None = None
    outline: list[Annotated[str, Field(max_length=10000)]] | None = Field(default=None, max_length=100)
    material_id: Identifier | None = None
    outline_version: Version | None = None

    @model_validator(mode="after")
    def check_override(self) -> Self:
        if self.title is not None and not self.title.strip():
            raise ValueError("Укажите тему урока")
        fields = (self.outline, self.material_id, self.outline_version)
        if any(value is not None for value in fields) and (
            not self.include_outline or any(value is None for value in fields)
        ):
            raise ValueError("Уточните исходный план урока перед копированием")
        return self


class CopyGoal(Input):
    source_version: Version
    text: Annotated[str, Field(min_length=1, max_length=4000)]


class CopyPreview(SeriesPreview):
    goal: str | None


class CopyRequest(Input):
    source_student_id: Identifier
    student_id: Identifier
    timezone: Zone
    dates: Annotated[list[CopyDate], Field(min_length=1, max_length=52)]
    copy_goal: CopyGoal | None = None


class CopyCommand(CopyRequest):
    confirmed: str


class Copied(Schema):
    items: list[TeacherLesson]
