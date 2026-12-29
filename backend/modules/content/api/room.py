from django.conf import settings
from django.db import transaction
from django.http import HttpRequest
from django.utils import timezone
from ninja import Router
from shared.errors import Problem, require
from shared.events import changed
from shared.types import Actor

from modules.identity.public import StudentNote, actor_for, teacher_for, update_note
from modules.media.public import AssetView, assets_for
from modules.planning.public import Lesson, active_lessons, lesson_for
from modules.practice.public import AssignmentView, Branch, assignment_views, available, branch_spec

from ..models import Block, Material, MaterialNote
from .schemas import (
    ClassroomState,
    LiveLesson,
    NoteIn,
    NoteResult,
    NoteValue,
    PreviewRoom,
    ProfileProgress,
    RoomBlock,
    RoomLesson,
    StudentRoom,
    TeacherBlock,
    TeacherRoom,
    TeacherRoomLesson,
)

router = Router()


def profile_value(student_id: int, field: str) -> NoteValue:
    row = StudentNote.objects.filter(student_id=student_id, field=field).first()
    return NoteValue(value=row.body if row else "", version=row.version if row else None)


def update_profile(actor: Actor, lesson: Lesson, data: NoteIn) -> NoteValue:
    require(
        "expected_profile_version" in data.model_fields_set, 422, "profile.version", "Нужна версия поля"
    )
    later = Lesson.objects.filter(
        student_id=lesson.student_id,
        deleted_at=None,
        start__gt=lesson.start,
        material__notes__field=data.field,
    ).exclude(material_id=lesson.material_id)
    if later.exists():
        return profile_value(lesson.student_id, data.field)
    row = update_note(actor, lesson.student, data.field, data.value, data.expected_profile_version)
    return NoteValue(value=row.body, version=row.version)


@router.patch("/lessons/{lesson_id}/notes", response=NoteResult)
@transaction.atomic
def change_lesson_note(request: HttpRequest, lesson_id: int, data: NoteIn) -> NoteResult:
    actor = teacher_for(request)
    lesson = lesson_for(actor, lesson_id, lock=True)
    require(lesson.material_id == data.material_id, 409, "lesson.changed", "Тема изменилась")
    material = Material.objects.select_for_update().get(pk=data.material_id)
    note = MaterialNote.objects.select_for_update().filter(material=material, field=data.field).first()
    require(
        (note.body if note else "") == (data.previous or ""), 409, "note.changed", "Заметка изменилась"
    )
    profile = update_profile(actor, lesson, data) if data.field in {"continuation", "revision"} else None
    if note is None:
        note = MaterialNote(material=material, field=data.field)
    else:
        note.version += 1
    note.body = data.value
    note.author_id = actor.user_id
    note.updated_at = timezone.now()
    note.save()
    if data.field == "summary" and material.published:
        for meeting in active_lessons(lesson.student_id, material.pk):
            changed(meeting.pk)
    return NoteResult(
        value=note.body,
        version=note.version,
        profile_value=profile.value if profile else None,
        profile_version=profile.version if profile else None,
    )


def public_block(
    block: Block, work: AssignmentView | None, assets: dict[int, list[AssetView]]
) -> RoomBlock:
    rev = block.current_revision
    if not rev or rev.block_id != block.pk:
        raise Problem(409, "block.changed", "Редакция больше недоступна")
    return RoomBlock.model_validate(
        {
            "id": block.pk,
            "revision_id": rev.pk,
            "kind": rev.kind,
            "prompt": rev.prompt,
            "url": rev.url,
            "options": rev.options,
            "assets": assets.get(rev.pk, []),
            "assignment": work,
        }
    )


def teacher_block(
    block: Block, work: AssignmentView | None, assets: dict[int, list[AssetView]], branch: Branch | None
) -> TeacherBlock:
    public = public_block(block, work, assets)
    rev = block.current_revision
    if rev is None:
        raise Problem(409, "block.changed", "Редакция больше недоступна")
    return TeacherBlock(
        **public.model_dump(),
        version=block.version,
        minutes=block.minutes,
        warmup=block.warmup,
        visible=block.visible,
        answer_key=rev.answer_key,
        adaptation=branch,
        hint=rev.hint,
        skill=rev.skill,
    )


@transaction.atomic
def room_data(actor: Actor, lesson_id: int, *, preview: bool) -> StudentRoom | TeacherRoom | PreviewRoom:
    lesson = lesson_for(actor, lesson_id, lock=True)
    material = lesson.material
    private = actor.role == "teacher" and not preview
    blocks = Block.objects.filter(material=material, archived=False).select_related("current_revision")
    if not private:
        blocks = blocks.filter(visible=True)
    blocks = blocks.order_by("position")
    current = available(actor).filter(material=material).select_related("block_revision", "adaptation")
    if preview:
        current = current.filter(block__visible=True)
    works = {view.block_id: view for view in assignment_views(actor, list(current))}
    assets = assets_for(
        "block_revision", [b.current_revision_id for b in blocks if b.current_revision_id]
    )
    base = RoomLesson(
        id=lesson.pk,
        student_id=lesson.student_id,
        material_id=material.pk,
        version=lesson.version,
        title=material.title,
        start=lesson.start,
        duration=lesson.duration,
        status=lesson.status,
        published=material.published,
    )
    notes = MaterialNote.objects.filter(material=material)
    if not private:
        notes = notes.filter(field="summary")
    texts = dict(notes.values_list("field", "body"))
    summary = texts.get("summary", "")
    if preview:
        return PreviewRoom(
            role="preview",
            student_timezone=lesson.student.timezone,
            lesson=base,
            summary=summary,
            blocks=[public_block(b, works.get(b.pk), assets) for b in blocks],
        )
    live = LiveLesson(**base.model_dump(), call_url=lesson.call_url or lesson.student.call_url)
    state = ClassroomState(
        open=bool(
            material.published
            and lesson.status == "planned"
            and lesson.class_until
            and lesson.class_until > timezone.now()
        ),
        epoch=lesson.epoch,
        until=lesson.class_until,
        relay=settings.RTC_RELAY_ONLY,
    )
    if not private:
        return StudentRoom(
            role="student",
            lesson=live,
            summary=summary,
            classroom=state,
            blocks=[public_block(b, works.get(b.pk), assets) for b in blocks],
        )
    settings_by_block = {w.block_id: branch_spec(w) for w in current}
    return TeacherRoom(
        student_name=lesson.student.name,
        role="teacher",
        lesson=TeacherRoomLesson(**live.model_dump(), material_version=material.version),
        summary=summary,
        blocks=[teacher_block(b, works.get(b.pk), assets, settings_by_block.get(b.pk)) for b in blocks],
        classroom=state,
        outline=material.outline,
        private_note=texts.get("private_note", ""),
        continuation=texts.get("continuation", ""),
        revision=texts.get("revision", ""),
        profile_progress=ProfileProgress(
            continuation=profile_value(lesson.student_id, "continuation"),
            revision=profile_value(lesson.student_id, "revision"),
        ),
    )


@router.get("/lessons/{lesson_id}/room", response=TeacherRoom | StudentRoom)
def lesson_room(request: HttpRequest, lesson_id: int) -> TeacherRoom | StudentRoom | PreviewRoom:
    return room_data(actor_for(request), lesson_id, preview=False)


@router.get("/lessons/{lesson_id}/preview", response=PreviewRoom)
def lesson_preview(request: HttpRequest, lesson_id: int) -> TeacherRoom | StudentRoom | PreviewRoom:
    return room_data(teacher_for(request), lesson_id, preview=True)
