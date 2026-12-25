import calendar
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

from django.db.models import Case, F, Value, When
from django.shortcuts import get_object_or_404
from django.utils import timezone

from .http import Invalid, check, check_revision, flag, number, require, string, url
from .live import notify
from .models import Lesson, Material, PhraseRequest, Plan, Student, VocabularyEntry


def instant(day, clock, tz):
    local = datetime.strptime(f"{string(day, 10)} {string(clock, 5)}", "%Y-%m-%d %H:%M")
    check(2000 <= local.year <= 2100, "Дата вне допустимого диапазона")
    z = ZoneInfo(tz)
    aware = local.replace(tzinfo=z)
    check(
        aware.utcoffset() == aware.replace(fold=1).utcoffset(), "Переход часов. Выберите другое время."
    )
    return aware.astimezone(UTC)


def available(start, duration, exclude=None):
    # All writers hold the singleton Studio row lock for the entire transaction.
    candidates = (
        Lesson.objects.filter(
            start__gt=start - timedelta(minutes=120), start__lt=start + timedelta(minutes=duration)
        )
        .exclude(status="cancelled")
        .exclude(pk=exclude)
    )
    for existing in candidates:
        if existing.start + timedelta(minutes=existing.duration) > start:
            raise Invalid("Время занято. Выберите свободное окно в календаре.", 409)


def plan_month(site, student, d):
    month = string(d["month"], 7, True)
    base = datetime.strptime(month, "%Y-%m")
    check(2000 <= base.year <= 2100 and base.strftime("%Y-%m") == month)
    plan, _ = Plan.objects.get_or_create(student=student, month=month)
    require(
        plan.goal == d.get("previous_goal"),
        "Цель месяца уже изменилась. Откройте план заново и проверьте цель.",
        409,
    )
    plan.goal = string(d["goal"])
    plan.save(update_fields=["goal"])
    days = d["weekdays"]
    topics = d.get("topics", [])
    check(isinstance(days, list) and isinstance(topics, list))
    selected = {number(v, 0, 6) for v in days}
    if not selected:
        return
    duration = number(d["duration"], 1, 120)
    dates = [
        day
        for day in calendar.Calendar().itermonthdates(base.year, base.month)
        if day.month == base.month and day.weekday() in selected
    ]
    for i, day in enumerate(dates):
        start = instant(day.isoformat(), d["time"], site.timezone)
        available(start, duration)
        title = string(topics[i], 240) if i < len(topics) else ""
        material = Material.objects.create(title=title or f"Урок {i + 1}", published=False)
        Lesson.objects.create(student=student, material=material, start=start, duration=duration)


def record_change(lesson):
    lesson.changes.append(
        {
            "at": timezone.now().isoformat(),
            "start": lesson.start.isoformat(),
            "duration": lesson.duration,
            "status": lesson.status,
        }
    )


def cancel_upcoming(student):
    upcoming = Lesson.objects.select_for_update().filter(
        student=student, start__gt=timezone.now(), status="planned"
    )
    for lesson in upcoming:
        record_change(lesson)
        lesson.status = "cancelled"
        lesson.revision += 1
        lesson.save(update_fields=["status", "revision", "changes"])
        notify(lesson.pk)


def swap(d):
    a, b = [
        get_object_or_404(Lesson.objects.select_for_update(), pk=number(d[k]))
        for k in ("first", "second")
    ]
    check(a.student_id == b.student_id and a.pk != b.pk)
    check(not a.student.archived, "Сначала восстановите профиль ученика.")
    check_revision(d, a.revision, "first_revision")
    check_revision(d, b.revision, "second_revision")
    for lsn in (a, b):
        check(not lsn.material.published, "Переставлять можно только неопубликованные темы.")
        check(
            lsn.status == "planned" and lsn.start > timezone.now(),
            "Переставлять можно только будущие занятия.",
        )
        check(
            not lsn.material.blocks.filter(archived=False).filter(version__gt=0).exists(),
            "У занятия уже есть ответы",
        )
        check(
            not lsn.material.blocks.filter(archived=False, homework=True).exists(),
            "Уже есть домашнее задание",
        )
    a.material_id, b.material_id = b.material_id, a.material_id
    # Words and pending translation questions follow the topic between time slots.
    destination = Case(When(lesson_id=a.pk, then=Value(b.pk)), default=Value(a.pk))
    VocabularyEntry.objects.filter(lesson_id__in=[a.pk, b.pk]).update(
        lesson_id=destination,
        revision=F("revision") + 1,
    )
    PhraseRequest.objects.filter(lesson_id__in=[a.pk, b.pk]).update(lesson_id=destination)
    for lsn in (a, b):
        lsn.revision += 1
        lsn.save(update_fields=["material", "revision"])
        notify(lsn.id)


def schedule(site, action, d):
    if action == "swap":
        return swap(d)
    if action not in ("plan", "lesson"):
        raise Invalid("Действие не найдено", 404)
    require(
        d.get("source_timezone") == site.timezone,
        "Часовой пояс студии изменился. Откройте форму заново и проверьте время.",
        409,
    )
    student = get_object_or_404(Student, pk=number(d["student"]), archived=False)
    if action == "plan":
        return plan_month(site, student, d)
    title = string(d["title"], 240, True)
    start = instant(d["date"], d["time"], site.timezone)
    duration = number(d["duration"], 1, 120)
    status = d.get("status", "planned")
    check(status in ("planned", "completed", "cancelled", "missed"))
    if d.get("id"):
        obj = get_object_or_404(Lesson.objects.select_for_update(), pk=number(d["id"]), student=student)
        check_revision(d, obj.revision)
        obj.revision += 1
        if (obj.start, obj.duration, obj.status) != (start, duration, status):
            record_change(obj)
    else:
        obj = Lesson(student=student, material=Material())
    if status != "cancelled":
        available(start, duration, obj.pk)
    obj.material.title = title
    published = flag(d.get("published", obj.material.published))
    if obj.pk and obj.material.published != published:
        # A private draft must not become a public edit without confirmation.
        VocabularyEntry.objects.filter(lesson=obj).update(revision=F("revision") + 1)
    obj.material.published = published
    obj.material.save()
    obj.start = start
    obj.duration = duration
    obj.status = status
    obj.link = url(d.get("link", ""))
    obj.save()
    notify(obj.pk)
    if not d.get("id"):
        return {"created_id": obj.pk}
