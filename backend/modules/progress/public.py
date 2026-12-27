from django.db.models import F

from modules.practice.public import Attempt

from .models import Bookmark, Mistake, MistakeWarmup, MonthlyReport

__all__ = ["Bookmark", "Mistake", "MistakeWarmup", "MonthlyReport", "record_attempt"]


def record_attempt(attempt: Attempt) -> None:
    assignment = attempt.assignment
    if attempt.step:
        return
    if assignment.mode == "homework" and attempt.correct is False:
        Mistake.objects.get_or_create(
            assignment=assignment,
            defaults={
                "student_id": assignment.student_id,
                "material_id": assignment.material_id,
                "attempt": attempt,
                "skill": attempt.skill,
            },
        )
    if assignment.mode == "classwork" and attempt.correct and not attempt.assisted:
        Mistake.objects.filter(
            student_id=assignment.student_id, warmups__block_id=assignment.block_id, resolved=False
        ).update(resolved=True, version=F("version") + 1)
