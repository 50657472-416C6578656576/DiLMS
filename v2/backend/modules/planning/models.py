from datetime import timedelta
from typing import Any

from django.db import models
from django.db.models import Q
from django.utils import timezone as clock

STATUSES = ("planned", "completed", "missed", "cancelled")


class StudyPlan(models.Model):
    student = models.ForeignKey("identity.Student", on_delete=models.RESTRICT)
    month = models.DateField()
    goal = models.TextField(blank=True)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "study_plan"
        constraints = [
            models.UniqueConstraint(fields=["student", "month"], name="study_plan_month"),
            models.UniqueConstraint(fields=["id", "student"], name="study_plan_recipient"),
            models.CheckConstraint(condition=Q(month__day=1), name="study_plan_month_first"),
        ]


class PlanItem(models.Model):
    study_plan = models.ForeignKey(StudyPlan, on_delete=models.RESTRICT, related_name="items")
    student = models.ForeignKey("identity.Student", on_delete=models.RESTRICT)
    material = models.ForeignKey("content.Material", on_delete=models.RESTRICT)
    position = models.PositiveIntegerField()
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "plan_item"
        constraints = [
            models.UniqueConstraint(fields=["study_plan", "position"], name="plan_item_position"),
            models.UniqueConstraint(fields=["study_plan", "material"], name="plan_item_material"),
        ]


class LessonSeries(models.Model):
    student = models.ForeignKey("identity.Student", on_delete=models.RESTRICT)
    timezone = models.CharField(max_length=64, null=True)
    created_at = models.DateTimeField(default=clock.now, null=True)
    version = models.PositiveBigIntegerField(default=0)
    legacy = models.BooleanField(default=False)

    class Meta:
        db_table = "lesson_series"
        indexes = [models.Index(fields=["student", "created_at"])]
        constraints = [
            models.UniqueConstraint(fields=["id", "student"], name="lesson_series_recipient"),
            models.CheckConstraint(
                condition=Q(legacy=True) | Q(timezone__isnull=False, created_at__isnull=False),
                name="lesson_series_origin",
            ),
        ]


class Lesson(models.Model):
    student = models.ForeignKey("identity.Student", on_delete=models.RESTRICT)
    material = models.ForeignKey("content.Material", on_delete=models.RESTRICT)
    series = models.ForeignKey(LessonSeries, null=True, on_delete=models.RESTRICT)
    start = models.DateTimeField()
    ends_at = models.DateTimeField()
    duration = models.PositiveSmallIntegerField(default=60)
    status = models.CharField(max_length=10, default="planned")
    call_url = models.URLField(max_length=2048, blank=True)
    individual_time = models.BooleanField(default=False)
    deleted_at = models.DateTimeField(null=True)
    epoch = models.PositiveBigIntegerField(default=0)
    class_until = models.DateTimeField(null=True)
    version = models.PositiveBigIntegerField(default=0)

    def save(self, *args: Any, **kwargs: Any) -> None:
        self.ends_at = self.start + timedelta(minutes=self.duration)
        fields = kwargs.get("update_fields")
        if fields is not None and {"start", "duration"}.intersection(fields):
            kwargs["update_fields"] = {*fields, "ends_at"}
        super().save(*args, **kwargs)

    class Meta:
        db_table = "lesson"
        indexes = [
            models.Index(
                fields=["student", "start", "id"], condition=Q(deleted_at=None), name="lesson_dates"
            ),
            models.Index(
                fields=["student", "material", "start", "id"],
                condition=Q(deleted_at=None),
                name="lesson_topics",
            ),
            models.Index(
                fields=["series", "start", "id"],
                condition=Q(deleted_at=None),
                name="lesson_series_dates",
            ),
            models.Index(
                fields=["deleted_at", "id"], condition=Q(deleted_at__isnull=False), name="lesson_trash"
            ),
        ]
        constraints = [
            models.CheckConstraint(condition=Q(duration__range=(1, 120)), name="lesson_duration"),
            models.CheckConstraint(condition=Q(status__in=STATUSES), name="lesson_status"),
            models.CheckConstraint(condition=Q(ends_at__gt=models.F("start")), name="lesson_interval"),
            models.UniqueConstraint(fields=["id", "student"], name="lesson_recipient"),
        ]


class LessonChange(models.Model):
    lesson = models.ForeignKey(Lesson, on_delete=models.RESTRICT, related_name="changes")
    version = models.PositiveBigIntegerField()
    actor = models.ForeignKey("auth.User", on_delete=models.RESTRICT, null=True)
    changed_at = models.DateTimeField(default=clock.now, null=True)
    reason = models.CharField(max_length=32)
    start = models.DateTimeField(null=True)
    duration = models.PositiveSmallIntegerField(null=True)
    status = models.CharField(max_length=10, null=True)
    material = models.ForeignKey("content.Material", on_delete=models.RESTRICT, null=True)
    deleted_at = models.DateTimeField(null=True)
    legacy = models.BooleanField(default=False)

    class Meta:
        db_table = "lesson_change"
        constraints = [
            models.UniqueConstraint(fields=["lesson", "version"], name="lesson_change_version"),
            models.CheckConstraint(condition=Q(status__in=STATUSES), name="lesson_change_status"),
            models.CheckConstraint(
                condition=Q(legacy=True)
                | Q(
                    actor__isnull=False,
                    changed_at__isnull=False,
                    start__isnull=False,
                    duration__isnull=False,
                    status__isnull=False,
                    material__isnull=False,
                ),
                name="lesson_change_origin",
            ),
        ]
