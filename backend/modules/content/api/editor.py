from collections.abc import Callable

from django.db import transaction
from django.db.models import F
from django.http import HttpRequest
from django.utils import timezone
from ninja import Router, Status
from shared.contracts import COMMAND, upload_command
from shared.errors import Problem, check_version, missing, require
from shared.events import changed
from shared.receipts import execute, request_key
from shared.types import Actor

from modules.identity.public import recheck_session, teacher_for
from modules.media.public import Upload, attach, copy_attachments, prepare
from modules.planning.public import Lesson, active_lessons, close_material_classes, lesson_for
from modules.practice.public import add_adaptation, branch_spec, current, issue, release_classwork

from ..authoring import add_block, append_revision, bump, set_visible
from ..models import Block, Material
from .schemas import (
    BlockContext,
    BlockResult,
    BlockSnapshot,
    ChangeResult,
    ContentIn,
    LessonContext,
    MaterialIn,
    NewBlock,
    OrderIn,
    Publication,
    RevisionIn,
    ToggleIn,
)

router = Router()


def lock_context(actor: Actor, material_id: int, data: LessonContext) -> tuple[Lesson, Material]:
    return lock_lesson_material(actor, material_id, data.lesson_id)


def lock_lesson_material(actor: Actor, material_id: int, lesson_id: int) -> tuple[Lesson, Material]:
    lesson = lesson_for(actor, lesson_id, lock=True)
    require(lesson.material_id == material_id, 409, "lesson.changed", "Тема изменилась")
    material = Material.objects.select_for_update().get(pk=material_id, student_id=lesson.student_id)
    return lesson, material


def check_context(lesson: Lesson, material: Material, data: LessonContext) -> None:
    check_version(data.lesson_version, lesson.version)
    check_version(data.expected_version, material.version)


def lock_block(material: Material, block_id: int) -> Block:
    block = (
        Block.objects.select_for_update().filter(pk=block_id, material=material, archived=False).first()
    )
    if not block:
        missing()
    block.material = material
    return block


def check_block(lesson: Lesson, block: Block, data: BlockContext) -> None:
    check_version(data.lesson_version, lesson.version)
    check_version(data.expected_version, block.version)
    require(block.visible == data.previous_visible, 409, "block.visibility", "Изменилась видимость")


def notify(material: Material) -> None:
    for lesson in active_lessons(material.student_id, material.pk):
        changed(lesson.pk)


def block_result(block: Block) -> dict[str, object]:
    return {
        "id": block.pk,
        "version": block.version,
        "revision_id": block.current_revision_id,
        "material_version": block.material.version,
    }


def prepare_material(
    request: HttpRequest, actor: Actor, material_id: int, data: NewBlock | RevisionIn
) -> list[Upload]:
    if not request.FILES:
        return []
    lesson = lesson_for(actor, data.lesson_id)
    require(lesson.material_id == material_id, 409, "lesson.changed", "Тема изменилась")
    field = "audio" if data.kind == "listening" else "attachments"
    require(
        data.kind in {"listening", "file"}
        and set(request.FILES) == {field}
        and len(request.FILES.getlist(field)) == 1,
        422,
        "block.file",
        "Нужно одно вложение",
    )
    return prepare(request.FILES.getlist(field), audio_minutes=10 if field == "audio" else 0)


def assign_visible(lesson: Lesson, block: Block) -> None:
    if block.visible and block.material.published:
        require(
            not block.warmup or lesson.status == "planned" or current(block) is not None,
            409,
            "block.warmup",
            "Для новой разминки нужна запланированная встреча",
        )
        release_classwork(lesson.pk, block)


def run_editor(
    request: HttpRequest,
    actor: Actor,
    material_id: int,
    data: NewBlock | RevisionIn,
    target: int,
    perform: Callable[[Lesson, Material, list[Upload]], dict[str, object]],
) -> BlockResult:
    key = request_key(request)
    uploads = prepare_material(request, actor, material_id, data)
    with transaction.atomic():
        lesson, material = lock_context(actor, material_id, data)
        if uploads:
            recheck_session(request, actor)
        result = execute(
            actor,
            "block.create" if isinstance(data, NewBlock) else "block.revise",
            key,
            [target, data.model_dump(exclude_unset=True), [u.fingerprint() for u in uploads]],
            lambda: perform(lesson, material, uploads),
        )
        return BlockResult.model_validate(result)


