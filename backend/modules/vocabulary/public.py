from django.db.models import Case, Count, F, Value, When
from shared.errors import require
from shared.types import Actor

from modules.planning.public import Lesson

from .models import PhraseRequest, ReviewAttempt, VocabularyEntry
from .selectors import attachment, visible_entries, visible_reviews


def question_counts(actor: Actor) -> dict[str, int]:
    require(actor.role == "teacher")
    rows = (
        PhraseRequest.objects.filter(
            attachment(F("student_id"), False), student__archived=False, closed_at=None
        )
        .values("student_id")
        .annotate(total=Count("pk"))
    )
    return {str(row["student_id"]): row["total"] for row in rows}


def swap_lessons(first: Lesson, second: Lesson) -> None:
    ids = [first.pk, second.pk]
    target = Case(When(lesson_id=first.pk, then=Value(second.pk)), default=Value(first.pk))
    VocabularyEntry.objects.filter(student_id=first.student_id, lesson_id__in=ids).update(
        lesson_id=target, version=F("version") + 1
    )
    PhraseRequest.objects.filter(student_id=first.student_id, closed_at=None, lesson_id__in=ids).update(
        lesson_id=target, version=F("version") + 1
    )


__all__ = [
    "question_counts",
    "VocabularyEntry",
    "ReviewAttempt",
    "visible_entries",
    "visible_reviews",
    "swap_lessons",
]
