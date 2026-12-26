"""Record learning milestones within the submission transaction."""

from modules.practice.public import Attempt


def record_attempt(attempt: Attempt) -> None:
    from modules.progress.public import record_attempt as update_progress

    update_progress(attempt)
