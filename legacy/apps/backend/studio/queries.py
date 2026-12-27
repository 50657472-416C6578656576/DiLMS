import json
from datetime import timedelta
from zoneinfo import ZoneInfo

from django.db.models import Count, Exists, F, OuterRef, Prefetch, Q, Subquery, Sum
from django.shortcuts import get_object_or_404
from django.utils import timezone

from . import adaptive, billing, notices, versions
from .models import Attempt, Block, Lesson, Plan, Student, Studio, SupportAdmin
from .support import setup_status, support_panel


def _time_difference(student_zone, teacher_zone, at):
    # Use the same time zone database as the calendar, including changes on the lesson date.
    student_offset = at.astimezone(ZoneInfo(student_zone)).utcoffset()
    teacher_offset = at.astimezone(ZoneInfo(teacher_zone)).utcoffset()
    return (student_offset - teacher_offset) // timedelta(minutes=1)


def lesson_row(obj, teacher, count):
    return {
        "id": obj.pk,
        "student": obj.student_id,
        **(
            {
                "material_id": obj.material_id,
                "outline": obj.material.outline,
                "outline_version": obj.material.outline_version,
                "planned_minutes": obj.planned_minutes,
                "unestimated": obj.unestimated,
                "series": str(obj.series) if obj.series else None,
                "changes": obj.changes,
            }
            if teacher
            else {}
        ),
        "title": obj.material.title,
        "start": obj.start.isoformat(),
        "duration": obj.duration,
        "link": obj.link if teacher else "",
        "call_url": obj.link or obj.student.link,
        "status": obj.status,
        "published": obj.material.published,
        "revision": obj.revision,
        "blocks": count,
    }


def student_row(obj, teacher):
    return {
        "id": obj.pk,
        "name": obj.name,
        "level": obj.level,
        "profile_version": obj.profile_version,
        "goal": obj.goal,
        "timezone": obj.timezone,
        "link": obj.link if teacher else "",
        "notes": obj.notes if teacher else "",
        "archived": obj.archived,
        **(
            {
                "phrase_requests": obj.phrase_requests,
                "profession": obj.profession,
                "interests": obj.interests,
                "preferences": obj.preferences,
            }
            if teacher
            else {}
        ),
        "joined": bool(obj.user_id),
        "continuation": obj.continuation if teacher else "",
        "revision": obj.revision if teacher else "",
    }


def display_answer(kind, value):
    if value is None:
        return ""
    if kind == "open" and not value.strip():
        return "Ответ в приложенных файлах"
    if kind in ("match", "listening") and value:
        return " · ".join(f"{i}. {item or '—'}" for i, item in enumerate(json.loads(value), 1))
    if kind == "order":
        return " ".join(json.loads(value)) if value else ""
    if kind == "multi":
        return " · ".join(json.loads(value)) if value else ""
    return value


def _can_review_words(student_id):
    from .training import prompt_for
    from .vocabulary import visible_entries

    words = visible_entries(student_id, False).select_related(None)
    # Most pupils have a translation. Only parse clues for monolingual dictionaries.
    if words.exclude(translation="").exists():
        return True
    clues = words.exclude(definition="", examples=[]).only("term", "aliases", "definition", "examples")
    return any(
        prompt_for(word, "definition") or prompt_for(word, "context") for word in clues.iterator()
    )


