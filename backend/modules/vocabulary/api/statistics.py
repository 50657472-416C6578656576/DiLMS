from collections.abc import Sequence

from django.db.models import Count, F, Prefetch, Q

from ..models import ReviewAttempt, ReviewSchedule, VocabularyEntry
from ..selectors import attachment
from .schemas import WordProgress


def progress_for(rows: Sequence[VocabularyEntry], student_id: int) -> dict[int, WordProgress]:
    """Summarize only the authorized page. Do not fetch answer text or past meanings."""
    versions = {row.pk: row.meaning_version for row in rows}
    if not versions:
        return {}
    published = VocabularyEntry.objects.filter(
        attachment(student_id, published=True),
        student_id=student_id,
        archived=False,
        pk__in=list(versions),
    ).exclude(translation="")
    recent = (
        ReviewAttempt.objects.filter(alternative=False)
        .exclude(mode="cards")
        .only("review_schedule_id", "correct", "assisted")
        .order_by("-reviewed_on")[:5]
    )
    counted = Q(attempts__alternative=False) & ~Q(attempts__mode="cards")
    choice = Q(attempts__mode="choice")
    independent = Q(attempts__correct=True, attempts__assisted=False)
    schedules = (
        ReviewSchedule.objects.filter(entry__in=published, meaning_version=F("entry__meaning_version"))
        .annotate(
            choices=Count("attempts", filter=counted & choice),
            recognized=Count("attempts", filter=counted & choice & independent),
            written=Count("attempts", filter=counted & ~choice),
            produced=Count("attempts", filter=counted & ~choice & independent),
            helped=Count("attempts", filter=counted & Q(attempts__assisted=True)),
        )
        .prefetch_related(Prefetch("attempts", queryset=recent, to_attr="last_five"))
    )
    return {
        row.entry_id: WordProgress(
            due_on=row.due_on,
            choices=row.choices,
            recognized=row.recognized,
            written=row.written,
            produced=row.produced,
            assisted=row.helped,
            recent=[
                "wrong" if not attempt.correct else "assisted" if attempt.assisted else "correct"
                for attempt in reversed(row.last_five)
            ],
        )
        for row in schedules
        if versions[row.entry_id] == row.meaning_version
    }
