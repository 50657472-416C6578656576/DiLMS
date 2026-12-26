from django.db import models


class Mistake(models.Model):
    student = models.ForeignKey("identity.Student", on_delete=models.PROTECT)
    material = models.ForeignKey("content.Material", on_delete=models.PROTECT, null=True)
    assignment = models.OneToOneField("practice.Assignment", on_delete=models.PROTECT, null=True)
    attempt = models.OneToOneField("practice.Attempt", on_delete=models.PROTECT, null=True)
    author = models.ForeignKey("auth.User", on_delete=models.PROTECT, null=True)
    manual_answer = models.TextField(null=True)
    category = models.CharField(max_length=32, default="other")
    skill = models.CharField(max_length=120, blank=True)
    correction = models.TextField(blank=True)
    note = models.TextField(blank=True)
    due = models.DateField(null=True)
    resolved = models.BooleanField(default=False)
    created_at = models.DateTimeField(auto_now_add=True)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "mistake"
        indexes = [models.Index(fields=["student", "due", "id"])]


class MistakeWarmup(models.Model):
    mistake = models.ForeignKey(Mistake, on_delete=models.PROTECT, related_name="warmups")
    block = models.OneToOneField("content.Block", on_delete=models.PROTECT)
    created_at = models.DateTimeField(auto_now_add=True, null=True)

    class Meta:
        db_table = "mistake_warmup"


class MonthlyReport(models.Model):
    student = models.ForeignKey("identity.Student", on_delete=models.PROTECT)
    month = models.DateField()
    draft = models.JSONField(default=dict)
    published = models.JSONField(null=True)
    published_at = models.DateTimeField(null=True)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "monthly_report"
        constraints = [models.UniqueConstraint(fields=["student", "month"], name="report_month")]


class Bookmark(models.Model):
    student = models.ForeignKey("identity.Student", on_delete=models.PROTECT)
    owner = models.ForeignKey("auth.User", on_delete=models.PROTECT)
    block_revision = models.ForeignKey("content.BlockRevision", on_delete=models.PROTECT, null=True)
    entry = models.ForeignKey("vocabulary.VocabularyEntry", on_delete=models.PROTECT, null=True)
    fragment = models.CharField(max_length=500, blank=True)
    shared_with = models.ForeignKey("auth.User", related_name="+", on_delete=models.PROTECT, null=True)
    shared_digest = models.BinaryField(max_length=32, null=True)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "bookmark"
        constraints = [
            models.UniqueConstraint(
                fields=["owner", "student", "block_revision", "fragment"], name="unique_fragment"
            ),
            models.UniqueConstraint(fields=["owner", "student", "entry"], name="unique_word"),
            models.CheckConstraint(
                condition=models.Q(block_revision=None, entry__isnull=False, fragment="")
                | models.Q(block_revision__isnull=False, entry=None),
                name="bookmark_source",
            ),
            models.CheckConstraint(
                condition=models.Q(shared_with=None, shared_digest=None)
                | models.Q(shared_with__isnull=False, shared_digest__isnull=False),
                name="bookmark_share",
            ),
        ]
