from django.db import models
from django.db.models import Q


class BillingAccount(models.Model):
    student = models.OneToOneField("identity.Student", on_delete=models.PROTECT)
    price = models.DecimalField(max_digits=10, decimal_places=2)
    currency = models.CharField(max_length=3)
    version = models.PositiveBigIntegerField(default=0)

    class Meta:
        db_table = "billing_account"
        constraints = [
            models.CheckConstraint(
                condition=Q(price__gt=0, currency__regex=r"^[A-Z]{3}$"), name="billing_rate"
            )
        ]


class BillingEntry(models.Model):
    account = models.ForeignKey(BillingAccount, on_delete=models.PROTECT, related_name="entries")
    lesson = models.ForeignKey("planning.Lesson", on_delete=models.PROTECT, null=True)
    lesson_version = models.PositiveBigIntegerField(null=True)
    command_receipt = models.OneToOneField("shared.CommandReceipt", on_delete=models.PROTECT, null=True)
    legacy = models.BooleanField(default=False)
    kind = models.CharField(max_length=12)
    lessons = models.SmallIntegerField()
    price = models.DecimalField(max_digits=10, decimal_places=2)
    amount = models.DecimalField(max_digits=13, decimal_places=2, default=0)
    currency = models.CharField(max_length=3)
    note = models.CharField(max_length=500, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)

    class Meta:
        db_table = "billing_entry"
        indexes = [
            models.Index(fields=["account", "id"]),
            models.Index(
                fields=["created_at", "currency"], condition=Q(kind="payment"), name="billing_income"
            ),
        ]
        constraints = [
            models.UniqueConstraint(fields=["lesson", "lesson_version"], name="billing_transition"),
            models.CheckConstraint(
                condition=Q(price__gt=0)
                & (
                    Q(lesson__isnull=False, lesson_version__isnull=False, command_receipt=None, amount=0)
                    & (Q(kind="charge", lessons=-1) | Q(kind="restore", lessons=1))
                    | Q(lesson=None, lesson_version=None)
                    & (Q(command_receipt__isnull=False) | Q(legacy=True))
                    & (
                        Q(kind="payment", lessons__gt=0, amount__gt=0)
                        | Q(kind="adjustment", amount=0) & ~Q(lessons=0)
                    )
                ),
                name="billing_entry_form",
            ),
        ]
