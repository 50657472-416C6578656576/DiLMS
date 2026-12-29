from datetime import date, datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field

from modules.media.public import AssetView


class Strict(BaseModel):
    model_config = ConfigDict(strict=True, extra="forbid")


class Option(Strict):
    id: int = Field(gt=0)
    text: str = Field(min_length=1, max_length=2000)
    side: Literal["left", "right"] | None = None


class TextAnswer(Strict):
    type: Literal["text"]
    value: str = Field(max_length=16000)


class ChoiceAnswer(Strict):
    type: Literal["choice"]
    value: int


class SequenceAnswer(Strict):
    type: Literal["multi", "order"]
    value: list[int] = Field(max_length=100)


class Pair(Strict):
    left: int
    right: int


class MatchAnswer(Strict):
    type: Literal["match"]
    value: list[Pair] = Field(max_length=100)


class ListeningAnswer(Strict):
    type: Literal["listening"]
    value: list[Option] = Field(max_length=100)


class VoiceAnswer(Strict):
    type: Literal["voice"]
    value: Literal["audio"]


type Answer = Annotated[
    TextAnswer | ChoiceAnswer | SequenceAnswer | MatchAnswer | ListeningAnswer | VoiceAnswer,
    Field(discriminator="type"),
]


class Question(Strict):
    hint: str = Field(default="", max_length=4000)
    kind: Literal["gap", "choice"]
    prompt: str = Field(min_length=1, max_length=16000)
    options: list[Option] = Field(default_factory=list, max_length=100)
    answer_key: list[str | int] = Field(min_length=1, max_length=100)


class Branch(Strict):
    hint: str = Field(default="", max_length=4000)
    explanation: str = Field(min_length=1, max_length=4000)
    steps: list[Question] = Field(min_length=2, max_length=3)
    warmup: Question | None = None


class FeedbackView(BaseModel):
    id: int
    kind: Literal["comment", "accepted", "returned"]
    body: str
    version: int


class GradeView(BaseModel):
    score: int | None
    is_test: bool
    version: int


class AttemptQuestion(BaseModel):
    kind: str
    prompt: str
    options: list[Option]


class AttemptView(BaseModel):
    id: int
    step: int
    number: int
    question: AttemptQuestion | None
    answer: Answer
    correct: bool | None
    assisted: bool
    submitted_at: datetime
    assets: list[AssetView]
    feedback: list[FeedbackView]
    grade: GradeView | None


class StudentAttempt(AttemptView):
    receipt: str | None


class StepView(BaseModel):
    hint: str | None = None
    step: int
    kind: str
    prompt: str
    options: list[Option]
    draft: Answer | None
    draft_cleared: bool


class BranchView(BaseModel):
    version: int
    completed: int
    released: int
    explanation: str | None
    current: StepView | None


class AssignmentView(BaseModel):
    id: int
    lesson_id: int | None
    material_id: int
    block_id: int
    block_revision_id: int
    kind: str
    skill: str
    prompt: str
    options: list[Option]
    version: int
    mode: Literal["classwork", "homework"]
    status: Literal["draft", "submitted", "correct", "incorrect", "accepted", "returned"]
    due: date | None
    priority: bool
    hint: str | None
    hint_available: bool | None = None
    draft: Answer | None
    draft_cleared: bool
    attempts: list[StudentAttempt | AttemptView]
    assets: list[AssetView]
    adaptation: BranchView | None
    retired: bool
