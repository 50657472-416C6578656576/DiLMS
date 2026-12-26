from datetime import date, datetime
from typing import Literal

from django.contrib.auth.models import User
from django.db import transaction
from django.db.models import F, QuerySet
from django.http import HttpRequest
from ninja import Router, Schema
from pydantic import Field, ValidationError
from shared.errors import Problem, require
from shared.schemas import Input
from shared.types import Actor

from modules.content.public import Block, MaterialNote
from modules.identity.public import StudentNote
from modules.planning.public import Lesson, visible_lessons
from modules.practice.public import Assignment, Attempt, available

from ..access import Grants, bearer, origin
from ..drafts import Day, DraftBlock, DraftExternal, InputData, create_draft, draft_lesson, drafts_for
from ..models import TeachingDraft

router = Router()


class ToolCall(Input):
    name: Literal[
        "get_workspace",
        "get_draft",
        "list_drafts",
        "create_draft",
        "get_lesson",
        "list_lessons",
        "list_homework",
        "get_submitted_answers",
        "get_lesson_notes",
        "get_profile_notes",
    ]
    arguments: dict[str, object]


class Paging(InputData):
    limit: int = Field(default=10, ge=1, le=25)
    offset: int = Field(default=0, ge=0, le=100000)


class DraftId(InputData):
    id: int = Field(gt=0)


class ByLesson(InputData):
    lesson_id: int = Field(gt=0)


class LessonQuery(ByLesson, Paging):
    pass


class HomeQuery(Paging):
    lesson_id: int | None = None
    status: Literal["draft", "submitted", "incorrect", "correct", "accepted", "returned"] | None = None


class ScheduleQuery(Paging):
    from_date: Day | None = None
    to_date: Day | None = None


class Workspace(Schema):
    role: Literal["admin", "teacher"]
    permissions: list[str]
    read_lessons: bool
    read_answers: bool
    read_notes: bool
    read_profile_notes: bool
    inbox: str
    max_blocks: int


class Pack(Schema):
    id: int
    title: str
    mode: str
    count: int
    due: date | None
    review_url: str
    lesson_id: int | None = None
    material_id: int | None = None
    blocks: list[DraftBlock] | None = None


class Packs(Schema):
    drafts: list[Pack]
    inbox: str


class LessonSummary(Schema):
    lesson_id: int
    title: str
    start: datetime
    duration: int
    level: str
    status: str
    published: bool


class Meetings(Schema):
    lessons: list[LessonSummary]
    next_offset: int | None


class Exercise(Schema):
    kind: str
    prompt: str
    choices: list[str]
    visible: bool
    homework: bool
    due: date | None
    status: str | None


class LessonContent(LessonSummary):
    blocks: list[Exercise]
    next_offset: int | None


class Assigned(Exercise):
    lesson_id: int


class HomeList(Schema):
    homework: list[Assigned]
    next_offset: int | None


class SubmittedItem(Schema):
    prompt: str
    answer: dict[str, object]
    submitted: datetime
    homework: bool
    correct: bool | None
    assisted: bool


class Submissions(Schema):
    lesson_id: int
    submissions: list[SubmittedItem]
    next_offset: int | None


class TeacherNotes(Schema):
    lesson_id: int
    private_note: str


class ProfileNotes(Schema):
    lesson_id: int
    profile_notes: str


def pack(row: TeachingDraft, linked: bool, full: bool = False) -> Pack:
    return Pack(
        id=row.pk,
        title=row.title,
        mode=row.mode,
        due=row.due,
        count=len(row.blocks),
        lesson_id=row.lesson_id if linked else None,
        material_id=row.material_id if linked else None,
        blocks=row.blocks if full else None,
        review_url=f"{origin()}/#drafts/{row.pk}",
    )


def proposals(actor: Actor, grants: Grants, call: ToolCall) -> Workspace | Pack | Packs:
    linked = grants.read_lessons
    inbox = origin() + "/#drafts"
    if call.name in {"list_drafts", "get_workspace"}:
        require(not call.arguments, 422, "mcp.parameters", "Лишние параметры")
    if call.name == "get_workspace":
        return Workspace(
            role="teacher" if actor.role == "teacher" else "admin",
            permissions=grants.scopes(),
            inbox=inbox,
            max_blocks=30,
            **grants.model_dump(),
        )
    rows = drafts_for(actor, linked=linked)
    if call.name == "list_drafts":
        return Packs(
            drafts=[pack(row, linked) for row in rows.filter(state="pending").order_by("-pk")[:100]],
            inbox=inbox,
        )
    if call.name == "get_draft":
        return pack(rows.get(pk=DraftId.model_validate(call.arguments).id), linked, True)
    data = DraftExternal.model_validate(call.arguments)
    require(linked or data.lesson_id is None)
    User.objects.select_for_update().get(pk=actor.user_id, is_active=True)
    lesson = draft_lesson(actor, data)
    return pack(create_draft(actor, data, lesson), linked)


def summary(lesson: Lesson) -> LessonSummary:
    return LessonSummary(
        lesson_id=lesson.pk,
        title=lesson.material.title,
        level=lesson.student.level,
        start=lesson.start,
        duration=lesson.duration,
        status=lesson.status,
        published=lesson.material.published,
    )


def exercise(block: Block, work: Assignment | None) -> Exercise:
    rev = block.current_revision
    if not rev or rev.block_id != block.pk:
        raise Problem(409, "block.changed", "Вопрос изменился")
    return Exercise(
        kind=rev.kind,
        prompt=rev.prompt[:2000],
        choices=[o["text"][:300] for o in rev.options],
        visible=block.visible,
        homework=bool(work and work.mode == "homework"),
        due=work.due if work else None,
        status=work.status if work and work.mode == "homework" else None,
    )


