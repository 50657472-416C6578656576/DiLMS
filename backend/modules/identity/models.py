from django.db import models
from django.db.models import Q
from django.utils import timezone


class Studio(models.Model):
    id = models.SmallIntegerField(primary_key=True, default=1)
    owner = models.OneToOneField("auth.User", on_delete=models.RESTRICT)
    name = models.CharField(max_length=150, default="DiLMS")
    teacher = models.CharField(max_length=150, default="")
    default_language = models.CharField(max_length=2, default="ru", db_default="ru")
    slogan = models.CharField(max_length=250, default="", blank=True)
    messenger_url = models.URLField(max_length=2048, blank=True)
    timezone = models.CharField(max_length=64, default="UTC")
    duration = models.PositiveSmallIntegerField(default=60)
    voice_minutes = models.PositiveSmallIntegerField(default=5)
    mascot = models.BooleanField(default=True)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "studio"
        constraints = [
            models.CheckConstraint(condition=Q(id=1), name="studio_singleton"),
            models.CheckConstraint(
                condition=Q(default_language__in=["ru", "en"]), name="studio_language"
            ),
            models.CheckConstraint(condition=Q(duration__range=(1, 120)), name="studio_duration"),
            models.CheckConstraint(condition=Q(voice_minutes__range=(1, 10)), name="studio_voice"),
        ]


class LanguagePreference(models.Model):
    """Missing rows inherit the studio language, including after a change of default."""

    user = models.OneToOneField("auth.User", primary_key=True, on_delete=models.CASCADE)
    language = models.CharField(max_length=2)

    class Meta:
        db_table = "language_preference"
        constraints = [
            models.CheckConstraint(condition=Q(language__in=["ru", "en"]), name="account_language"),
        ]


class SupportAdmin(models.Model):
    id = models.SmallIntegerField(primary_key=True, default=1)
    user = models.OneToOneField("auth.User", null=True, on_delete=models.RESTRICT)
    approved_digest = models.BinaryField(max_length=32, null=True)
    approved_until = models.DateTimeField(null=True)

    class Meta:
        db_table = "support_admin"
        constraints = [
            models.CheckConstraint(condition=Q(id=1), name="support_singleton"),
            models.CheckConstraint(
                condition=Q(approved_digest__isnull=True, approved_until__isnull=True)
                | Q(approved_digest__isnull=False, approved_until__isnull=False, user__isnull=True),
                name="support_approval_pair",
            ),
        ]


class Student(models.Model):
    user = models.OneToOneField("auth.User", on_delete=models.RESTRICT, null=True)
    name = models.CharField(max_length=150)
    level = models.CharField(max_length=80, blank=True)
    goal = models.TextField(blank=True)
    timezone = models.CharField(max_length=64, default="UTC")
    call_url = models.URLField(max_length=2048, blank=True)
    profession = models.TextField(blank=True)
    interests = models.TextField(blank=True)
    preferences = models.TextField(blank=True)
    archived = models.BooleanField(default=False)
    archived_at = models.DateTimeField(null=True)
    legacy = models.BooleanField(default=False)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "student"
        indexes = [
            models.Index(fields=["name", "id"], condition=Q(archived=False), name="student_names")
        ]
        constraints = [
            models.CheckConstraint(
                condition=Q(archived=False, archived_at__isnull=True)
                | Q(archived=True, archived_at__isnull=False)
                | Q(archived=True, legacy=True),
                name="student_archive_date",
            ),
        ]


class Invitation(models.Model):
    role = models.CharField(max_length=10)
    student = models.ForeignKey(Student, on_delete=models.RESTRICT, null=True)
    digest = models.BinaryField(max_length=32, unique=True)
    expires_at = models.DateTimeField()
    used_at = models.DateTimeField(null=True)
    revoked_at = models.DateTimeField(null=True)

    class Meta:
        db_table = "invitation"
        constraints = [
            models.CheckConstraint(
                condition=Q(role="teacher", student__isnull=True)
                | Q(role="student", student__isnull=False),
                name="invitation_recipient",
            ),
            models.CheckConstraint(
                condition=Q(used_at__isnull=True) | Q(revoked_at__isnull=True),
                name="invitation_one_outcome",
            ),
            models.UniqueConstraint(
                fields=["student"],
                condition=Q(used_at=None, revoked_at=None),
                name="student_invitation",
            ),
            models.UniqueConstraint(
                fields=["role"],
                condition=Q(role="teacher", used_at=None, revoked_at=None),
                name="teacher_invitation",
            ),
        ]


class StudentNote(models.Model):
    student = models.ForeignKey(Student, on_delete=models.RESTRICT, related_name="notes")
    field = models.CharField(max_length=20)
    body = models.TextField(blank=True)
    author = models.ForeignKey("auth.User", on_delete=models.RESTRICT, null=True)
    updated_at = models.DateTimeField(default=timezone.now, null=True)
    version = models.PositiveBigIntegerField(default=0)
    legacy = models.BooleanField(default=False)

    class Meta:
        db_table = "student_note"
        constraints = [
            models.UniqueConstraint(fields=["student", "field"], name="student_note_field"),
            models.CheckConstraint(
                condition=Q(field__in=["notes", "continuation", "revision"]),
                name="student_note_kind",
            ),
            models.CheckConstraint(
                condition=Q(legacy=True) | Q(author__isnull=False, updated_at__isnull=False),
                name="student_note_origin",
            ),
        ]
