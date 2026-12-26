import uuid

from django.contrib.auth.models import User
from django.db import models
from django.db.models import Q

from . import (
    adaptive_models,
    billing_models,
    board_models,
    bookmarks_models,
    calls_models,
    chat_models,
    independent_models,
    library_models,
    mcp_models,
    mistake_models,
    progress_models,
    reports_models,
)

__all__ = [
    "Attempt",
    "Block",
    "HomeworkFile",
    "Lesson",
    "Material",
    "OpenAITunnel",
    "PhraseRequest",
    "PhraseRequestReceipt",
    "Plan",
    "ReadNotice",
    "Snapshot",
    "Student",
    "Studio",
    "SupportAdmin",
    "TeachingDraft",
    "VocabularyAttempt",
    "VocabularyBatch",
    "VocabularyEntry",
    "VocabularyExampleVersion",
    "adaptive_models",
    "billing_models",
    "board_models",
    "bookmarks_models",
    "calls_models",
    "chat_models",
    "independent_models",
    "library_models",
    "mcp_models",
    "mistake_models",
    "progress_models",
    "reports_models",
]


class Studio(models.Model):
    DEFAULT_SLOGAN = "One lesson\nat a time."
    SLOGAN_LIMIT = 80

    id = models.PositiveSmallIntegerField(primary_key=True, default=1)
    settings_version = models.PositiveIntegerField(default=0)
    owner = models.OneToOneField(User, on_delete=models.PROTECT)
    name = models.CharField(max_length=80)
    slogan = models.CharField(max_length=SLOGAN_LIMIT, blank=True, default=DEFAULT_SLOGAN)
    messenger_url = models.URLField(max_length=2048, blank=True, default="")
    teacher = models.CharField(max_length=80)
    timezone = models.CharField(max_length=64)
    duration = models.PositiveSmallIntegerField(default=60)
    voice_minutes = models.PositiveSmallIntegerField(default=10)
    mascot = models.BooleanField(default=True)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(id=1), name="one_studio"),
            models.CheckConstraint(
                condition=Q(voice_minutes__range=(1, 10)), name="voice_minutes_range"
            ),
        ]


class ReadNotice(models.Model):
    user = models.ForeignKey(User, on_delete=models.CASCADE)
    key = models.CharField(max_length=64)
    when = models.DateTimeField(auto_now_add=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["user", "key"], name="one_read_notice")]


class Student(models.Model):
    profession = models.CharField(max_length=200, blank=True)
    interests = models.TextField(blank=True)
    preferences = models.TextField(blank=True)
    profile_version = models.PositiveIntegerField(default=0)
    user = models.OneToOneField(User, null=True, on_delete=models.PROTECT)
    name = models.CharField(max_length=80)
    level = models.CharField(max_length=32, blank=True)
    goal = models.TextField(blank=True)
    timezone = models.CharField(max_length=64)
    link = models.URLField(max_length=2048, blank=True)
    notes = models.TextField(blank=True)
    # Current teaching plan. Individual lessons retain their own historical notes.
    continuation = models.TextField(blank=True)
    revision = models.TextField(blank=True)
    archived = models.BooleanField(default=False)
    invite_digest = models.CharField(max_length=64, blank=True)
    expires = models.DateTimeField(null=True)


class Plan(models.Model):
    student = models.ForeignKey(Student, on_delete=models.CASCADE)
    month = models.CharField(max_length=7)
    goal = models.TextField(blank=True)

    class Meta:
        constraints = [models.UniqueConstraint(fields=["student", "month"], name="student_month")]


class Material(models.Model):
    outline = models.JSONField(default=dict, blank=True)
    outline_version = models.PositiveIntegerField(default=0)
    title = models.CharField(max_length=240)
    published = models.BooleanField(default=True)
    note_version = models.PositiveIntegerField(default=0)
    progress_edited = models.BooleanField(default=False)
    summary = models.TextField(blank=True)
    private_note = models.TextField(blank=True)
    continuation = models.TextField(blank=True)
    revision = models.TextField(blank=True)


class ActiveLessons(models.Manager):
    def get_queryset(self):
        return super().get_queryset().filter(deleted_at__isnull=True)


class Lesson(models.Model):
    objects = ActiveLessons()
    all_objects = models.Manager()
    deleted_at = models.DateTimeField(null=True, blank=True, db_index=True)
    class_epoch = models.PositiveIntegerField(default=0)
    class_until = models.DateTimeField(null=True, blank=True)
    creation_id = models.UUIDField(null=True, unique=True, editable=False)
    series = models.UUIDField(null=True, blank=True, db_index=True)
    revision = models.PositiveIntegerField(default=0)
    student = models.ForeignKey(Student, on_delete=models.PROTECT, related_name="lessons")
    material = models.ForeignKey(Material, on_delete=models.PROTECT, related_name="meetings")
    start = models.DateTimeField(db_index=True)
    duration = models.PositiveSmallIntegerField()
    link = models.URLField(max_length=2048, blank=True)
    status = models.CharField(max_length=16, default="planned")
    changes = models.JSONField(default=list)

    class Meta:
        constraints = [
            models.CheckConstraint(condition=Q(duration__range=(1, 120)), name="lesson_duration")
        ]


