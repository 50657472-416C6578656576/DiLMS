from decimal import Decimal

from django.db import transaction
from django.db.models import Sum
from shared.errors import Problem, check_version, require
from shared.receipts import current_receipt_id, execute
from shared.types import Actor

from modules.identity.public import student_for
from modules.planning.public import Lesson

from .models import BillingAccount, BillingEntry


def lesson_transition(lesson: Lesson, previous_status: str | None, was_deleted: bool) -> None:
    """Called under the schedule and pupil locks, after appending the lesson change."""
    charge = lesson.status == "completed" and lesson.deleted_at is None
    if charge == (previous_status == "completed" and not was_deleted):
        return
    account = BillingAccount.objects.select_for_update().filter(student_id=lesson.student_id).first()
    if not account:
        return
    last = BillingEntry.objects.filter(lesson=lesson).order_by("-lesson_version").first()
    if last and (last.lesson_version is None or last.lesson_version >= lesson.version):
        return
    if charge == bool(last and last.kind == "charge"):
        return
    if was_deleted and (not last or last.lesson_version != lesson.version - 1):
        return
    source = account if charge and not was_deleted else last
    if source is None:
        return
    BillingEntry.objects.create(
        account=account,
        lesson=lesson,
        lesson_version=lesson.version,
        kind="charge" if charge else "restore",
        lessons=-1 if charge else 1,
        price=source.price,
        currency=source.currency,
    )
    bump(account)


def bump(account: BillingAccount) -> None:
    account.version += 1
    account.save(update_fields=["version"])


@transaction.atomic
def rate(
    actor: Actor, student_id: int, expected: int | None, price: Decimal, currency: str
) -> BillingAccount:
    require(actor.role == "teacher")
    student_for(actor, student_id, lock=True)
    account = BillingAccount.objects.select_for_update().filter(student_id=student_id).first()
    # A PUT can be retried after its response was lost, even after a later payment.
    if account is not None and (account.price, account.currency) == (price, currency):
        return account
    require(
        (account.version if account else None) == expected, 409, "billing.conflict", "Тариф изменился"
    )
    if account is None:
        return BillingAccount.objects.create(student_id=student_id, price=price, currency=currency)
    account.price, account.currency = price, currency
    account.version += 1
    account.save(update_fields=["version", "price", "currency"])
    return account


@transaction.atomic
def post_entry(
    actor: Actor,
    student_id: int,
    expected: int,
    kind: str,
    amount: Decimal,
    lessons: int,
    note: str,
    key: str,
) -> dict[str, object]:
    require(actor.role == "teacher")
    student_for(actor, student_id, lock=True)
    account = BillingAccount.objects.select_for_update().filter(student_id=student_id).first()
    if account is None:
        raise Problem(409, "billing.rate_required", "Сначала настройте тариф")

    def perform() -> dict[str, object]:
        check_version(expected, account.version)
        require(
            (kind == "payment" and amount > 0 and lessons > 0)
            or (kind == "adjustment" and amount == 0 and lessons != 0),
            422,
            "billing.invalid",
            "Проверьте сумму и число занятий",
        )
        entry = BillingEntry.objects.create(
            account=account,
            kind=kind,
            amount=amount,
            lessons=lessons,
            price=account.price,
            currency=account.currency,
            note=note,
            command_receipt_id=current_receipt_id(),
        )
        bump(account)
        return {"id": entry.pk, "version": account.version}

    return execute(
        actor, "billing.entry", key, [student_id, expected, kind, amount, lessons, note], perform
    )


def low_balances() -> list[tuple[int, int, int]]:
    rows = (
        BillingAccount.objects.filter(student__archived=False)
        .annotate(total=Sum("entries__lessons", default=0))
        .filter(total__lte=1)
    )
    return [(row.student_id, row.total, row.version) for row in rows]
