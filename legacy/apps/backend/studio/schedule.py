import calendar
from datetime import UTC, datetime, timedelta
from itertools import pairwise
from uuid import UUID, uuid4
from zoneinfo import ZoneInfo

from django.db.models import Case, F, Value, When
from django.shortcuts import get_object_or_404
from django.utils import timezone

from .class_access import close_class
from .http import Invalid, check, check_revision, flag, number, require, string, url
from .live import notify
from .models import Lesson, Material, PhraseRequest, Plan, Student, VocabularyEntry


def instant(day, clock, tz):
    local = datetime.strptime(f"{string(day, 10)} {string(clock, 5)}", "%Y-%m-%d %H:%M")
    check(2000 <= local.year <= 2100, "Дата вне допустимого диапазона")
    z = ZoneInfo(tz)
    aware = local.replace(tzinfo=z)
    check(
        aware.utcoffset() == aware.replace(fold=1).utcoffset(),
        f"Переход часов {local:%d.%m.%Y}. Выберите другое время.",
    )
    return aware.astimezone(UTC)


def available(starts, duration, tz, exclude=()):
    available_slots([(start, duration) for start in starts], tz, exclude)


def available_slots(slots, tz, exclude=()):
    # All writers hold the singleton Studio row lock for the entire transaction.
    # A shift may reuse any of the slots vacated by this same operation.
    windows = sorted((start, start + timedelta(minutes=minutes)) for start, minutes in slots)
    for (_, end), (start, _) in pairwise(windows):
        require(end <= start, "Новые встречи пересекаются друг с другом.", 409)
    candidates = (
        Lesson.objects.filter(start__gt=windows[0][0] - timedelta(minutes=120), start__lt=windows[-1][1])
        .exclude(status="cancelled")
        .exclude(pk__in=exclude)
        .order_by("start")
        .values_list("start", "duration")
    )
    i = 0
    for existing, minutes in candidates:
        while windows[i][1] <= existing:
            i += 1
        if existing + timedelta(minutes=minutes) > windows[i][0]:
            local = windows[i][0].astimezone(ZoneInfo(tz))
            raise Invalid(
                f"{local:%d.%m.%Y %H:%M} · Время занято. Выберите свободное окно в календаре.", 409
            )


def add_meeting(student, series, start, duration, title, published):
    from .billing import lesson_status_changed

    lesson = Lesson.objects.create(
        student=student,
        series=series,
        start=start,
        duration=duration,
        material=Material.objects.create(title=title, published=published),
    )
    lesson_status_changed(lesson, None)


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
    starts = [instant(day.isoformat(), d["time"], site.timezone) for day in dates]
    available(starts, duration, site.timezone)
    series = uuid4()
    for i, start in enumerate(starts):
        title = string(topics[i], 240) if i < len(topics) else ""
        add_meeting(student, series, start, duration, title or f"Урок {i + 1}", False)


def record_change(lesson, scope=None):
    lesson.changes.append(
        {
            "at": timezone.now().isoformat(),
            "start": lesson.start.isoformat(),
            "duration": lesson.duration,
            "status": lesson.status,
            **({"scope": scope} if scope else {}),
        }
    )


def preview_or_confirm(d, preview):
    if "confirm" not in d:
        return {"series_preview": preview}
    require(
        d["confirm"] == preview,
        "Список занятий изменился. Проверьте даты ещё раз.",
        409,
    )