def page_rows[T](rows: list[T], query: Paging) -> tuple[list[T], int | None]:
    return rows[: query.limit], query.offset + query.limit if len(rows) > query.limit else None


def schedule(rows: QuerySet[Lesson], query: ScheduleQuery) -> Meetings:
    if query.from_date:
        rows = rows.filter(start__date__gte=query.from_date)
    if query.to_date:
        rows = rows.filter(start__date__lte=query.to_date)
    selected, more = page_rows(list(rows[query.offset : query.offset + query.limit + 1]), query)
    return Meetings(lessons=[summary(row) for row in selected], next_offset=more)


def homework(actor: Actor, rows: QuerySet[Lesson], query: HomeQuery) -> HomeList:
    if query.lesson_id:
        rows = rows.filter(pk=query.lesson_id)
    links: dict[int, int] = {}
    for meeting in rows:
        links.setdefault(meeting.material_id, meeting.pk)
    works = (
        available(actor)
        .filter(mode="homework", material_id__in=links.keys())
        .select_related("block__current_revision")
    )
    if query.status:
        works = works.filter(status=query.status)
    selected, more = page_rows(
        list(works.order_by("-pk")[query.offset : query.offset + query.limit + 1]), query
    )
    return HomeList(
        homework=[
            Assigned(**exercise(w.block, w).model_dump(), lesson_id=links[w.material_id])
            for w in selected
        ],
        next_offset=more,
    )


def lesson_notes(rows: QuerySet[Lesson], grants: Grants, call: ToolCall) -> TeacherNotes | ProfileNotes:
    profile = call.name == "get_profile_notes"
    require(grants.read_profile_notes if profile else grants.read_notes)
    meeting = rows.get(pk=ByLesson.model_validate(call.arguments).lesson_id)
    if profile:
        value = (
            StudentNote.objects.filter(student_id=meeting.student_id, field="notes")
            .values_list("body", flat=True)
            .first()
        )
        return ProfileNotes(lesson_id=meeting.pk, profile_notes=value or "")
    text = (
        MaterialNote.objects.filter(material_id=meeting.material_id, field="private_note")
        .values_list("body", flat=True)
        .first()
    )
    return TeacherNotes(lesson_id=meeting.pk, private_note=text or "")


def read_lesson(actor: Actor, meeting: Lesson, query: LessonQuery) -> LessonContent:
    blocks = (
        Block.objects.filter(material=meeting.material, archived=False)
        .exclude(current_revision__kind__in=["file", "link"])
        .select_related("current_revision")
        .order_by("position")
    )
    selected, more = page_rows(list(blocks[query.offset : query.offset + query.limit + 1]), query)
    active = {row.block_id: row for row in available(actor).filter(material=meeting.material)}
    return LessonContent(
        **summary(meeting).model_dump(),
        blocks=[exercise(b, active.get(b.pk)) for b in selected],
        next_offset=more,
    )


def answers(actor: Actor, meeting: Lesson, query: LessonQuery) -> Submissions:
    assignments = (
        available(actor, history=True)
        .filter(material=meeting.material, block__current_revision_id=F("block_revision_id"))
        .exclude(block_revision__kind="voice")
    )
    rows = (
        Attempt.objects.filter(assignment__in=assignments, step=0)
        .select_related("assignment__block_revision")
        .order_by("-pk")
    )
    selected, more = page_rows(list(rows[query.offset : query.offset + query.limit + 1]), query)
    return Submissions(
        lesson_id=meeting.pk,
        submissions=[
            SubmittedItem(
                prompt=a.assignment.block_revision.prompt[:2000],
                answer=a.answer,
                submitted=a.submitted_at,
                homework=a.assignment.mode == "homework",
                correct=a.correct,
                assisted=a.assisted,
            )
            for a in selected
        ],
        next_offset=more,
    )


McpResult = (
    Workspace
    | Pack
    | Packs
    | Meetings
    | HomeList
    | LessonContent
    | TeacherNotes
    | ProfileNotes
    | Submissions
)


@router.post("/mcp/execute", response=McpResult, exclude_none=True)
@transaction.atomic
def execute_tool(request: HttpRequest, call: ToolCall) -> McpResult:
    actor, grants = bearer(request)
    require(
        len(request.body) <= 300000 and request.content_type == "application/json",
        422,
        "mcp.size",
        "Проверьте размер вызова",
    )
    try:
        if call.name in {"list_drafts", "create_draft", "get_draft", "get_workspace"}:
            return proposals(actor, grants, call)
        require(actor.role == "teacher" and grants.read_lessons)
        meetings = (
            visible_lessons(actor).exclude(status="cancelled").select_related("student", "material")
        )
        if call.name == "list_lessons":
            return schedule(meetings, ScheduleQuery.model_validate(call.arguments))
        if call.name == "list_homework":
            return homework(actor, meetings, HomeQuery.model_validate(call.arguments))
        if call.name in {"get_lesson_notes", "get_profile_notes"}:
            return lesson_notes(meetings, grants, call)
        require(call.name == "get_lesson" or grants.read_answers)
        query = LessonQuery.model_validate(call.arguments)
        meeting = meetings.get(pk=query.lesson_id)
        if call.name == "get_lesson":
            return read_lesson(actor, meeting, query)
        return answers(actor, meeting, query)
    except ValidationError as exc:
        raise Problem(422, "mcp.input", "Проверьте параметры инструмента") from exc
