"""A shared drawing is an ordered log of individual, repeatable actions."""

from uuid import UUID

from django.urls import path

from .board_models import BoardAction
from .class_access import check_expected_role, class_notify, session_room
from .http import active_session, check, endpoint, number, require, string

COLORS = ("ink", "blue", "red", "green")
MAX_POINTS = 256
MAX_MARKS = 1500
MAX_ACTIONS = 12000


def integer(value, low=0):
    check(type(value) is int)
    return number(value, low)


def point(value):
    # A fixed viewBox keeps pen coordinates independent of display size and DPI.
    check(isinstance(value, list) and len(value) == 2)
    x, y = value
    check(type(x) is int and 0 <= x <= 1000 and type(y) is int and 0 <= y <= 600)


def validate(kind, payload):
    check(isinstance(payload, dict))
    if kind == "clear":
        check(not payload)
    elif kind == "undo":
        check(payload.keys() == {"target"})
        integer(payload["target"], 1)
    elif kind == "stroke":
        check(payload.keys() == {"points", "color"} and payload["color"] in COLORS)
        points = payload["points"]
        check(isinstance(points, list) and 1 <= len(points) <= MAX_POINTS)
        for value in points:
            point(value)
    else:
        check(
            kind == "text" and payload.keys() == {"at", "text", "color"} and payload["color"] in COLORS
        )
        point(payload["at"])
        text = string(payload["text"], 80, True)
        check(text.isprintable() and "<" not in text and ">" not in text, "Введите обычный текст.")
        payload["text"] = text


def head(actions):
    last = actions.order_by("-pk").values("id", "kind", "generation").first()
    if not last:
        return 0, 0
    return last["id"], last["id"] if last["kind"] == "clear" else last["generation"]


def changes(actions, user, since, revision, generation):
    # Bound both marks and their undos by the same high-water mark. A concurrent
    # commit is then picked up by the next delta even at READ COMMITTED.
    reset = since == 0 or since < generation or since > revision
    events = actions.filter(pk__gt=generation if reset else since, pk__lte=revision)
    if reset:
        events = events.filter(undo_of=None)
    events = events.exclude(undo__pk__lte=revision).order_by("pk")
    return {
        "revision": revision,
        "generation": generation,
        "reset": reset,
        "changes": [
            {
                "id": action.pk,
                "kind": action.kind,
                "payload": action.payload,
                "mine": action.author_id == user.pk,
            }
            for action in events
        ],
    }


@endpoint()
def board(request, lid, since=0):
    lesson, _ = session_room(request.user, lid)
    actions = BoardAction.objects.filter(lesson=lesson)
    return changes(actions, request.user, number(since, 0), *head(actions))


@endpoint("POST")
def apply(request, lid, data):
    lesson, teacher = session_room(request.user, lid, lock=True, write=True, epoch=data.get("epoch"))
    active_session(request)
    check_expected_role(data, teacher)
    check(
        data.keys() == {"epoch", "expected_role", "request_id", "after", "generation", "kind", "payload"}
    )
    after = integer(data["after"])
    generation = integer(data["generation"])
    request_id = UUID(string(data["request_id"], 36, True))
    kind, payload = data["kind"], data["payload"]
    validate(kind, payload)
    if kind == "clear":
        require(teacher)
    actions = BoardAction.objects.filter(lesson=lesson)
    revision, current = head(actions)
    previous = actions.filter(author=request.user, request_id=request_id).first()
    if previous:
        require(
            (previous.generation, previous.kind, previous.payload) == (generation, kind, payload),
            "Этот запрос уже использован для другого действия.",
            409,
        )
        return changes(actions, request.user, after, revision, current)

    require(generation == current and current <= after <= revision, "Доску очистили. Обновите её.", 409)
    undo_of = None
    if kind == "clear":
        require(after == revision, "На доске есть новые записи. Подтвердите очистку заново.", 409)
    elif kind == "undo":
        # A stale second tab cannot silently undo a different, more recent stroke.
        undo_of = (
            actions.filter(pk__gt=current, author=request.user, kind__in=("stroke", "text"), undo=None)
            .order_by("-pk")
            .first()
        )
        require(
            undo_of and undo_of.pk == payload["target"] and undo_of.pk <= after,
            "Последнее действие изменилось. Проверьте доску.",
            409,
        )
    else:
        require(
            actions.filter(pk__gt=current, kind__in=("stroke", "text"), undo=None).count() < MAX_MARKS,
            "Доска заполнена. Попросите преподавателя очистить её.",
            400,
        )
    require(actions.count() < MAX_ACTIONS, "Достигнут лимит действий на этом занятии.", 400)
    action = actions.create(
        author=request.user,
        lesson=lesson,
        request_id=request_id,
        generation=generation,
        kind=kind,
        payload=payload,
        undo_of=undo_of,
    )
    class_notify(lesson.pk, "board")
    return changes(actions, request.user, after, action.pk, action.pk if kind == "clear" else current)


urlpatterns = [
    path("", board),
    path("after/<int:since>/", board),
    path("apply/", apply),
]