def create_from_spec(
    material: Material, author_id: int, data: ContentIn, *, visible: bool = False
) -> Block:
    return add_block(
        material,
        author_id,
        kind=data.kind,
        prompt=data.prompt,
        skill=data.skill,
        hint=data.hint,
        url=data.url,
        options=[o.model_dump() for o in data.options],
        answer_key=data.answer_key,
        visible=visible,
        minutes=data.minutes,
        warmup=data.warmup,
    )


@router.post(
    "/materials/{material_id}/blocks",
    response={201: BlockResult},
    openapi_extra=upload_command("NewBlock"),
)
def create_lesson_block(request: HttpRequest, material_id: int, data: NewBlock) -> Status[BlockResult]:
    actor = teacher_for(request)

    def create(lesson: Lesson, material: Material, uploads: list[Upload]) -> dict[str, object]:
        check_context(lesson, material, data)
        require(
            data.kind not in {"file", "listening"} or bool(uploads), 422, "block.file", "Добавьте файл"
        )
        block = create_from_spec(material, actor.user_id, data, visible=data.visible)
        attach(uploads, block_revision_id=block.current_revision_id)
        assign_visible(lesson, block)
        if material.published and block.visible:
            notify(material)
        return block_result(block)

    return Status(201, run_editor(request, actor, material_id, data, material_id, create))


@router.post(
    "/blocks/{block_id}/revisions",
    response={201: BlockResult},
    openapi_extra=upload_command("RevisionIn"),
)
def revise_lesson_block(request: HttpRequest, block_id: int, data: RevisionIn) -> Status[BlockResult]:
    actor = teacher_for(request)

    def revise(lesson: Lesson, material: Material, uploads: list[Upload]) -> dict[str, object]:
        block = lock_block(material, block_id)
        check_block(lesson, block, data)
        old = current(block)
        require(
            (old.version if old else None) == data.assignment_version,
            409,
            "assignment.changed",
            "Работа изменилась",
        )
        before = block.current_revision
        rev = append_revision(
            block,
            actor.user_id,
            kind=data.kind,
            prompt=data.prompt,
            options=[o.model_dump() for o in data.options],
            answer_key=data.answer_key,
            hint=data.hint,
            skill=data.skill,
            url=data.url,
        )
        if data.kind in {"file", "listening"} and not uploads:
            if not before or before.kind != data.kind:
                raise Problem(422, "block.file", "Добавьте файл")
            copy_attachments(before.pk, rev.pk, revision=True)
        attach(uploads, block_revision_id=rev.pk)
        block.minutes, block.warmup = data.minutes, data.warmup
        block.version += 1
        block.save(update_fields=["version", "minutes", "warmup"])
        bump(material)
        if old:
            replacement = issue(
                lesson.pk,
                block,
                old.mode,
                due=old.due,
                previous=old,
                released=material.published and block.visible,
            )
            branch = data.adaptation if "adaptation" in data.model_fields_set else branch_spec(old)
            if branch:
                require(
                    old.mode == "homework", 422, "adaptation.mode", "Закрепление доступно только для ДЗ"
                )
                add_adaptation(replacement, branch)
            copy_attachments(old.pk, replacement.pk)
        else:
            assign_visible(lesson, block)
        if material.published and block.visible:
            notify(material)
        return block_result(block)

    return Status(201, run_editor(request, actor, data.material_id, data, block_id, revise))


