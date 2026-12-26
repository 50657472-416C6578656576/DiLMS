"""Private teaching plans and atomic copies of selected topics."""

import json
from datetime import datetime
from uuid import UUID
from zoneinfo import ZoneInfo

from django.core.signing import Signer
from django.shortcuts import get_object_or_404
from django.utils import timezone
from django.utils.crypto import constant_time_compare

from .http import check, check_revision, number, require, string
from .live import notify
from .models import Lesson, Material, Plan, Student
from .schedule import available_slots, instant

FIELDS = {"goals", "grammar", "vocabulary", "skills", "materials", "outcome", "homework"}
SNAPSHOT = {"id", "revision", "material_id", "outline_version", "source_title"}
STALE = "Исходная программа изменилась. Откройте её заново и проверьте занятия."


def outline(value):
    check(isinstance(value, dict) and value.keys() <= FIELDS)
    return {key: text for key, raw in value.items() if (text := string(raw, 2000))}


def check_topic(lesson, row):
    check_revision(row, lesson.revision)
    require(
        lesson.material_id == number(row["material_id"])
        and lesson.material.title == row["source_title"],
        STALE,
        409,
    )


def edit_outline(student, data):
    check(data.keys() == SNAPSHOT | {"student", "source_timezone", "outline"})
    lesson = get_object_or_404(
        Lesson.objects.select_related("material").select_for_update(),
        pk=number(data["id"]),
        student=student,
    )
    check_topic(lesson, data)
    material = lesson.material
    updated = outline(data["outline"])
    if updated == material.outline:
        return
    check_revision(data, material.outline_version, "outline_version")
    material.outline = updated
    material.outline_version += 1
    material.save(update_fields=["outline", "outline_version"])
    notify(lesson.pk)


def month(value):
    value = string(value, 7, True)
    date = datetime.strptime(value, "%Y-%m")
    check(2000 <= date.year <= 2100 and date.strftime("%Y-%m") == value)
    return value


def goal_to_publish(source, student, data):
    consent = data.get("copy_goal", False)
    check(isinstance(consent, bool))
    if not consent:
        check("goal" not in data and "source_goal" not in data)
        return ""
    plan = Plan.objects.filter(student=source, month=data["source_month"]).first()
    require(plan and plan.goal and plan.goal == data["source_goal"], STALE, 409)
    require(
        not Plan.objects.filter(student=student, month=data["month"]).exclude(goal="").exists(),
        "У ученика уже есть цель на этот месяц. Снимите отметку о копировании цели.",
        409,
    )
    return string(data["goal"], required=True)


def copy_program(site, student, data):
    # Both phases run inside the scheduler's Studio lock. A preview never reserves a slot.
    check(
        data.keys()
        <= {
            "source_student",
            "source_month",
            "source_timezone",
            "student",
            "month",
            "items",
            "request_id",
            "confirm",
            "copy_goal",
            "source_goal",
            "goal",
        }
    )
    request_id = UUID(string(data["request_id"], 36, True))
    require(
        not Lesson.all_objects.filter(creation_id=request_id).exists(),
        "Эта программа уже скопирована. Проверьте календарь.",
        409,
    )
    source = get_object_or_404(Student, pk=number(data["source_student"]), archived=False)
    source_month, target_month = month(data["source_month"]), month(data["month"])
    check(
        source != student or source_month != target_month, "Выберите другой месяц или другого ученика."
    )
    goal = goal_to_publish(source, student, data)
    items = data["items"]
    check(isinstance(items, list) and 1 <= len(items) <= 100, "Выберите от 1 до 100 занятий.")
    ids = []
    for row in items:
        check(isinstance(row, dict) and row.keys() == SNAPSHOT | {"date", "time", "title", "outline"})
        ids.append(number(row["id"]))
    check(len(set(ids)) == len(ids), "Занятие выбрано дважды.")
    lessons = (
        Lesson.objects.select_for_update().select_related("material").filter(student=source).in_bulk(ids)
    )
    require(len(lessons) == len(ids), STALE, 409)
    zone = ZoneInfo(site.timezone)
    now = timezone.now()
    slots, preview = [], []
    for lid, row in zip(ids, items, strict=True):
        lesson = lessons[lid]
        check_topic(lesson, row)
        check_revision(row, lesson.material.outline_version, "outline_version")
        require(lesson.start.astimezone(zone).strftime("%Y-%m") == source_month, STALE, 409)
        start = instant(row["date"], row["time"], site.timezone)
        check(start.astimezone(zone).strftime("%Y-%m") == target_month, "Дата вне выбранного месяца.")
        check(start > now, "Выберите будущие даты для новых занятий.")
        slots.append((start, lesson.duration))
        preview.append(
            {
                "id": lid,
                "start": start.isoformat(),
                "duration": lesson.duration,
                "title": string(row["title"], 240, True),
                "outline": outline(row["outline"]),
            }
        )
    available_slots(slots, site.timezone)
    # Bind approval to the actual dates, content and recipient, without echoing the
    # whole preview in the second request. Any edit requires another preview.
    result = {
        "student": student.pk,
        "name": student.name,
        "timezone": student.timezone,
        "month": target_month,
        "goal": goal,
        "items": sorted(preview, key=lambda item: item["start"]),
    }
    versions = [{key: row[key] for key in SNAPSHOT} for row in items]
    original = [source.pk, source_month, data.get("source_goal"), versions]
    confirmation = Signer(salt="studio.copy-program").signature(
        json.dumps([request_id.hex, original, site.timezone, result], sort_keys=True)
    )
    if "confirm" not in data:
        return {"program_preview": result | {"confirm": confirmation}}
    require(
        constant_time_compare(data["confirm"], confirmation),
        "Программа изменилась. Проверьте её ещё раз.",
        409,
    )
    if goal:
        Plan.objects.update_or_create(student=student, month=target_month, defaults={"goal": goal})
    for i, ((start, duration), row) in enumerate(zip(slots, preview, strict=True)):
        Lesson.objects.create(
            student=student,
            material=Material.objects.create(
                title=row["title"], published=False, outline=row["outline"]
            ),
            start=start,
            duration=duration,
            # A persistent receipt, including after moving, cancelling or deleting the copy.
            creation_id=request_id if i == 0 else None,
        )
