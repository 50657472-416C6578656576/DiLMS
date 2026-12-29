from datetime import date, datetime
from typing import Annotated, Literal
from zoneinfo import ZoneInfo

from django.db import transaction
from django.db.models import F, Window
from django.db.models.functions import RowNumber
from django.http import HttpRequest
from ninja import Router, Schema, Status
from pydantic import Field
from shared.contracts import COMMAND
from shared.errors import Problem, check_version, require
from shared.pagination import page
from shared.receipts import execute, request_key
from shared.schemas import Input
from shared.types import Actor

from modules.content.public import BlockRevision, Material, add_block
from modules.identity.public import student_for, teacher_for
from modules.planning.public import active_lessons, lesson_for
from modules.practice.public import Adaptation, Assignment, Option, Question

from ..models import Mistake, MistakeWarmup

router = Router()
type DueDate = Annotated[date, Field(strict=False)]


class MistakeFields(Input):
    skill: str = Field(default="", max_length=120)
    category: str = Field(default="other", max_length=32)
    correction: str = Field(default="", max_length=4000)
    note: str = Field(default="", max_length=4000)
    due: DueDate | None = None
    resolved: bool = False


class MistakeEntry(MistakeFields):
    student_id: int
    manual_answer: str = Field(min_length=1, max_length=4000)
    material_id: int | None = None


class MistakePatch(MistakeFields):
    expected_version: int


class WarmupLink(Schema):
    lesson_id: int
    start: datetime
    block_id: int


class MistakeView(MistakeFields):
    created_at: datetime | None = None
    recent_warmups: list[WarmupLink] = Field(default_factory=list)
    warmup: Question | None = None
    branch_version: int | None = None
    id: int
    student_id: int
    manual_answer: str | None
    material_id: int | None
    assignment_id: int | None
    attempt_id: int | None
    version: int


class MistakesPage(Schema):
    items: list[MistakeView]
    next_cursor: str | None


class WarmupTarget(Input):
    expected_version: int
    lesson_id: int
    lesson_version: int
    material_id: int
    material_version: int


class AdaptedWarmup(WarmupTarget):
    from_adaptation: Literal[True]
    branch_version: int


class WarmupEntry(WarmupTarget):
    kind: Literal["choice", "gap", "fix", "multi", "order", "match"]
    prompt: str = Field(min_length=1, max_length=4000)
    options: list[Option] = Field(default_factory=list, max_length=100)
    answer_key: list[str | int] = Field(min_length=1, max_length=100)


class MistakeSaved(Schema):
    id: int
    version: int


def lock_mistake(actor: Actor, pk: int) -> Mistake:
    student_for(actor, Mistake.objects.get(pk=pk).student_id, lock=True)
    return Mistake.objects.select_for_update().get(pk=pk)


def recent_warmups(student_id: int, ids: list[int]) -> dict[int, list[WarmupLink]]:
    meeting = "block__material__lesson"
    rows = (
        MistakeWarmup.objects.filter(
            mistake_id__in=ids,
            block__archived=False,
            block__material__student_id=student_id,
            block__material__lesson__student_id=student_id,
            block__material__lesson__deleted_at=None,
            block__material__lesson__status__in=["planned", "completed"],
        )
        .annotate(
            lesson_id=F(f"{meeting}__pk"),
            start=F(f"{meeting}__start"),
            position=Window(
                expression=RowNumber(),
                partition_by=F("mistake_id"),
                order_by=[F(f"{meeting}__start").desc(), F(f"{meeting}__pk").desc(), F("pk").desc()],
            ),
        )
        .filter(position__lte=5)
        .order_by("mistake_id", "position")
        .values("mistake_id", "lesson_id", "start", "block_id")
    )
    result: dict[int, list[WarmupLink]] = {}
    for row in rows:
        result.setdefault(row["mistake_id"], []).append(WarmupLink.model_validate(row))
    return result


@router.get("/students/{student_id}/mistakes", response=MistakesPage)
@transaction.atomic
def mistake_journal(
    request: HttpRequest, student_id: int, limit: int = 25, cursor: str | None = None
) -> MistakesPage:
    actor = teacher_for(request)
    student_for(actor, student_id, lock=True)
    rows = Mistake.objects.filter(student_id=student_id).order_by("resolved", "due", "pk")
    items, after = page(rows, scope=f"journal:{actor.user_id}:{student_id}", cursor=cursor, limit=limit)
    branches = {
        row.assignment_id: row
        for row in Adaptation.objects.filter(
            assignment_id__in=[m.assignment_id for m in items if m.assignment_id], warmup__isnull=False
        )
    }
    history = recent_warmups(student_id, [item.pk for item in items])
    views = []
    for item in items:
        view = MistakeView.model_validate(item, from_attributes=True)
        view.recent_warmups = history.get(item.pk, [])
        if item.assignment_id and (branch := branches.get(item.assignment_id)):
            view.branch_version = branch.version
            view.warmup = Question.model_validate(branch.warmup)
        views.append(view)
    return MistakesPage(
        items=views,
        next_cursor=after,
    )


