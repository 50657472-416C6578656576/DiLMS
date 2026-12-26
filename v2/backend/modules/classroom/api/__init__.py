from datetime import datetime, timedelta
from typing import Literal

from django.db import transaction
from django.http import HttpRequest
from django.utils import timezone
from ninja import Router, Schema
from pydantic import Field
from shared.contracts import COMMAND
from shared.errors import check_version, require
from shared.receipts import execute, request_key
from shared.schemas import Input
from shared.types import Actor

from modules.identity.public import actor_for, recheck_session, teacher_for
from modules.planning.public import Lesson, lesson_for, set_classroom

from ..application import board_head, chat_head, check_live, delete_message, post_mark, send_message
from ..calls import Ticket, join
from ..domain import MarkKind
from ..models import BoardAction, ChatMessage

router = Router(tags=["classroom"])


class Epoch(Input):
    epoch: int = Field(ge=0)


class StateIn(Epoch):
    open: bool
    expected_version: int


class ClassroomStatus(Schema):
    open: bool
    epoch: int
    until: datetime | None
    relay: bool


class Write(Epoch):
    expected_role: Literal["teacher", "student"]


class NewMessage(Write):
    text: str = Field(max_length=2000)


class Action(Write):
    after: int = Field(ge=0)
    generation: int = Field(ge=0)
    kind: MarkKind
    payload: dict[str, object]


class Receipt(Schema):
    id: int
    revision: int


class Message(Schema):
    id: int
    revision: int
    mine: bool
    text: str | None
    created_at: datetime


class Chat(Schema):
    items: list[Message]
    cursor: int
    more: bool


class Mark(Schema):
    id: int
    mine: bool
    kind: str
    payload: dict[str, object]


class Board(Schema):
    revision: int
    generation: int
    reset: bool
    changes: list[Mark]


def room(request: HttpRequest, lid: int, payload: Write | None = None) -> tuple[Actor, Lesson]:
    actor = actor_for(request)
    lesson = lesson_for(actor, lid, lock=payload is not None)
    require(lesson.material.published, 404, "not_found", "Встреча не найдена")
    if payload:
        recheck_session(request, actor)
        require(actor.role == payload.expected_role, 409, "role.changed", "Аккаунт изменился")
        check_live(lesson, payload.epoch)
    return actor, lesson


@router.post("/lessons/{lesson_id}/classroom", response=ClassroomStatus, openapi_extra=COMMAND)
@transaction.atomic
def open_classroom(request: HttpRequest, lesson_id: int, payload: StateIn) -> ClassroomStatus:
    from django.conf import settings

    actor = teacher_for(request)
    lesson = lesson_for(actor, lesson_id, lock=True)
    recheck_session(request, actor)

    def change() -> dict[str, object]:
        check_version(payload.expected_version, lesson.version)
        check_version(payload.epoch, lesson.epoch)
        require(
            not payload.open or (lesson.status == "planned" and lesson.material.published),
            409,
            "classroom.unavailable",
            "Для занятия опубликуйте запланированный урок",
        )
        until = timezone.now() + timedelta(minutes=135) if payload.open else None
        set_classroom(lesson, until)
        return {
            "epoch": lesson.epoch,
            "open": payload.open,
            "until": until.isoformat() if until else None,
            "relay": settings.RTC_RELAY_ONLY,
        }

    return ClassroomStatus.model_validate(
        execute(
            actor, "classroom.state", request_key(request), [lesson_id, payload.model_dump()], change
        )
    )


@router.get("/lessons/{lesson_id}/chat", response=Chat)
def chat(
    request: HttpRequest, lesson_id: int, before: int | None = None, after: int | None = None
) -> Chat:
    actor, lesson = room(request, lesson_id)
    require(after is None or before is None, 422, "chat.cursor", "Выберите один курсор")
    head = chat_head(lesson)
    messages = ChatMessage.objects.filter(lesson=lesson, revision__lte=head)
    if after is not None:
        require(0 <= after <= head, 409, "chat.reset", "Перечитайте чат")
        messages = messages.filter(revision__gt=after).order_by("revision")
    else:
        if before is not None:
            messages = messages.filter(pk__lt=before)
        messages = messages.order_by("-pk")
    batch = list(messages[:51])
    items = [
        Message(
            id=m.pk,
            revision=m.revision,
            mine=m.author_id == actor.user_id,
            text=m.body,
            created_at=m.created_at,
        )
        for m in batch[:50]
    ]
    cursor = items[-1].revision if items and after is not None else head
    return Chat(items=items if after is not None else items[::-1], cursor=cursor, more=len(batch) > 50)


@router.post("/lessons/{lesson_id}/chat", response=Receipt, openapi_extra=COMMAND)
@transaction.atomic
def add_message(request: HttpRequest, lesson_id: int, payload: NewMessage) -> Receipt:
    actor, lesson = room(request, lesson_id, payload)
    return Receipt.model_validate(
        execute(
            actor,
            "chat.send",
            request_key(request),
            [lesson_id, payload.model_dump()],
            lambda: send_message(lesson, actor, payload.text),
        )
    )


@router.post("/lessons/{lesson_id}/chat/{message_id}/delete", response=Receipt, openapi_extra=COMMAND)
@transaction.atomic
def remove_message(request: HttpRequest, lesson_id: int, message_id: int, payload: Write) -> Receipt:
    actor, lesson = room(request, lesson_id, payload)
    return Receipt.model_validate(
        execute(
            actor,
            "chat.delete",
            request_key(request),
            [lesson_id, message_id, payload.model_dump()],
            lambda: delete_message(lesson, actor, message_id),
        )
    )


@router.get("/lessons/{lesson_id}/board", response=Board)
def board(request: HttpRequest, lesson_id: int, after: int = 0) -> Board:
    actor, lesson = room(request, lesson_id)
    actions = BoardAction.objects.filter(lesson=lesson)
    revision, generation = board_head(actions)
    reset = after == 0 or after < generation or after > revision
    rows = actions.filter(pk__gt=generation if reset else after, pk__lte=revision)
    if reset:
        rows = rows.filter(undo_of=None)
    rows = rows.exclude(undo__pk__lte=revision).order_by("pk")
    marks = [
        Mark(id=a.pk, kind=a.kind, payload=a.payload, mine=a.author_id == actor.user_id) for a in rows
    ]
    return Board(revision=revision, generation=generation, reset=reset, changes=marks)


@router.post("/lessons/{lesson_id}/board/actions", response=Receipt, openapi_extra=COMMAND)
@transaction.atomic
def board_action(request: HttpRequest, lesson_id: int, payload: Action) -> Receipt:
    actor, lesson = room(request, lesson_id, payload)
    return Receipt.model_validate(
        execute(
            actor,
            "board.append",
            request_key(request),
            [lesson_id, payload.model_dump()],
            lambda: post_mark(
                lesson, actor, payload.kind, payload.payload, payload.after, payload.generation
            ),
        )
    )


@router.post("/lessons/{lesson_id}/calls/join", response=Ticket)
def join_call(request: HttpRequest, lesson_id: int, payload: Epoch) -> Ticket:
    return join(request, lesson_id, payload.epoch)
