from datetime import datetime
from decimal import Decimal
from typing import Literal
from zoneinfo import ZoneInfo

from django.db.models import Q, Sum
from django.http import HttpRequest
from django.utils import timezone
from ninja import Router, Schema, Status
from pydantic import Field
from shared.contracts import COMMAND
from shared.pagination import page
from shared.receipts import request_key
from shared.schemas import Input

from modules.identity.public import Student, Studio, teacher_for

from ..application import post_entry, rate
from ..models import BillingAccount, BillingEntry

router = Router(tags=["billing"])


class Rate(Input):
    expected_version: int | None
    currency: str = Field(pattern="^[A-Z]{3}$")
    price: str = Field(pattern=r"^[0-9]{1,8}\.[0-9]{2}$")


class RateView(Schema):
    student_id: int
    currency: str
    price: Decimal
    version: int


class Entry(Input):
    expected_version: int
    lessons: int = Field(ge=-999, le=999)
    amount: str = Field(pattern=r"^[0-9]{1,11}\.[0-9]{2}$")
    kind: Literal["payment", "adjustment"]
    note: str = Field(default="", max_length=500)


class Posted(Schema):
    id: int
    version: int


class Movement(Schema):
    id: int
    lesson_id: int | None
    lesson_deleted: bool
    kind: str
    created_at: datetime
    lessons: int
    price: Decimal
    amount: Decimal
    currency: str
    note: str


class Ledger(Schema):
    account: RateView | None
    balance: int
    items: list[Movement]
    next_cursor: str | None


class AccountBalance(Schema):
    student_id: int
    name: str
    price: Decimal | None
    currency: str | None
    balance: int


class Summary(Schema):
    income: dict[str, Decimal]
    month: str
    accounts: list[AccountBalance]


@router.put("/students/{student_id}/rate", response=RateView)
def set_rate(request: HttpRequest, student_id: int, payload: Rate) -> RateView:
    from shared.errors import require

    actor = teacher_for(request)
    require(Decimal(payload.price) > 0, 422, "billing.price", "Стоимость должна быть положительной")
    return RateView.model_validate(
        rate(actor, student_id, payload.expected_version, Decimal(payload.price), payload.currency)
    )


@router.post("/students/{student_id}/entries", response={201: Posted}, openapi_extra=COMMAND)
def create_entry(request: HttpRequest, student_id: int, payload: Entry) -> Status[Posted]:
    receipt = post_entry(
        teacher_for(request),
        student_id,
        payload.expected_version,
        payload.kind,
        Decimal(payload.amount),
        payload.lessons,
        payload.note,
        request_key(request),
    )
    return Status(201, Posted.model_validate(receipt))


@router.get("/students/{student_id}/ledger", response=Ledger)
def ledger(request: HttpRequest, student_id: int, limit: int = 25, cursor: str | None = None) -> Ledger:
    actor = teacher_for(request)
    account = BillingAccount.objects.filter(student_id=student_id).first()
    if account is None:
        return Ledger(account=None, balance=0, items=[], next_cursor=None)
    rows = (
        BillingEntry.objects.filter(account=account)
        .annotate(lesson_deleted=Q(lesson__deleted_at__isnull=False))
        .order_by("-pk")
    )
    entries, next_cursor = page(
        rows, scope=f"ledger:{actor.user_id}:{student_id}", limit=limit, cursor=cursor
    )
    return Ledger(
        account=RateView.model_validate(account),
        balance=rows.aggregate(n=Sum("lessons", default=0))["n"],
        items=[Movement.model_validate(e) for e in entries],
        next_cursor=next_cursor,
    )


def active_balances() -> list[AccountBalance]:
    # Start with the roster so teachers can also open a pupil's first rate.
    rows = (
        Student.objects.filter(archived=False)
        .annotate(balance=Sum("billingaccount__entries__lessons", default=0))
        .order_by("name", "pk")
        .values("pk", "name", "billingaccount__price", "billingaccount__currency", "balance")
    )
    return [
        AccountBalance(
            student_id=row["pk"],
            name=row["name"],
            price=row["billingaccount__price"],
            currency=row["billingaccount__currency"],
            balance=row["balance"],
        )
        for row in rows
    ]


@router.get("/billing", response=Summary)
def billing_summary(request: HttpRequest, month: str | None = None, overview: bool = False) -> Summary:
    from shared.errors import Problem

    actor = teacher_for(request)
    zone = ZoneInfo(Studio.objects.get(owner_id=actor.user_id).timezone)
    current = month or timezone.now().astimezone(zone).strftime("%Y-%m")
    try:
        start = datetime.strptime(current, "%Y-%m").replace(tzinfo=zone)
        end = start.replace(year=start.year + int(start.month == 12), month=start.month % 12 + 1)
    except ValueError as exc:
        raise Problem(422, "billing.month", "Проверьте месяц") from exc
    entries = BillingEntry.objects.filter(kind="payment", created_at__gte=start, created_at__lt=end)
    return Summary(
        month=current,
        accounts=active_balances() if overview else [],
        income={
            item["currency"]: item["total"].quantize(Decimal("0.01"))
            for item in entries.values("currency").annotate(total=Sum("amount"))
        },
    )