class VocabularyEntry(models.Model):
    archived = models.BooleanField(default=False)
    private_archive = models.BooleanField(default=False)
    student = models.ForeignKey(Student, on_delete=models.CASCADE)
    lesson = models.ForeignKey(Lesson, null=True, on_delete=models.PROTECT)
    author = models.ForeignKey(User, on_delete=models.PROTECT)
    revision = models.PositiveIntegerField(default=0)
    term = models.CharField(max_length=160)
    # Unicode case folding can expand a single character into multiple characters.
    term_key = models.TextField(editable=False)
    translation = models.CharField(max_length=500, blank=True)
    aliases = models.JSONField(default=list, blank=True)
    topic = models.CharField(max_length=80, blank=True)
    examples = models.JSONField(default=list)
    examples_by_teacher = models.BooleanField(default=False)
    definition = models.CharField(max_length=2000, blank=True, default="")
    review_count = models.PositiveIntegerField(default=0)
    review_stage = models.PositiveSmallIntegerField(default=0)
    review_due = models.DateField(null=True)
    training_version = models.PositiveIntegerField(default=0)

    class Meta:
        # A newly published lesson may introduce a second copy with separate examples.
        indexes = [models.Index(fields=["student", "term_key"], name="vocabulary_student_term")]


class VocabularyExampleVersion(models.Model):
    """A previous list of examples, fetched only when someone opens its history."""

    entry = models.ForeignKey(VocabularyEntry, on_delete=models.CASCADE, related_name="example_versions")
    examples = models.JSONField()
    by_teacher = models.BooleanField()
    replaced_at = models.DateTimeField(auto_now_add=True)
    private = models.BooleanField(default=False)


class PhraseRequest(models.Model):
    """Only unanswered questions. A teacher's answer becomes a vocabulary entry."""

    student = models.ForeignKey(Student, on_delete=models.CASCADE, related_name="pending_phrases")
    lesson = models.ForeignKey(Lesson, null=True, on_delete=models.PROTECT)
    phrase = models.CharField(max_length=500)
    phrase_key = models.TextField(editable=False)


class PhraseRequestReceipt(models.Model):
    """Remember successful submissions briefly, even after the question is gone."""

    student = models.ForeignKey(Student, on_delete=models.CASCADE, related_name="+")
    request_id = models.UUIDField()
    created = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["student", "request_id"], name="one_ask_per_request")
        ]


def private_path(instance, filename):
    return "resources/" + uuid.uuid4().hex


class Block(models.Model):
    # All superseded revisions point directly at the current exercise.
    superseded_by = models.ForeignKey(
        "self", null=True, on_delete=models.PROTECT, related_name="prior_versions"
    )
    skill = models.CharField(max_length=80, blank=True)
    priority = models.BooleanField(default=False)
    material = models.ForeignKey(Material, on_delete=models.CASCADE, related_name="blocks")
    minutes = models.PositiveSmallIntegerField(default=0)
    position = models.PositiveIntegerField()
    kind = models.CharField(max_length=16)
    prompt = models.TextField()
    choices = models.JSONField(default=list)
    accepted = models.JSONField(default=list)
    hint = models.TextField(blank=True)
    hint_shown = models.BooleanField(default=False)
    # Older installations also allowed a teacher to set hint_shown in an unpublished draft.
    hint_released = models.BooleanField(default=False)
    visible = models.BooleanField(default=False)
    url = models.URLField(max_length=2048, blank=True)
    file = models.FileField(upload_to=private_path, blank=True)
    filename = models.CharField(max_length=180, blank=True)
    file_sha256 = models.CharField(max_length=64, blank=True)
    homework = models.BooleanField(default=False)
    class_answer = models.TextField(blank=True)
    due = models.DateField(null=True)
    value = models.TextField(blank=True)
    version = models.PositiveIntegerField(default=0)
    status = models.CharField(max_length=20, default="draft")
    review = models.BooleanField(default=False)
    comment = models.TextField(blank=True)
    archived = models.BooleanField(default=False)

    class Meta:
        ordering = ["position", "pk"]
        constraints = [
            models.UniqueConstraint(
                fields=["material"],
                condition=Q(priority=True, archived=False),
                name="one_primary_homework",
            ),
            models.CheckConstraint(
                condition=Q(priority=False) | Q(homework=True), name="primary_is_homework"
            ),
        ]


