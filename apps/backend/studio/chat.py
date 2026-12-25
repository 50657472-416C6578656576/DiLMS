"""Private, paged history and incremental updates for one lesson."""

from datetime import timedelta
from uuid import UUID

from django.shortcuts import get_object_or_404
from django.urls import path
from django.utils import timezone

from .chat_models import ChatMessage
from .class_access import check_expected_role, class_notify, session_room
from .http import active_session, check, endpoint, number, require, string

PAGE_SIZE = 40
BURST = 10


def describe(message, user):
    return {
        "id": message.pk,
        "mine": message.author_id == user.pk,
        "created": message.created,
        "text": message.text,
        "revision": message.revision,
    }


def latest(messages):
    return messages.order_by("-revision").values_list("revision", flat=True).first() or 0


@endpoint()
def history(request, lid, before=None):
    lesson, _ = session_room(request.user, lid)
    messages = ChatMessage.objects.filter(lesson=lesson)
    # Read the cursor first. A concurrent send or deletion can then be delivered
    # twice on the next sync, but never skipped.
    cursor = latest(messages) if before is None else None
    if before is not None:
        messages = messages.filter(pk__lt=number(before))
    rows = list(messages.order_by("-pk")[: PAGE_SIZE + 1])
    return {
        "messages": [describe(m, request.user) for m in reversed(rows[:PAGE_SIZE])],
        "more": len(rows) > PAGE_SIZE,
        "cursor": cursor,
    }


@endpoint()
def changes(request, lid, revision):
    lesson, _ = session_room(request.user, lid)
    cursor = number(revision, 0)
    changed = ChatMessage.objects.filter(lesson=lesson, revision__gt=cursor)
    rows = list(changed.order_by("revision")[: PAGE_SIZE + 1])
    page = rows[:PAGE_SIZE]
    return {
        "messages": [describe(m, request.user) for m in page],
        "more": len(rows) > PAGE_SIZE,
        "cursor": page[-1].revision if page else cursor,
    }


def writable_chat(request, lid, data):
    # The lesson lock serializes moderation, rate checks and revision allocation
    # across workers and browser tabs. Recheck the session after the wait.
    lesson, teacher = session_room(request.user, lid, lock=True, write=True, epoch=data.get("epoch"))
    active_session(request)
    check_expected_role(data, teacher)
    return ChatMessage.objects.filter(lesson=lesson), teacher


@endpoint("POST")
def send(request, lid, data):
    messages, _ = writable_chat(request, lid, data)
    check(data.keys() == {"epoch", "expected_role", "request_id", "text"})
    text = string(data["text"], 2000, True)
    check(any(c.isprintable() and not c.isspace() for c in text), "Введите сообщение")
    raw_id = string(data["request_id"], 36, True)
    key = UUID(raw_id)
    check(raw_id.lower() in (str(key), key.hex))
    mine = messages.filter(author=request.user)
    previous = mine.filter(request_id=key).first()
    if previous:
        require(previous.text in (None, text), "Сообщение уже отправлено с другим текстом.", 409)
        return describe(previous, request.user)

    since = timezone.now() - timedelta(seconds=10)
    require(
        mine.filter(created__gte=since).count() < BURST,
        "Слишком много сообщений. Подождите 10 секунд.",
        429,
    )
    message = ChatMessage.objects.create(
        lesson_id=lid,
        author=request.user,
        request_id=key,
        text=text,
        revision=latest(messages) + 1,
    )
    class_notify(lid, "chat")
    return describe(message, request.user)


@endpoint("POST")
def delete(request, lid, data):
    messages, teacher = writable_chat(request, lid, data)
    check(data.keys() == {"epoch", "expected_role", "id"} and type(data["id"]) is int)
    message = get_object_or_404(messages, pk=number(data["id"]))
    require(teacher or message.author_id == request.user.pk)
    if message.text is not None:
        message.text = None
        message.revision = latest(messages) + 1
        message.save(update_fields=["text", "revision"])
        class_notify(lid, "chat")
    return describe(message, request.user)


urlpatterns = [
    path("", history),
    path("before/<int:before>/", history),
    path("changes/<int:revision>/", changes),
    path("send/", send),
    path("delete/", delete),
]