def dashboard(user, session):
    grant = SupportAdmin.objects.first()
    site = Studio.objects.first()
    state = {
        "initialized": bool(site),
        "studio": site.name if site else "DiLMS",
        "slogan": site.slogan if site else Studio.DEFAULT_SLOGAN,
        "mascot": site.mascot if site else True,
        "duration": site.duration if site else 60,
        "me": None,
        "admin_initialized": bool(grant and grant.user_id),
        "admin_setup": None if user.is_authenticated else setup_status(grant, session),
        "students": [],
        "lessons": [],
        "plans": [],
        "tasks": [],
    }
    if not user.is_authenticated:
        return state
    if grant and grant.user_id == user.pk:
        state["me"] = {
            "id": user.pk,
            "settings_version": 0,
            "username": user.username,
            "name": user.username,
            "timezone": "UTC",
            "teacher": False,
            "admin": True,
        }
        state["admin"] = support_panel(site.owner_id if site else None)
        return state
    if not site:
        return state
    teacher = site.owner_id == user.pk
    students = Student.objects.order_by("archived", "name", "id")
    lessons = Lesson.objects.select_related("material", "student").order_by("start")
    plans = Plan.objects.all()
    blocks = Block.objects.filter(archived=False).filter(Q(homework=True) | Q(review=True))
    if teacher:
        name, tz = site.teacher, site.timezone
        students = students.annotate(
            phrase_requests=Count(
                "pending_phrases", filter=Q(pending_phrases__lesson__deleted_at__isnull=True)
            )
        )
        state["default_slogan"] = Studio.DEFAULT_SLOGAN
        state["voice_minutes"] = site.voice_minutes
        state["deleted_lessons"] = list(
            Lesson.all_objects.filter(deleted_at__isnull=False)
            .order_by("-deleted_at", "-pk")
            .values(
                "id",
                "student",
                "start",
                "status",
                "revision",
                "duration",
                title=F("material__title"),
                published=F("material__published"),
            )
        )
    else:
        student = get_object_or_404(Student, user=user, archived=False)
        name, tz = student.name, student.timezone
        students = students.filter(pk=student.pk)
        lessons = lessons.filter(student=student, material__published=True)
        plans = plans.filter(student=student)
        blocks = blocks.filter(homework=True, visible=True, material__published=True)
    # Share the contact only with the teacher and signed-in pupils.
    state["messenger_url"] = site.messenger_url
    state["me"] = {
        "id": user.pk,
        "settings_version": site.settings_version if teacher else student.profile_version,
        "username": user.username,
        "name": name,
        "timezone": tz,
        "teacher": teacher,
        "admin": False,
    }
    cond = Q(material__blocks__archived=False)
    if not teacher:
        cond &= Q(material__blocks__visible=True)
    meeting_map = {}
    if teacher:
        in_class = cond & Q(material__blocks__homework=False)
        lessons = lessons.annotate(
            planned_minutes=Sum("material__blocks__minutes", filter=in_class, default=0),
            unestimated=Count("material__blocks", filter=in_class & Q(material__blocks__minutes=0)),
        )
    else:
        state["can_review_words"] = _can_review_words(student.pk)
    for lesson in lessons.annotate(total=Count("material__blocks", filter=cond)):
        row = lesson_row(lesson, teacher, lesson.total)
        if teacher:
            row["time_difference"] = _time_difference(lesson.student.timezone, tz, lesson.start)
        state["lessons"].append(row)
        meeting_map[lesson.material_id] = lesson
    now = timezone.now()
    for student in students:
        row = student_row(student, teacher)
        if teacher:
            row["time_difference"] = _time_difference(student.timezone, tz, now)
        state["students"].append(row)
    state["plans"] = list(plans.values("student", "month", "goal"))
    latest_attempts = {}
    # This list needs three facts, not every answer and teacher comment.
    # A classroom attempt stays separate after assignment as homework.
    attempts = Attempt.objects.filter(block_id=OuterRef("pk"), homework=OuterRef("homework"))
    for b in (
        blocks.filter(material_id__in=meeting_map)
        .annotate(
            first_value=Subquery(attempts.order_by("pk").values("value")[:1]),
            latest_id=Subquery(attempts.order_by("-pk").values("pk")[:1]),
            used_help=Exists(attempts.filter(assisted=True)),
        )
        .select_related("adaptation")
        .prefetch_related(
            Prefetch(
                "prior_versions",
                queryset=Block.objects.filter(archived=True, homework=True).only(
                    "id", "material_id", "visible", "superseded_by_id"
                ),
            ),
        )
        .order_by("due", "id")
    ):
        lesson = meeting_map[b.material_id]
        if b.latest_id is not None:
            latest_attempts[b.pk] = b.latest_id
        state["tasks"].append(
            {
                "id": b.id,
                "previous_ids": [
                    old.id
                    for old in b.prior_versions.all()
                    if old.material_id == b.material_id and (teacher or old.visible)
                ],
                "homework": b.homework,
                "priority": b.priority,
                "skill": b.skill,
                "reinforcing": adaptive.pending(b),
                "first_answer": display_answer(b.kind, b.first_value),
                "assisted": b.used_help,
                "lesson": lesson.id,
                "student": lesson.student_id,
                "prompt": b.prompt,
                "due": b.due.isoformat() if b.due else "",
                "status": b.status,
                "review": b.review if teacher else False,
                "comment": b.comment,
            }
        )
    if teacher:
        state["billing_reminders"] = billing.reminders()
    state["notices"] = notices.inbox(state, now, latest_attempts)
    return state


