from typing import Any

from django.db import models
from django.db.models import F, Q
from django.utils import timezone


class Assignment(models.Model):
    student = models.ForeignKey("identity.Student", on_delete=models.PROTECT)
    lesson = models.ForeignKey("planning.Lesson", on_delete=models.PROTECT, null=True)
    material = models.ForeignKey("content.Material", on_delete=models.PROTECT)
    block = models.ForeignKey("content.Block", on_delete=models.PROTECT, related_name="assignments")
    block_revision = models.ForeignKey("content.BlockRevision", on_delete=models.PROTECT)
    predecessor = models.OneToOneField(
        "self", on_delete=models.PROTECT, null=True, related_name="successor"
    )
    mode = models.CharField(max_length=12)
    status = models.CharField(max_length=12, default="draft")
    skill = models.CharField(max_length=120, blank=True)
    due = models.DateField(null=True)
    priority = models.BooleanField(default=False)
    released = models.BooleanField(default=False)
    released_at = models.DateTimeField(null=True)
    hint_released = models.BooleanField(default=False)
    carried_assistance = models.BooleanField(default=False)
    retired_at = models.DateTimeField(null=True)
    created_at = models.DateTimeField(default=timezone.now, null=True)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["block"], condition=Q(retired_at=None), name="practice_one_current"
            ),
            models.UniqueConstraint(
                fields=["material"], condition=Q(priority=True, retired_at=None), name="practice_one_top"
            ),
            models.CheckConstraint(
                condition=Q(mode="homework") | Q(mode="classwork", due=None, priority=False),
                name="practice_mode",
            ),
            models.CheckConstraint(
                condition=Q(
                    status__in=["draft", "submitted", "incorrect", "correct", "accepted", "returned"]
                ),
                name="practice_status",
            ),
        ]
        indexes = [
            models.Index(
                fields=["student", "mode", "due", "id"],
                condition=Q(retired_at=None),
                name="practice_student_work",
            )
        ]


class AnswerDraft(models.Model):
    assignment = models.ForeignKey(Assignment, on_delete=models.CASCADE, related_name="drafts")
    step = models.PositiveSmallIntegerField(default=0)
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT, null=True)
    answer = models.JSONField()
    updated_at = models.DateTimeField(default=timezone.now, null=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["assignment", "step"], name="practice_unique_draft"),
            models.CheckConstraint(condition=Q(step__lte=3), name="practice_draft_step"),
        ]


class Attempt(models.Model):
    assignment = models.ForeignKey(Assignment, on_delete=models.PROTECT, related_name="attempts")
    command_receipt = models.OneToOneField("shared.CommandReceipt", on_delete=models.PROTECT, null=True)
    step = models.PositiveSmallIntegerField(default=0)
    number = models.PositiveIntegerField()
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT, null=True)
    answer = models.JSONField()
    correct = models.BooleanField(null=True)
    assisted = models.BooleanField(default=False)
    skill = models.CharField(max_length=120, blank=True)
    submitted_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        indexes = [models.Index(fields=["assignment", "submitted_at", "id"])]
        constraints = [
            models.UniqueConstraint(fields=["assignment", "step", "number"], name="practice_unique_try"),
            models.CheckConstraint(condition=Q(step__lte=3), name="practice_attempt_step"),
        ]

    def save(self, *args: Any, **kwargs: Any) -> None:
        if not self._state.adding:
            raise ValueError("Попытки неизменяемы")
        super().save(*args, **kwargs)


class Feedback(models.Model):
    attempt = models.ForeignKey(Attempt, on_delete=models.PROTECT, related_name="feedback")
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT, null=True)
    kind = models.CharField(max_length=10)
    body = models.TextField(blank=True)
    created_at = models.DateTimeField(default=timezone.now, null=True)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["attempt"], condition=Q(kind="comment"), name="practice_one_comment"
            ),
            models.CheckConstraint(
                condition=Q(kind__in=["comment", "accepted", "returned"]), name="practice_feedback_kind"
            ),
        ]


class WorkGrade(models.Model):
    attempt = models.OneToOneField(Attempt, on_delete=models.PROTECT, related_name="grade")
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT, null=True)
    score = models.PositiveSmallIntegerField(null=True)
    is_test = models.BooleanField(default=False)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        constraints = [models.CheckConstraint(condition=Q(score__lte=100), name="practice_score")]


class Adaptation(models.Model):
    assignment = models.OneToOneField(Assignment, on_delete=models.PROTECT, related_name="adaptation")
    hint = models.TextField(blank=True)
    explanation = models.TextField()
    steps = models.JSONField()
    warmup = models.JSONField(null=True)
    failures = models.PositiveIntegerField(default=0)
    released = models.PositiveSmallIntegerField(default=0)
    completed = models.PositiveSmallIntegerField(default=0)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        constraints = [
            models.CheckConstraint(
                condition=Q(released__lte=3, completed__lte=F("released"))
                & Q(released__lte=F("completed") + 1),
                name="practice_step_range",
            )
        ]


class IndependentAttempt(models.Model):
    student = models.ForeignKey("identity.Student", on_delete=models.PROTECT)
    assignment = models.ForeignKey(Assignment, on_delete=models.PROTECT)
    correct = models.BooleanField()
    assisted = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
