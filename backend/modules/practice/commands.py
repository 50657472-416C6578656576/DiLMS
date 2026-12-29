from datetime import date
from typing import Annotated, Literal

from pydantic import Field

from .dto import Answer, Branch, Strict

type Day = Annotated[date, Field(strict=False)]


class Homework(Strict):
    lesson_id: int
    lesson_version: int
    material_id: int
    block_revision_id: int
    expected_version: int
    previous_visible: bool
    confirm_reveal: bool = False
    source_assignment_id: int | None = None
    source_version: int | None = None
    mode: Literal["fresh", "continue"] = "fresh"
    skill: str | None = Field(default=None, max_length=120)
    priority: bool = False
    previous_priority: int | None = None
    due: Day | None = None
    adaptation: Branch | None = None


class UpdateWork(Strict):
    expected_version: int
    priority: bool | None = None
    previous_priority: int | None = None
    due: Day | None = None


class SaveAnswer(Strict):
    expected_version: int
    answer: Answer | None


class SubmitAnswer(Strict):
    expected_version: int
    answer: Answer


class Review(Strict):
    kind: Literal["comment", "accepted", "returned"]
    body: str = Field(default="", max_length=16000)
    expected_feedback_version: int | None = None
    expected_version: int | None = None


class Grade(Strict):
    expected_version: int | None
    score: int | None = Field(ge=0, le=100)
    is_test: bool = False


class Hint(Strict):
    expected_version: int


class Independent(Strict):
    assisted: bool = False
    assignment_id: int
    expected_version: int
    answer: Answer