@router.patch("/blocks/{block_id}", response=BlockResult)
@transaction.atomic
def toggle_lesson_block(request: HttpRequest, block_id: int, data: ToggleIn) -> BlockResult:
    lesson, material = lock_context(teacher_for(request), data.material_id, data)
    block = lock_block(material, block_id)
    check_block(lesson, block, data)
    work = current(block)
    require(
        data.visible or not work or work.mode != "homework",
        409,
        "block.homework",
        "Нельзя скрыть выданное ДЗ",
    )
    set_visible(block, data.visible)
    assign_visible(lesson, block)
    if material.published:
        notify(material)
    return BlockResult.model_validate(block_result(block))


@router.delete("/blocks/{block_id}", response={204: None})
@transaction.atomic
def delete_lesson_block(
    request: HttpRequest,
    block_id: int,
    expected_version: int,
    lesson_id: int,
    lesson_version: int,
    material_id: int,
) -> Status[None]:
    lesson, material = lock_lesson_material(teacher_for(request), material_id, lesson_id)
    check_version(lesson_version, lesson.version)
    block = lock_block(material, block_id)
    check_version(expected_version, block.version)
    require(current(block) is None, 409, "block.in_use", "Удаление выданной работы недоступно")
    block.archived, block.archived_at = True, timezone.now()
    block.save(update_fields=["archived", "archived_at"])
    bump(material)
    if block.visible and material.published:
        notify(material)
    return Status(204, None)


@router.patch("/materials/{material_id}", response=ChangeResult)
@transaction.atomic
def change_material(request: HttpRequest, material_id: int, data: MaterialIn) -> ChangeResult:
    lesson, material = lock_context(teacher_for(request), material_id, data)
    check_context(lesson, material, data)
    if "title" in data.model_fields_set:
        if not data.title or not data.title.strip():
            raise Problem(422, "material.title", "Укажите тему")
        material.title = data.title.strip()
        if material.published:
            notify(material)
    if "outline" in data.model_fields_set:
        material.outline = data.outline or []
        material.outline_version += 1
    material.version += 1
    material.save()
    return ChangeResult(id=material.pk, version=material.version)


@router.post("/materials/{material_id}/publications", response=ChangeResult, openapi_extra=COMMAND)
@transaction.atomic
def publish_material(request: HttpRequest, material_id: int, data: Publication) -> ChangeResult:
    actor = teacher_for(request)
    lesson, material = lock_context(actor, material_id, data)

    def publish() -> dict[str, object]:
        check_context(lesson, material, data)
        rows = list(
            Block.objects.select_for_update()
            .filter(material=material, archived=False, visible=True)
            .order_by("pk")
        )
        confirmed = [
            BlockSnapshot(id=b.pk, version=b.version, revision_id=b.current_revision_id or 0)
            for b in rows
        ]
        require(
            confirmed == sorted(data.visible_blocks, key=lambda b: b.id),
            409,
            "publication.changed",
            "Состав блоков изменился",
        )
        material.published = data.published
        material.version += 1
        material.save(update_fields=["published", "version"])
        if not data.published:
            close_material_classes(lesson.student_id, material.pk)
        else:
            for block in rows:
                block.material = material
                assign_visible(lesson, block)
        notify(material)
        return {"id": material.pk, "version": material.version}

    return ChangeResult.model_validate(
        execute(
            actor, "material.publish", request_key(request), [material_id, data.model_dump()], publish
        )
    )


@router.put("/materials/{material_id}/order", response=ChangeResult)
@transaction.atomic
def reorder_material(request: HttpRequest, material_id: int, data: OrderIn) -> ChangeResult:
    lesson, material = lock_context(teacher_for(request), material_id, data)
    check_context(lesson, material, data)
    rows = Block.objects.select_for_update().filter(material=material, archived=False)
    blocks = {b.pk: b for b in rows.order_by("pk")}
    require(sorted(blocks) == sorted(data.block_ids), 409, "order.changed", "Состав блоков изменился")
    offset = max((b.position for b in blocks.values()), default=0) + 1
    rows.update(position=F("position") + offset)
    for position, pk in enumerate(data.block_ids, start=1):
        block = blocks[pk]
        block.position = position
        block.save(update_fields=["position"])
    bump(material)
    if material.published:
        notify(material)
    return ChangeResult(id=material.pk, version=material.version)
