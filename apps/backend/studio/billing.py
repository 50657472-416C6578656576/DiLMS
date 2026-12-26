import re
from calendar import monthrange
from datetime import datetime, timedelta
from decimal import Decimal
from uuid import UUID
from zoneinfo import ZoneInfo

from django.db.models import Sum
from django.shortcuts import get_object_or_404
from django.urls import path

from .billing_models import BillingAccount, BillingEntry
from .http import check, check_revision, endpoint, number, require, string
from .models import Student, Studio


def lesson_status_changed(lesson, previous_status):
    """Called after saving a lesson, inside the scheduler's Studio row lock."""
    completed = lesson.status == "completed"
    if completed == (previous_status == "completed"):
        return
    _lesson_movement(lesson, charge=completed)


def lesson_deletion_changed(lesson):
    if lesson.status == "completed":
        _lesson_movement(lesson, charge=lesson.deleted_at is None, trash=True)


def _lesson_movement(lesson, *, charge, trash=False):
    account = BillingAccount.objects.filter(student_id=lesson.student_id).first()
    if not account:
        return
    last = BillingEntry.objects.filter(lesson=lesson).order_by("-lesson_revision").first()
    if last and last.lesson_revision >= lesson.revision:
        return
    if charge == bool(last and last.kind == "charge"):
        # In particular, never refund a lesson taught before the account was configured.
        return
    if trash and charge and (not last or last.lesson_revision != lesson.revision - 1):
        # Undo only a refund issued by the deletion we are reversing.
        return
    rate = account if charge and not trash else last
    BillingEntry.objects.create(
        account=account,
        lesson=lesson,
        lesson_revision=lesson.revision,
        kind="charge" if charge else "restore",
        lessons=-1 if charge else 1,
        price=rate.price,
        currency=rate.currency,
    )
    account.revision += 1
    account.save(update_fields=["revision"])


def balances():
    return BillingAccount.objects.annotate(balance=Sum("entries__lessons", default=0))


def reminders():
    return list(
        balances()
        .filter(student__archived=False, balance__lte=1)
        .order_by("balance", "student_id")
        .values("student", "balance", "revision")
    )


def teacher(request, *, lock=False):
    sites = Studio.objects.filter(owner=request.user)
    site = (sites.select_for_update() if lock else sites).first()
    require(site)
    return site


@endpoint()
def overview(request, month):
    site = teacher(request)
    start = datetime.strptime(month, "%Y-%m").replace(tzinfo=ZoneInfo(site.timezone))
    check(2000 <= start.year <= 2100 and start.strftime("%Y-%m") == month)
    end = start + timedelta(days=monthrange(start.year, start.month)[1])
    receipts = BillingEntry.objects.filter(kind="payment", created__gte=start, created__lt=end)
    # Historic receipts, including archived pupils, retain their original currency.
    income = {}
    for currency, amount in receipts.values_list("currency", "amount").iterator():
        income[currency] = income.get(currency, 0) + amount
    accounts = (
        balances().filter(student__archived=False).values("student", "price", "currency", "balance")
    )
    return {"month": month, "income": income, "accounts": list(accounts)}


def statement(student):
    account = balances().filter(student=student).first()
    if not account:
        return {"student": student.pk, "revision": 0, "entries": [], "balance": 0}
    entries = account.entries.order_by("-pk").values(
        "id", "created", "kind", "lesson_id", "lessons", "amount", "price", "currency", "note"
    )
    return {
        "student": student.pk,
        "price": account.price,
        "currency": account.currency,
        "balance": account.balance,
        "revision": account.revision,
        "entries": list(entries),
    }


@endpoint()
def journal(request, student_id):
    teacher(request)
    return statement(get_object_or_404(Student, pk=number(student_id)))


def money(raw, digits):
    value = string(raw, digits + 3, True).replace(",", ".")
    check(
        re.fullmatch(rf"[0-9]{{1,{digits}}}(?:\.[0-9]{{1,2}})?", value),
        "Укажите сумму с точностью до сотых.",
    )
    amount = Decimal(value)
    check(amount > 0, "Сумма должна быть больше нуля.")
    return amount


def set_rate(student, account, data):
    check(data.keys() == {"revision", "price", "currency"})
    price = money(data["price"], 8)
    code = string(data["currency"], 3)
    check(re.fullmatch("[a-zA-Z]{3}", code), "Введите трёхбуквенный код валюты.")
    currency = code.upper()
    if account and (account.price, account.currency) == (price, currency):
        return
    check_revision(data, account.revision if account else 0)
    if not account:
        BillingAccount.objects.create(student=student, price=price, currency=currency)
        return
    account.price, account.currency = price, currency
    account.revision += 1
    account.save()


def record(account, kind, data):
    require(account, "Сначала настройте тариф.", 409)
    keys = {"revision", "request_id", "lessons", "note"}
    if kind == "payment":
        keys.add("amount")
    check(data.keys() == keys)
    request_id = UUID(string(data["request_id"], 36, True))
    lessons = number(data["lessons"], 1 if kind == "payment" else -999, 999)
    check(lessons != 0, "Укажите изменение баланса в занятиях.")
    amount = money(data["amount"], 11) if kind == "payment" else 0
    note = string(data["note"], 240)
    previous = BillingEntry.objects.filter(request_id=request_id).first()
    if previous:
        # A retry after a lost response must also work after a later rate or balance change.
        require(
            (previous.account_id, previous.kind, previous.lessons, previous.amount, previous.note)
            == (account.pk, kind, lessons, amount, note),
            "Эта операция уже записана с другими данными. Сверьте журнал.",
            409,
        )
        return
    check_revision(data, account.revision)
    BillingEntry.objects.create(
        account=account,
        request_id=request_id,
        kind=kind,
        lessons=lessons,
        price=account.price,
        currency=account.currency,
        amount=amount,
        note=note,
    )
    account.revision += 1
    account.save(update_fields=["revision"])


@endpoint("POST")
def change(request, student_id, action, data):
    # endpoint starts the transaction. Use the same lock order as scheduling and archiving.
    teacher(request, lock=True)
    student = get_object_or_404(Student, pk=number(student_id), archived=False)
    account = BillingAccount.objects.filter(student=student).first()
    if action == "rate":
        set_rate(student, account, data)
    else:
        check(action in ("payment", "adjustment"))
        record(account, action, data)
    return statement(student)


urlpatterns = [
    path("month/<str:month>/", overview),
    path("<int:student_id>/", journal),
    path("<int:student_id>/<str:action>/", change),
]
