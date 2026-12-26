from datetime import date
from typing import Annotated, Literal

from django.db.models import F, Q, QuerySet
from pydantic import BaseModel, ConfigDict, Field
from shared.errors import Problem, check_version, require
from shared.events import changed
from shared.receipts import fingerprint
from shared.types import Actor

from modules.content.public import Material, add_block
from modules.planning.public import Lesson, active_lessons, lesson_for
from modules.practice.public import issue_homework

from .models import TeachingDraft

type Day = Annotated[date, Field(strict=False)]
type Variant = Annotated[str, Field(min_length=1, max_length=1000)]


class InputData(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)


class DraftBlock(InputData):
    kind: Literal["choice", "gap", "open", "text"]
    prompt: str = Field(max_length=16000, min_length=1)
    hint: str = Field(default="", max_length=3000)
    choices: list[Variant] = Field(default_factory=list, max_length=20)
    accepted: list[Variant] = Field(default_factory=list, max_length=50)


class DraftCreate(InputData):
    title: str = Field(min_length=1, max_length=240)
    blocks: list[DraftBlock] = Field(min_length=1, max_length=30)
    mode: Literal["lesson", "homework"] = "lesson"
    lesson_id: int | None = None
    due: Day | None = None


class DraftExternal(DraftCreate):
    request_id: str = Field(min_length=8, max_length=100)


class ApplyDraft(InputData):
    expected_version: int
    lesson_id: int
    lesson_version: int
    material_id: int
    material_version: int
    mode: Literal["lesson", "homework"]
    due: Day | None = None
    indices: list[int] = Field(min_length=1, max_length=30)


def valid_block(block: DraftBlock, homework: bool) -> bool:
    values = [block.prompt, block.hint, *block.choices, *block.accepted]
    if not block.prompt.strip() or any("<" in s or ">" in s for s in values):
        return False
    if len(set(block.choices)) != len(block.choices) or len(set(block.accepted)) != len(block.accepted):
        return False
    if block.kind == "choice":
        return (
            len(block.choices) >= 2 and len(block.accepted) == 1 and block.accepted[0] in block.choices
        )
    if block.choices:
        return False
    if block.kind == "gap":
        return block.prompt.count("___") == 1 and "____" not in block.prompt and bool(block.accepted)
    return not block.accepted and (not homework or block.kind != "text")


def drafts_for(actor: Actor, *, linked: bool = True) -> QuerySet[TeachingDraft]:
    rows = TeachingDraft.objects.exclude(state="discarded")
    if actor.role == "support":
        return rows.filter(author_id=actor.user_id, author_role="support", lesson=None, material=None)
    require(actor.role == "teacher")
    rows = rows.filter(Q(author_id=actor.user_id) | Q(author_role="support"))
    if not linked:
        return rows.filter(lesson=None, material=None)
    return rows.filter(
        Q(lesson=None)
        | Q(
            lesson__deleted_at=None,
            lesson__student__archived=False,
            lesson__material_id=F("material_id"),
            lesson__student_id=F("material__student_id"),
        )
    )


def draft_lesson(actor: Actor, data: DraftCreate) -> Lesson | None:
    if data.lesson_id is None:
        return None
    require(actor.role == "teacher")
    lesson = lesson_for(actor, data.lesson_id, lock=True)
    require(lesson.status != "cancelled", 409, "draft.lesson", "Встреча отменена")
    return lesson


def create_draft(actor: Actor, data: DraftCreate, lesson: Lesson | None) -> TeachingDraft:
    require(
        len(data.model_dump_json().encode()) <= 262144
        and bool(data.title.strip())
        and (not data.due or data.mode == "homework")
        and all(valid_block(b, data.mode == "homework") for b in data.blocks),
        422,
        "draft.invalid",
        "Проверьте содержание предложения",
    )
    external = isinstance(data, DraftExternal)
    request_id = data.request_id if isinstance(data, DraftExternal) else None
    checksum = fingerprint(data.model_dump()) if external else None
    if request_id:
        previous = TeachingDraft.objects.filter(author_id=actor.user_id, request_id=request_id).first()
        if previous:
            require(
                previous.fingerprint == checksum and drafts_for(actor).filter(pk=previous.pk).exists(),
                409,
                "draft.reused",
                "Этот идентификатор уже использован",
            )
            return previous
    return TeachingDraft.objects.create(
        author_id=actor.user_id,
        author_role=actor.role,
        request_id=request_id,
        fingerprint=checksum,
        title=data.title,
        mode=data.mode,
        due=data.due,
        lesson=lesson,
        material_id=lesson.material_id if lesson else None,
        blocks=[b.model_dump() for b in data.blocks],
    )


def apply(
    actor: Actor, draft: TeachingDraft, data: ApplyDraft, lesson: Lesson, material: Material
) -> dict[str, object]:
    require(actor.role == "teacher")
    check_version(data.expected_version, draft.version)
    check_version(data.lesson_version, lesson.version)
    check_version(data.material_version, material.version)
    require(
        draft.state == "pending"
        and lesson.status in {"planned", "completed"}
        and (
            draft.lesson_id is None or (draft.lesson_id, draft.material_id) == (lesson.pk, material.pk)
        ),
        409,
        "draft.changed",
        "Проверьте состояние предложения и выбранную встречу",
    )
    homework = data.mode == "homework"
    require(
        material.published if homework else data.due is None,
        409,
        "draft.mode",
        "Проверьте публикацию и срок",
    )
    require(
        len(data.indices) == len(set(data.indices))
        and all(0 <= idx < len(draft.blocks) for idx in data.indices),
        422,
        "draft.selection",
        "Проверьте выбранные блоки",
    )
    for idx in data.indices:
        block = DraftBlock.model_validate(draft.blocks[idx])
        if not valid_block(block, homework):
            raise Problem(422, "draft.block", "Проверьте задание")
        keys: list[str | int] = (
            [block.choices.index(block.accepted[0]) + 1]
            if block.kind == "choice"
            else list(block.accepted)
        )
        created = add_block(
            material,
            actor.user_id,
            kind=block.kind,
            prompt=block.prompt,
            hint=block.hint,
            options=[{"id": i + 1, "text": v} for i, v in enumerate(block.choices)],
            answer_key=keys,
        )
        if homework:
            issue_homework(lesson.pk, created, data.due)
    draft.state = "applied"
    draft.version += 1
    draft.save(update_fields=["state", "version"])
    if homework:
        for meeting in active_lessons(lesson.student_id, material.pk):
            changed(meeting.pk)
    return {"id": draft.pk, "version": draft.version, "created": len(data.indices)}
