from django.db.models import F, Q, QuerySet
from shared.types import Actor

from modules.identity.public import student_for

from .models import Example, PhraseRequest, ReviewAttempt, VocabularyEntry


def attachment(student_id: int | F, published: bool) -> Q:
    active = Q(
        lesson__deleted_at=None, lesson__student_id=student_id, lesson__material__student_id=student_id
    )
    if published:
        active &= Q(lesson__material__published=True)
    return Q(lesson_id=None) | active


def entries(
    actor: Actor, student_id: int, *, archived: bool = False, published_only: bool = False
) -> QuerySet[VocabularyEntry]:
    student_for(actor, student_id)
    queryset = VocabularyEntry.objects.filter(
        attachment(student_id, actor.role == "student" or published_only),
        student_id=student_id,
        archived=archived,
    )
    if archived and actor.role == "student":
        queryset = queryset.filter(author_id=actor.user_id, private_archive=False)
    return queryset.order_by("pk")


def visible_entries(actor: Actor, student_id: int) -> QuerySet[VocabularyEntry]:
    return entries(actor, student_id)


def visible_reviews(actor: Actor, student_id: int) -> QuerySet[ReviewAttempt]:
    available = entries(actor, student_id, published_only=True)
    return ReviewAttempt.objects.filter(
        review_schedule__entry__in=available,
        alternative=False,
        review_schedule__meaning_version=F("review_schedule__entry__meaning_version"),
    ).exclude(mode="cards")


def questions(actor: Actor, student_id: int) -> QuerySet[PhraseRequest]:
    student_for(actor, student_id)
    return PhraseRequest.objects.filter(
        attachment(student_id, actor.role == "student"), student_id=student_id, closed_at=None
    ).order_by("pk")


def examples_of(entry: VocabularyEntry) -> list[Example]:
    return [row for row in entry.examples.all() if row.set_version == entry.examples_version]


def pool(actor: Actor, student_id: int) -> QuerySet[VocabularyEntry]:
    from django.db.models import Prefetch

    current = Example.objects.filter(set_version=F("entry__examples_version")).order_by("position")
    return entries(actor, student_id, published_only=True).prefetch_related(
        Prefetch("examples", queryset=current)
    )
