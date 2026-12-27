from django.db import models
from django.db.models import Q


class VocabularyEntry(models.Model):
    student = models.ForeignKey("identity.Student", on_delete=models.PROTECT)
    lesson = models.ForeignKey("planning.Lesson", on_delete=models.PROTECT, null=True)
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT)
    term = models.CharField(max_length=160)
    term_key = models.TextField()
    translation = models.CharField(max_length=500)
    aliases = models.JSONField(default=list)
    topic = models.CharField(max_length=80, blank=True)
    definition = models.TextField(blank=True)
    meaning_version = models.PositiveIntegerField(default=0)
    examples_version = models.PositiveIntegerField(default=0)
    archived = models.BooleanField(default=False)
    archived_at = models.DateTimeField(null=True)
    private_archive = models.BooleanField(default=False)
    legacy = models.BooleanField(default=False)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "vocabulary_entry"
        indexes = [
            models.Index(fields=["student", "term_key"]),
            models.Index(fields=["student", "lesson", "topic"]),
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(archived=False, archived_at=None)
                | Q(archived=True, archived_at__isnull=False)
                | Q(archived=True, legacy=True),
                name="vocab_archive",
            )
        ]


class Example(models.Model):
    entry = models.ForeignKey(VocabularyEntry, on_delete=models.PROTECT, related_name="examples")
    set_version = models.PositiveIntegerField()
    position = models.PositiveSmallIntegerField()
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT, null=True)
    body = models.TextField()
    private = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True, null=True)

    class Meta:
        db_table = "example"
        constraints = [
            models.UniqueConstraint(fields=["entry", "set_version", "position"], name="example_position")
        ]


class PhraseRequest(models.Model):
    student = models.ForeignKey("identity.Student", on_delete=models.PROTECT)
    lesson = models.ForeignKey("planning.Lesson", on_delete=models.PROTECT, null=True)
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT, null=True)
    phrase = models.TextField()
    phrase_key = models.TextField()
    created_at = models.DateTimeField(auto_now_add=True, null=True)
    closed_at = models.DateTimeField(null=True)
    entry = models.ForeignKey(VocabularyEntry, on_delete=models.PROTECT, null=True)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "phrase_request"
        indexes = [models.Index(fields=["student", "phrase_key"])]


class ReviewSchedule(models.Model):
    entry = models.ForeignKey(VocabularyEntry, on_delete=models.PROTECT, related_name="schedules")
    meaning_version = models.PositiveIntegerField()
    term = models.TextField(null=True)
    translation = models.TextField(null=True)
    stage = models.PositiveSmallIntegerField(default=0, null=True)
    due_on = models.DateField(null=True)
    legacy = models.BooleanField(default=False)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "review_schedule"
        constraints = [
            models.UniqueConstraint(fields=["entry", "meaning_version"], name="schedule_meaning"),
            models.CheckConstraint(
                condition=Q(
                    stage__lte=6, stage__isnull=False, term__isnull=False, translation__isnull=False
                )
                | Q(legacy=True, due_on=None),
                name="review_stage",
            ),
        ]
        indexes = [models.Index(fields=["due_on", "entry"])]


class ReviewAttempt(models.Model):
    review_schedule = models.ForeignKey(
        ReviewSchedule, on_delete=models.PROTECT, related_name="attempts"
    )
    example = models.ForeignKey(Example, on_delete=models.PROTECT, null=True)
    reviewed_on = models.DateField()
    created_at = models.DateTimeField(auto_now_add=True, null=True)
    mode = models.CharField(max_length=20)
    direction = models.CharField(max_length=2)
    answer = models.TextField(null=True)
    correct = models.BooleanField()
    assisted = models.BooleanField()
    alternative = models.BooleanField(default=False)
    typo = models.BooleanField(default=False)

    class Meta:
        db_table = "review_attempt"
        constraints = [
            models.UniqueConstraint(fields=["review_schedule", "reviewed_on"], name="review_once")
        ]


class ExerciseBatch(models.Model):
    student = models.ForeignKey("identity.Student", on_delete=models.PROTECT)
    lesson = models.ForeignKey("planning.Lesson", on_delete=models.PROTECT)
    material = models.ForeignKey("content.Material", on_delete=models.PROTECT)
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT, null=True)
    command_receipt = models.OneToOneField("shared.CommandReceipt", on_delete=models.PROTECT, null=True)
    target = models.CharField(max_length=12)
    source = models.CharField(max_length=12)
    due = models.DateField(null=True)
    created_at = models.DateTimeField(auto_now_add=True, null=True)

    class Meta:
        db_table = "exercise_batch"


class ExerciseBatchItem(models.Model):
    exercise_batch = models.ForeignKey(ExerciseBatch, on_delete=models.PROTECT)
    entry = models.ForeignKey(VocabularyEntry, on_delete=models.PROTECT)
    entry_version = models.PositiveBigIntegerField()
    position = models.PositiveSmallIntegerField()
    block_revision = models.ForeignKey("content.BlockRevision", on_delete=models.PROTECT)

    class Meta:
        db_table = "exercise_batch_item"
        constraints = [
            models.UniqueConstraint(fields=["exercise_batch", "entry"], name="batch_entry"),
            models.UniqueConstraint(fields=["exercise_batch", "position"], name="batch_position"),
        ]
