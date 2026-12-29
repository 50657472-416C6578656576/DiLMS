from datetime import date
from typing import Literal

from ninja import Schema
from pydantic import Field

from ..dto import AssignmentView, AttemptView, StudentAttempt


class Saved(Schema):
    assignment_id: int
    version: int
    status: str


class CheckResult(Schema):
    correct: bool | None
    assisted: bool


class Submitted(Saved):
    id: int
    result: CheckResult


class ReviewResult(Schema):
    id: int
    version: int


class WorkResult(ReviewResult):
    status: str


class AssignmentPage(Schema):
    items: list[AssignmentView]
    next_cursor: str | None


class ReviewQueueItem(Schema):
    id: int
    student_id: int
    student_name: str
    lesson_id: int
    lesson_title: str
    block_id: int
    prompt: str
    priority: bool
    skill: str
    assisted: bool
    reinforcing: bool
    warmup: bool
    mode: Literal["homework", "classwork"]
    status: Literal["draft", "returned", "submitted", "correct", "accepted", "incorrect", "planned"]
    due: date | None


class ReviewQueuePage(Schema):
    items: list[ReviewQueueItem]
    next_cursor: str | None
    total: int = Field(ge=0)


class AttemptsPage(Schema):
    items: list[StudentAttempt | AttemptView]
    next_cursor: str | None


class IndependentHint(Schema):
    text: str


class IndependentResult(Schema):
    id: int
    correct: bool
    assisted: bool


class IndependentSkill(Schema):
    skill: str
    count: int


class IndependentHistory(Schema):
    total: int
    correct: int
    assisted: int


class IndependentPage(AssignmentPage):
    skills: list[IndependentSkill]
    history: IndependentHistory