def create_series(site, student, d):
    # A stable request id prevents replay even after these slots have been freed.
    series = UUID(string(d["request_id"], 36, True))
    require(
        not Lesson.all_objects.filter(series=series).exists(),
        "Эта серия уже создана. Проверьте календарь.",
        409,
    )
    count = number(d["count"], 2, 52)
    title = string(d["title"], 240, True)
    published = flag(d.get("published", False))
    duration = number(d["duration"], 1, 120)
    first = datetime.strptime(string(d["date"], 10), "%Y-%m-%d").date()
    starts = [
        instant((first + timedelta(weeks=i)).isoformat(), d["time"], site.timezone) for i in range(count)
    ]
    check(starts[0] > timezone.now(), "Выберите первую встречу в будущем.")
    available(starts, duration, site.timezone)
    preview = [
        {
            "student": student.pk,
            "start": start.isoformat(),
            "duration": duration,
            "title": title,
            "published": published,
        }
        for start in starts
    ]
    if result := preview_or_confirm(d, preview):
        return result
    for start in starts:
        add_meeting(student, series, start, duration, title, published)


def individual_time(lesson):
    # A later status-only edit must not erase a manually rescheduled slot.
    return next((c["scope"] for c in reversed(lesson.changes) if "scope" in c), None) == "single"


def move_series(site, student, d):
    anchor = get_object_or_404(
        Lesson.objects.select_for_update(), pk=number(d["id"]), student=student, series__isnull=False
    )
    meetings = list(
        Lesson.objects.select_for_update()
        .filter(series=anchor.series, student=student)
        .select_related("material")
        .order_by("start", "pk")
    )
    require(
        d.get("revisions") == {str(obj.pk): obj.revision for obj in meetings},
        "Серия уже изменилась. Закройте форму и откройте её заново.",
        409,
    )
    now = timezone.now()
    check(anchor.status == "planned" and anchor.start > now, "Выберите будущую запланированную встречу.")
    zone = ZoneInfo(site.timezone)
    date = datetime.strptime(string(d["date"], 10), "%Y-%m-%d").date()
    shift = date - anchor.start.astimezone(zone).date()
    duration = number(d["duration"], 1, 120)
    include_exceptions = flag(d.get("include_exceptions", False))
    preview = []
    changes = []
    for obj in meetings:
        if obj.start < anchor.start:
            continue
        row = {
            "id": obj.pk,
            "title": obj.material.title,
            "start": obj.start.isoformat(),
            "duration": obj.duration,
        }
        preview.append(row)
        if obj.status != "planned":
            row["skip"] = obj.status
            continue
        if obj.pk != anchor.pk and individual_time(obj) and not include_exceptions:
            row["skip"] = "individual"
            continue
        # Shift calendar dates in the studio zone, never elapsed UTC hours.
        day = obj.start.astimezone(zone).date() + shift
        start = instant(day.isoformat(), d["time"], site.timezone)
        check(start > now, "Укажите новое время в будущем.")
        if (obj.start, obj.duration) == (start, duration):
            row["skip"] = "unchanged"
            continue
        row.update(previous_start=row["start"], previous_duration=obj.duration)
        row.update(start=start.isoformat(), duration=duration)
        changes.append((obj, start))

    check(changes, "Укажите новую дату, время или длительность.")
    available([start for _, start in changes], duration, site.timezone, [obj.pk for obj, _ in changes])
    if result := preview_or_confirm(d, preview):
        return result
    for obj, start in changes:
        record_change(obj, "series")
        close_class(obj)
        obj.start = start
        obj.duration = duration
        obj.revision += 1
        obj.save(
            update_fields=["start", "duration", "revision", "changes", "class_epoch", "class_until"]
        )
        notify(obj.pk)


def cancel_upcoming(student):
    from .billing import lesson_status_changed

    for active in Lesson.objects.select_for_update().filter(student=student, class_until__isnull=False):
        close_class(active)
        active.save(update_fields=["class_epoch", "class_until"])
        notify(active.pk)
    upcoming = Lesson.objects.select_for_update().filter(
        student=student, start__gt=timezone.now(), status="planned"
    )
    for lesson in upcoming:
        record_change(lesson)
        lesson.status = "cancelled"
        lesson.revision += 1
        lesson.save(update_fields=["status", "revision", "changes"])
        lesson_status_changed(lesson, "planned")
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
        check(not lsn.class_epoch, "У этой встречи есть история виртуального класса.")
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


