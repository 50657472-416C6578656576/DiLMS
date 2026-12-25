from django.db import models
from django.db.models import Q


class BillingAccount(models.Model):
    """Only configured pupils have an account. The journal is the source of the balance."""

    student = models.OneToOneField("studio.Student", on_delete=models.PROTECT, primary_key=True)
    price = models.DecimalField(max_digits=10, decimal_places=2)
    currency = models.CharField(max_length=3)
    revision = models.PositiveIntegerField(default=1)

    class Meta:
        constraints = (models.CheckConstraint(condition=Q(price__gt=0), name="positive_lesson_price"),)


class BillingEntry(models.Model):
    """Append-only movements in whole lessons, with the rate in effect at the time."""

    account = models.ForeignKey(BillingAccount, on_delete=models.PROTECT, related_name="entries")
    created = models.DateTimeField(auto_now_add=True, db_index=True)
    kind = models.CharField(max_length=12)
    lessons = models.SmallIntegerField()
    price = models.DecimalField(max_digits=10, decimal_places=2)
    currency = models.CharField(max_length=3)
    # Actual receipts may differ from the list price, e.g. a discounted package.
    amount = models.DecimalField(max_digits=13, decimal_places=2, default=0)
    note = models.CharField(max_length=240, blank=True)
    request_id = models.UUIDField(unique=True, null=True)
    lesson = models.ForeignKey("studio.Lesson", null=True, on_delete=models.PROTECT)
    lesson_revision = models.PositiveIntegerField(null=True)

    class Meta:
        constraints = (
            models.UniqueConstraint(fields=["lesson", "lesson_revision"], name="one_billing_per_change"),
            models.CheckConstraint(
                condition=(
                    Q(request_id__isnull=False, lesson__isnull=True, lesson_revision__isnull=True)
                    & (
                        Q(kind="payment", lessons__gt=0, amount__gt=0)
                        | (Q(kind="adjustment", amount=0) & ~Q(lessons=0))
                    )
                )
                | (
                    Q(
                        request_id__isnull=True,
                        lesson__isnull=False,
                        lesson_revision__isnull=False,
                        amount=0,
                    )
                    & (Q(kind="charge", lessons=-1) | Q(kind="restore", lessons=1))
                ),
                name="valid_billing_movement",
            ),
        )
