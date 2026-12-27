from django.db.models import Case, F, Value, When

from modules.planning.public import Lesson

from .models import PhraseRequest, ReviewAttempt, VocabularyEntry
from .selectors import visible_entries, visible_reviews


def swap_lessons(first: Lesson, second: Lesson) -> None:
    ids = [first.pk, second.pk]
    target = Case(When(lesson_id=first.pk, then=Value(second.pk)), default=Value(first.pk))
    VocabularyEntry.objects.filter(student_id=first.student_id, lesson_id__in=ids).update(
        lesson_id=target, version=F("version") + 1
    )
    PhraseRequest.objects.filter(student_id=first.student_id, closed_at=None, lesson_id__in=ids).update(
        lesson_id=target, version=F("version") + 1
    )


__all__ = ["VocabularyEntry", "ReviewAttempt", "visible_entries", "visible_reviews", "swap_lessons"]