class Attempt(models.Model):
    skill = models.CharField(max_length=80, blank=True)
    audio = models.FileField(upload_to=private_path, blank=True)
    audio_sha256 = models.CharField(max_length=64, blank=True)
    block = models.ForeignKey(Block, on_delete=models.PROTECT, related_name="attempts")
    request_id = models.CharField(max_length=100)
    value = models.TextField()
    correct = models.BooleanField(null=True)
    assisted = models.BooleanField()
    created = models.DateTimeField(auto_now_add=True)
    comment = models.TextField(blank=True)
    homework = models.BooleanField(default=False)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.UniqueConstraint(fields=["block", "request_id"], name="one_attempt_per_request")
        ]


class HomeworkFile(models.Model):
    """Private file tied to the exact assignment or submitted attempt, never to a draft."""

    block = models.ForeignKey(Block, null=True, on_delete=models.PROTECT, related_name="attachments")
    attempt = models.ForeignKey(Attempt, null=True, on_delete=models.PROTECT, related_name="attachments")
    file = models.FileField(upload_to=private_path)
    name = models.CharField(max_length=180)
    size = models.PositiveIntegerField()
    sha256 = models.CharField(max_length=64)

    class Meta:
        ordering = ["id"]
        constraints = [
            models.CheckConstraint(
                condition=Q(block__isnull=False, attempt__isnull=True)
                | Q(block__isnull=True, attempt__isnull=False),
                name="one_homework_file_owner",
            ),
        ]


class Snapshot(models.Model):
    block = models.ForeignKey(Block, on_delete=models.CASCADE, related_name="snapshots")
    created = models.DateTimeField(auto_now_add=True)
    payload = models.JSONField()


class SupportAdmin(models.Model):
    """The one technical account, independent of the teacher and the studio."""

    id = models.PositiveSmallIntegerField(primary_key=True, default=1)
    user = models.OneToOneField(User, null=True, on_delete=models.PROTECT)
    approved_digest = models.CharField(max_length=64, blank=True)
    approved_until = models.DateTimeField(null=True)

    class Meta:
        constraints = [models.CheckConstraint(condition=Q(id=1), name="one_support_admin")]


class VocabularyBatch(models.Model):
    """Receipt for an explicitly confirmed set of exercises, safe to retry."""

    request_id = models.UUIDField(primary_key=True)
    lesson = models.ForeignKey(Lesson, on_delete=models.CASCADE)
    selection = models.JSONField()


class TeachingDraft(models.Model):
    """The author's proposal. A teacher's final destination and edits stay in the lesson."""

    author = models.ForeignKey(User, on_delete=models.PROTECT)
    author_role = models.CharField(max_length=7)
    request_id = models.CharField(max_length=100)
    title = models.CharField(max_length=240)
    blocks = models.JSONField()
    block_count = models.PositiveSmallIntegerField()
    lesson = models.ForeignKey(Lesson, null=True, on_delete=models.PROTECT)
    material = models.ForeignKey(Material, null=True, on_delete=models.PROTECT)
    mode = models.CharField(max_length=8)
    due = models.DateField(null=True)
    created_at = models.DateTimeField(auto_now_add=True)
    applied = models.BooleanField(default=False)
    discarded = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(
                fields=["author", "request_id"], name="unique_teaching_draft_request"
            )
        ]


class OpenAITunnel(models.Model):
    """Desired state. The supervisor reports liveness separately for each revision."""

    name = models.CharField(max_length=60)
    tunnel_id = models.CharField(unique=True, max_length=44)
    sealed_key = models.TextField()
    enabled = models.BooleanField(default=True)
    revision = models.UUIDField(default=uuid.uuid4, editable=False)
    last_seen = models.DateTimeField(null=True)


class VocabularyAttempt(models.Model):
    """One scheduled decision for this word and meaning on the pupil's local day."""

    example = models.PositiveSmallIntegerField(null=True, blank=True)
    entry = models.ForeignKey(
        VocabularyEntry, on_delete=models.CASCADE, related_name="training_attempts"
    )
    training_version = models.PositiveIntegerField()
    request_id = models.UUIDField()
    review_revision = models.PositiveIntegerField()
    reviewed_on = models.DateField()
    mode = models.CharField(max_length=10)
    direction = models.CharField(max_length=2)
    answer = models.CharField(max_length=500, blank=True)
    assisted = models.BooleanField()
    correct = models.BooleanField()
    typo = models.BooleanField(default=False)

    class Meta:
        constraints = [
            models.UniqueConstraint(fields=["entry", "request_id"], name="one_training_per_request"),
            models.UniqueConstraint(
                fields=["entry", "training_version", "reviewed_on"], name="one_training_per_day"
            ),
        ]