def accessible(user, lid, lock=False):
    teacher = Studio.objects.filter(owner=user).exists()
    query = Lesson.objects.select_related("material", "student")
    if lock:
        query = query.select_for_update()
    if not teacher:
        query = query.filter(student__user=user, student__archived=False, material__published=True)
    return get_object_or_404(query, pk=lid), teacher


def attachment_rows(owner):
    entries = (
        [
            {"name": file.name, "size": file.size, "url": f"/api/homework-file/{file.pk}/"}
            for file in owner.attachments.all()
        ]
        if owner.homework
        else []
    )
    return {"attachments": entries} if entries else {}


def attempt_rows(b, *, receipts=False):
    return [
        {
            "id": a.id,
            **attachment_rows(a),
            **({"receipt": a.request_id} if receipts and not a.audio else {}),
            "skill": a.skill,
            **({"audio": f"/api/voice/{a.pk}/"} if a.audio else {}),
            "value": a.value,
            "correct": a.correct,
            "comment": a.comment,
            "assisted": a.assisted,
            "created": a.created.isoformat(),
            "homework": a.homework,
        }
        for a in b.attempts.all()
    ]


def block_row(b, teacher, preview=False):
    history = attempt_rows(b, receipts=not teacher and not preview)
    value = b.value
    if teacher and b.homework:
        value = next((a["value"] for a in reversed(history) if a["homework"]), "")
    row = {
        "id": b.id,
        "class_answer": b.class_answer,
        **attachment_rows(b),
        "kind": b.kind,
        "skill": b.skill,
        "priority": b.priority,
        "adaptive": adaptive.row(b, teacher, preview),
        **({"minutes": b.minutes} if teacher else {}),
        "prompt": b.prompt,
        "visible": b.visible,
        "choices": b.choices,
        "has_hint": bool(
            b.hint and (teacher or not getattr(b, "adaptation", None) or b.adaptation.failures)
        ),
        "hint": b.hint if teacher or b.hint_shown else "",
        "hint_shown": b.hint_shown,
        "url": b.url,
        "file": f"/api/file/{b.pk}/" if b.file else "",
        "filename": b.filename,
        "homework": b.homework,
        "due": b.due.isoformat() if b.due else "",
        "value": value,
        "version": b.version,
        "status": b.status,
        "review": b.review if teacher else False,
        "comment": b.comment,
        "attempts": history,
        "history": versions.history(b, teacher, preview),
    }
    if teacher:
        row["accepted"] = b.accepted
    return row


def room(lesson, teacher, preview=False):
    m = lesson.material
    blocks = (
        m.blocks.filter(archived=False)
        .select_related("adaptation")
        .prefetch_related(
            "attachments", "attempts__attachments", "adaptation__attempts", versions.prefetch()
        )
    )
    if not teacher:
        blocks = blocks.filter(visible=True)
    rows = [block_row(b, teacher, preview) for b in blocks]
    if teacher:
        lesson.planned_minutes = sum(r["minutes"] for r in rows if not r["homework"])
        lesson.unestimated = sum(not r["minutes"] for r in rows if not r["homework"])
    if preview:
        for row in rows:
            if row["homework"]:
                row["value"] = next((a["value"] for a in reversed(row["attempts"]) if a["homework"]), "")
    info = {
        "note_version": m.note_version if teacher else 0,
        "lesson": lesson_row(lesson, teacher, len(rows)),
        "student": lesson.student.name,
        "voice_minutes": Studio.objects.values_list("voice_minutes", flat=True).get(pk=1),
        "summary": m.summary,
        "blocks": rows,
    }
    if not preview and m.published and not lesson.student.archived:
        from .class_access import class_info

        info["classroom"] = class_info(lesson)
    if teacher:
        info.update(
            material_id=m.pk,
            phrase_requests=lesson.student.pending_phrases.filter(
                lesson__deleted_at__isnull=True
            ).count(),
            private_note=m.private_note,
            continuation=m.continuation,
            revision=m.revision,
            profile_progress={
                "continuation": lesson.student.continuation,
                "revision": lesson.student.revision,
            },
        )
    return info
