from datetime import date, datetime
from typing import Annotated

from django.http import HttpRequest
from django.utils import timezone
from ninja import Router, Schema
from pydantic import Field
from shared.contracts import COMMAND
from shared.errors import require
from shared.language import language
from shared.pagination import page
from shared.receipts import execute, request_key
from shared.schemas import Input

from modules.identity.public import actor_for
from modules.planning.public import visible_lessons
from modules.vocabulary.public import question_counts

from ..application import inbox, mark_read

router = Router(tags=["home"])


class NoticeView(Schema):
    key: str
    kind: str
    title: str
    lesson_id: int | None
    block_id: int | None
    report_month: str | None
    student_id: int | None
    student_name: str | None
    starts_at: datetime | None
    due: date | None
    read: bool


class NoticePage(Schema):
    items: list[NoticeView]
    next_cursor: str | None


class HomeLesson(Schema):
    version: int | None = None
    id: int
    student_id: int
    title: str
    start: datetime
    duration: int
    status: str


class Home(Schema):
    lessons: list[HomeLesson]
    notifications: list[NoticeView]
    unread: int
    next_call_url: str | None = None
    word_questions: dict[str, int] = Field(default_factory=dict)


class ReadKeys(Input):
    keys: list[Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]] = Field(min_length=1, max_length=100)


@router.get("/home", response=Home)
def home(request: HttpRequest) -> Home:
    actor = actor_for(request)
    rows = (
        visible_lessons(actor)
        .filter(ends_at__gt=timezone.now(), status="planned")
        .select_related("material", "student")[:10]
    )
    meetings = [
        HomeLesson(
            version=row.version,
            id=row.pk,
            student_id=row.student_id,
            title=row.material.title,
            start=row.start,
            duration=row.duration,
            status=row.status,
        )
        for row in rows
    ]
    # Only the effective destination for the pupil’s next visible meeting.
    call = None
    if actor.role == "student" and meetings:
        first = rows[0]
        call = first.call_url or first.student.call_url or None
    notices = inbox(actor, language(request))
    return Home(
        lessons=meetings,
        next_call_url=call,
        word_questions=question_counts(actor) if actor.role == "teacher" else {},
        notifications=[NoticeView.model_validate(n) for n in notices[:10]],
        unread=sum(not e.read for e in notices),
    )


@router.get("/notifications", response=NoticePage)
def notifications(request: HttpRequest, limit: int = 25, cursor: str | None = None) -> NoticePage:
    actor = actor_for(request)
    rows, next_cursor = page(
        inbox(actor, language(request)), scope=f"notices:{actor.user_id}", limit=limit, cursor=cursor
    )
    return NoticePage(items=[NoticeView.model_validate(n) for n in rows], next_cursor=next_cursor)


@router.post("/notifications/read", response=ReadKeys, openapi_extra=COMMAND)
def read_notifications(request: HttpRequest, payload: ReadKeys) -> ReadKeys:
    actor = actor_for(request)
    keys = sorted(set(payload.keys))
    require(set(keys) <= {n.key for n in inbox(actor)}, 404, "notice.missing", "Уведомление недоступно")
    return ReadKeys.model_validate(
        execute(actor, "notice.read", request_key(request), keys, lambda: mark_read(actor, keys))
    )