def change_deletion(site, d, *, restore):
    from .billing import lesson_deletion_changed

    check(d.keys() <= {"id", "student", "revision"})
    lesson = get_object_or_404(
        Lesson.all_objects.select_for_update(),
        pk=number(d["id"]),
        student_id=number(d["student"]),
        student__archived=False,
    )
    check_revision(d, lesson.revision)
    require(
        (lesson.deleted_at is not None) == restore,
        "Занятие уже изменилось. Обновите календарь.",
        409,
    )
    if restore and lesson.status != "cancelled":
        available([lesson.start], lesson.duration, site.timezone)
    close_class(lesson)
    lesson.deleted_at = None if restore else timezone.now()
    lesson.revision += 1
    lesson.save(update_fields=["deleted_at", "revision", "class_epoch", "class_until"])
    lesson_deletion_changed(lesson)
    notify(lesson.pk)


def schedule(site, action, d):
    if action == "swap":
        return swap(d)
    if action in ("delete-lesson", "restore-lesson"):
        return change_deletion(site, d, restore=action == "restore-lesson")
    if action not in ("plan", "lesson", "program", "copy-program"):
        raise Invalid("Действие не найдено", 404)
    require(
        d.get("source_timezone") == site.timezone,
        "Часовой пояс студии изменился. Откройте форму заново и проверьте время.",
        409,
    )
    student = get_object_or_404(Student, pk=number(d["student"]), archived=False)
    if action in ("program", "copy-program"):
        from .program import copy_program, edit_outline

        if action == "program":
            return edit_outline(student, d)
        return copy_program(site, student, d)
    if action == "plan":
        return plan_month(site, student, d)
    if "series_action" in d:
        if d["series_action"] == "create":
            return create_series(site, student, d)
        check(d["series_action"] == "move")
        return move_series(site, student, d)
    title = string(d["title"], 240, True)
    start = instant(d["date"], d["time"], site.timezone)
    duration = number(d["duration"], 1, 120)
    status = d.get("status", "planned")
    check(status in ("planned", "completed", "cancelled", "missed"))
    if d.get("id"):
        obj = get_object_or_404(Lesson.objects.select_for_update(), pk=number(d["id"]), student=student)
        check_revision(d, obj.revision)
        obj.revision += 1
        previous_status = obj.status
        if (obj.start, obj.duration) != (start, duration):
            record_change(obj, "single")
        elif obj.status != status:
            record_change(obj)
    else:
        previous_status = None
        # A retry cannot use slot availability as a receipt. The original meeting
        # may already have moved or been cancelled in a second tab.
        creation_id = None
        if status == "completed" or "request_id" in d:
            creation_id = UUID(string(d.get("request_id"), 36, True))
            require(
                not Lesson.all_objects.filter(creation_id=creation_id).exists(),
                "Занятие уже создано. Проверьте календарь.",
                409,
            )
        obj = Lesson(student=student, material=Material(), creation_id=creation_id)
    if status != "cancelled":
        available([start], duration, site.timezone, [obj.pk] if obj.pk else [])
    obj.material.title = title
    published = flag(d.get("published", obj.material.published))
    if obj.pk and obj.material.published != published:
        # A private draft must not become a public edit without confirmation.
        VocabularyEntry.objects.filter(lesson=obj).update(revision=F("revision") + 1)
    if obj.pk and (
        not published or status != "planned" or obj.start != start or obj.duration != duration
    ):
        close_class(obj)
    obj.material.published = published
    obj.material.save()
    obj.start = start
    obj.duration = duration
    obj.status = status
    obj.link = url(d.get("link", ""))
    obj.save()
    if previous_status != status:
        from .billing import lesson_status_changed

        lesson_status_changed(obj, previous_status)
    notify(obj.pk)
    if not d.get("id"):
        return {"created_id": obj.pk}
