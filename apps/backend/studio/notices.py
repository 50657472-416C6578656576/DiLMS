"""Role-scoped inbox. Only opaque read receipts are persisted, never copies of lesson content."""

import hashlib
from datetime import datetime, timedelta
from zoneinfo import ZoneInfo

from .http import check, require
from .models import ReadNotice
from .reports_models import MonthlyReport


def inbox(state, now, latest_attempts):
    me = state["me"]
    teacher = me["teacher"]
    active = {s["id"] for s in state["students"] if not s["archived"]}
    meetings = {l["id"]: l for l in state["lessons"] if l["student"] in active}
    today = now.astimezone(ZoneInfo(me["timezone"])).date()
    result = []

    def add(kind, student, revision, **links):
        # Repeated polling never creates another notification for the same event.
        identity = (kind, student, revision, sorted(links.items()))
        key = hashlib.sha256(repr(identity).encode()).hexdigest()
        result.append({"key": key, "kind": kind, "student": student, **links})

    if not teacher:
        published = (
            MonthlyReport.objects.filter(student_id__in=active, published_at__isnull=False)
            .order_by("-published_at")
            .values_list("student_id", "month", "published_at")
        )
        for student, month, at in published:
            add("report", student, at.isoformat(), month=month)

    for lesson in meetings.values():
        start = datetime.fromisoformat(lesson["start"])
        if lesson["status"] == "planned" and start - timedelta(hours=24) <= now < start + timedelta(
            minutes=lesson["duration"]
        ):
            add(
                "soon" if now >= start - timedelta(minutes=15) else "lesson",
                lesson["student"],
                lesson["start"],
                lesson=lesson["id"],
            )

    for task in state["tasks"]:
        lesson = meetings.get(task["lesson"])
        if not task["homework"] or not lesson or not lesson["published"]:
            continue
        status = task["status"]
        info = {"lesson": task["lesson"], "task": task["id"]}
        student = task["student"]
        latest = latest_attempts.get(task["id"])
        if teacher:
            if latest:
                add("submitted", student, latest, **info)
            continue
        if status in ("draft", "incorrect", "returned") or task["reinforcing"]:
            if status == "returned":
                add("redo", student, latest, **info)
            elif task["due"] and task["due"] <= today.isoformat():
                add("due", student, task["due"], **info)
            elif task["reinforcing"]:
                add("reinforce", student, latest, **info)
            elif not latest:
                add("assigned", student, 0, **info)
        if status == "accepted" or task["comment"] and status != "returned":
            add("checked", student, (latest, status, task["comment"]), **info)

    for item in state.get("billing_reminders", []):
        if item["student"] in active:
            add("balance", item["student"], item.get("revision"), balance=item["balance"])

    seen = set(ReadNotice.objects.filter(user_id=me["id"]).values_list("key", flat=True))
    for row in result:
        row["read"] = row["key"] in seen
    result.sort(key=lambda i: i["read"])
    return result[:100]


def acknowledge(request, data):
    from .queries import dashboard

    keys = data.get("keys")
    check(
        isinstance(keys, list)
        and 1 <= len(keys) <= 100
        and all(isinstance(k, str) and len(k) == 64 for k in keys)
    )
    state = dashboard(request.user, request.session)
    require("notices" in state)
    visible = {item["key"] for item in state["notices"]}
    ReadNotice.objects.bulk_create(
        [ReadNotice(user=request.user, key=key) for key in set(keys) & visible], ignore_conflicts=True
    )
