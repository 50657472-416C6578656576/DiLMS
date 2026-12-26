from datetime import timedelta

from django.db.models import QuerySet
from django.utils import timezone
from shared.errors import check_version, require
from shared.events import changed
from shared.types import Actor

from modules.planning.public import Lesson

from .domain import MarkKind, validate_mark
from .models import BoardAction, ChatMessage


def live(lesson: Lesson) -> bool:
    return bool(
        lesson.status == "planned"
        and lesson.material.published
        and not lesson.student.archived
        and lesson.deleted_at is None
        and lesson.class_until
        and lesson.class_until > timezone.now()
    )


def check_live(lesson: Lesson, epoch: int) -> None:
    require(
        live(lesson) and lesson.epoch == epoch, 409, "classroom.closed", "Класс закрыт или открыт заново"
    )


def chat_head(lesson: Lesson) -> int:
    return (
        ChatMessage.objects.filter(lesson=lesson)
        .order_by("-revision")
        .values_list("revision", flat=True)
        .first()
        or 0
    )


def send_message(lesson: Lesson, actor: Actor, text: str) -> dict[str, object]:
    require(bool(text.strip()) and "\x00" not in text, 422, "chat.empty", "Введите сообщение")
    recent = ChatMessage.objects.filter(
        lesson=lesson, author_id=actor.user_id, created_at__gt=timezone.now() - timedelta(seconds=10)
    )
    require(recent.count() < 20, 429, "chat.rate", "Слишком много сообщений")
    message = ChatMessage.objects.create(
        lesson=lesson,
        author_id=actor.user_id,
        epoch=lesson.epoch,
        revision=chat_head(lesson) + 1,
        body=text.strip(),
    )
    changed(lesson.pk, "chat")
    return {"id": message.pk, "revision": message.revision}


def delete_message(lesson: Lesson, actor: Actor, pk: int) -> dict[str, object]:
    message = ChatMessage.objects.get(lesson=lesson, pk=pk)
    require(actor.role == "teacher" or message.author_id == actor.user_id)
    if message.body is not None:
        message.body = None
        message.deleted_at = timezone.now()
        message.revision = chat_head(lesson) + 1
        message.save(update_fields=["body", "deleted_at", "revision"])
        changed(lesson.pk, "chat")
    return {"id": message.pk, "revision": message.revision}


def board_head(actions: QuerySet[BoardAction]) -> tuple[int, int]:
    last = actions.order_by("-pk").first()
    if not last:
        return 0, 0
    return last.pk, last.pk if last.kind == "clear" else last.generation


def post_mark(
    lesson: Lesson, actor: Actor, kind: MarkKind, payload: dict[str, object], after: int, generation: int
) -> dict[str, object]:
    validate_mark(kind, payload)
    actions = BoardAction.objects.filter(lesson=lesson)
    revision, current = board_head(actions)
    check_version(generation, current)
    require(current <= after <= revision, 409, "board.stale", "Обновите доску")
    target = None
    if kind == "clear":
        require(actor.role == "teacher")
        check_version(after, revision)
    elif kind == "undo":
        target = (
            actions.filter(
                pk__gt=current, author_id=actor.user_id, kind__in=["stroke", "text"], undo=None
            )
            .order_by("-pk")
            .first()
        )
        require(
            bool(target and target.pk == payload["target"] and target.pk <= after),
            409,
            "board.stale",
            "Проверьте последнюю запись",
        )
    else:
        require(
            actions.filter(pk__gt=current, kind__in=["text", "stroke"], undo=None).count() < 1500,
            409,
            "board.full",
            "Нужно очистить доску",
        )
    action = BoardAction.objects.create(
        lesson=lesson,
        author_id=actor.user_id,
        epoch=lesson.epoch,
        generation=current,
        kind=kind,
        payload=payload,
        undo_of=target,
    )
    changed(lesson.pk, "board")
    return {"id": action.pk, "revision": action.pk}