@router.post("/mistakes", response={201: MistakeSaved}, openapi_extra=COMMAND)
@transaction.atomic
def oral_mistake(request: HttpRequest, data: MistakeEntry) -> Status[MistakeSaved]:
    actor = teacher_for(request)
    student_for(actor, data.student_id, lock=True)
    if data.material_id is not None:
        require(
            active_lessons(data.student_id, data.material_id).exists(),
            404,
            "not_found",
            "Тема не найдена",
        )

    def create() -> dict[str, object]:
        require(bool(data.manual_answer.strip()), 422, "mistake.answer", "Нужен ответ")
        item = Mistake.objects.create(author_id=actor.user_id, **data.model_dump())
        return {"id": item.pk, "version": item.version}

    return Status(
        201,
        MistakeSaved.model_validate(
            execute(actor, "mistake.oral", request_key(request), data.model_dump(), create)
        ),
    )


@router.patch("/mistakes/{mistake_id}", response=MistakeSaved)
@transaction.atomic
def update_mistake(request: HttpRequest, mistake_id: int, data: MistakePatch) -> MistakeSaved:
    item = lock_mistake(teacher_for(request), mistake_id)
    check_version(data.expected_version, item.version)
    for name, value in data.model_dump(exclude_unset=True, exclude={"expected_version"}).items():
        setattr(item, name, value)
    item.version += 1
    item.save()
    return MistakeSaved(id=item.pk, version=item.version)


def build_question(data: WarmupEntry | AdaptedWarmup, item: Mistake) -> WarmupEntry | Question:
    if isinstance(data, WarmupEntry):
        return data
    if item.assignment_id is None:
        raise Problem(409, "mistake.warmup", "Нет сохранённого примера")
    branch = (
        Adaptation.objects.select_for_update()
        .filter(assignment_id=item.assignment_id, assignment__student_id=item.student_id)
        .first()
    )
    if not branch or not branch.warmup:
        raise Problem(409, "mistake.warmup", "Нет сохранённого примера")
    check_version(data.branch_version, branch.version)
    return Question.model_validate(branch.warmup)


def check_repeat(item: Mistake, prompt: str, target: Material) -> None:
    key = " ".join(prompt.casefold().split())
    used = BlockRevision.objects.filter(block__material=target, block__archived=False).values_list(
        "prompt", flat=True
    )
    prior = BlockRevision.objects.filter(block_id__in=item.warmups.values("block_id")).values_list(
        "prompt", flat=True
    )
    branch = (
        Adaptation.objects.filter(assignment_id=item.assignment_id).first()
        if item.assignment_id is not None
        else None
    )
    prompts = [*used, *prior]
    if branch:
        prompts.extend(step["prompt"] for step in branch.steps)
    require(
        all(" ".join(text.casefold().split()) != key for text in prompts),
        409,
        "mistake.duplicate",
        "Этот вопрос уже использован",
    )
    previous = (
        item.warmups.filter(
            block__archived=False,
            block__material__lesson__student_id=item.student_id,
            block__material__lesson__deleted_at=None,
            block__material__lesson__status="planned",
        )
        .select_related("block__current_revision")
        .distinct()
    )
    for row in previous:
        question = row.block.current_revision
        if not question or question.prompt.strip().casefold() == prompt.strip().casefold():
            raise Problem(409, "mistake.duplicate", "Этот вопрос уже использован")
        completed = Assignment.objects.filter(
            block=row.block, retired_at=None, status__in=["correct", "accepted"]
        )
        require(completed.exists(), 409, "mistake.pending", "Завершите текущую проверку")
    if item.assignment:
        require(
            item.assignment.block_revision.prompt.strip().casefold() != prompt.strip().casefold(),
            409,
            "mistake.duplicate",
            "Выберите новый вопрос",
        )


@router.post("/mistakes/{mistake_id}/warmups", response={201: MistakeSaved}, openapi_extra=COMMAND)
@transaction.atomic
def repeat_mistake(
    request: HttpRequest, mistake_id: int, data: WarmupEntry | AdaptedWarmup
) -> Status[MistakeSaved]:
    actor = teacher_for(request)
    source = Mistake.objects.get(pk=mistake_id)
    student = student_for(actor, source.student_id, lock=True)
    lesson = lesson_for(actor, data.lesson_id, lock=True)
    require(
        lesson.student_id == source.student_id and lesson.material_id == data.material_id,
        409,
        "mistake.context",
        "Проверьте ученика и встречу",
    )
    material = Material.objects.select_for_update().get(pk=data.material_id)
    item = Mistake.objects.select_for_update().get(pk=mistake_id)

    def create() -> dict[str, object]:
        check_version(data.expected_version, item.version)
        check_version(data.lesson_version, lesson.version)
        check_version(data.material_version, material.version)
        day = lesson.start.astimezone(ZoneInfo(student.timezone)).date()
        require(
            not item.resolved and lesson.status == "planned" and (not item.due or item.due <= day),
            409,
            "mistake.due",
            "Проверьте срок повторения",
        )
        if item.material_id:
            require(
                active_lessons(student.pk, item.material_id).filter(start__lt=lesson.start).exists(),
                409,
                "mistake.source",
                "Нет подходящей исходной встречи",
            )
        example = build_question(data, item)
        check_repeat(item, example.prompt, material)
        block = add_block(
            material,
            actor.user_id,
            kind=example.kind,
            prompt=example.prompt,
            hint=example.hint if isinstance(example, Question) else "",
            skill=item.skill,
            options=[o.model_dump() for o in example.options],
            answer_key=example.answer_key,
            warmup=True,
        )
        MistakeWarmup.objects.create(mistake=item, block=block)
        item.version += 1
        item.save(update_fields=["version"])
        return {"id": block.pk, "version": item.version}

    result = execute(
        actor, "mistake.repeat", request_key(request), [mistake_id, data.model_dump()], create
    )
    return Status(201, MistakeSaved.model_validate(result))
