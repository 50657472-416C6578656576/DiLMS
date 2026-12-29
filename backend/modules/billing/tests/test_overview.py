from datetime import UTC, datetime, timedelta
from decimal import Decimal
from unittest.mock import patch

from django.test import Client, TestCase
from django.utils import timezone
from tests.base import StudioFixture, key

from modules.identity.public import Student, Studio

from ..models import BillingAccount, BillingEntry

OVERVIEW = "/api/v2/billing?overview=true&month=2031-02"


class BillingOverviewTests(StudioFixture, TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.url = f"/api/v2/students/{self.student.pk}"
        self.rate = {"price": "25.50", "currency": "EUR", "expected_version": None}
        self.payment = {"kind": "payment", "amount": "25.50", "lessons": 1, "expected_version": 0}

    def test_only_teacher_can_read_rates_balances_and_income(self) -> None:
        self.owner.put(self.url + "/rate", self.rate, **key())
        self.owner.post(self.url + "/entries", self.payment, **key())
        self.assertEqual(Client().get(OVERVIEW).status_code, 401)
        for actor in (self.pupil, self.other, self.support):
            for url in (OVERVIEW, self.url + "/ledger"):
                with self.subTest(actor=actor, url=url):
                    response = actor.get(url)
                    self.assertEqual(response.status_code, 403)
                    self.assertNotIn("accounts", response.json())
                    self.assertNotIn("income", response.json())
                    self.assertNotIn("items", response.json())
                    self.assertNotIn("balance", response.json())

    def test_studio_month_uses_historical_currencies_and_current_active_balances(self) -> None:
        Studio.objects.update(timezone="Europe/Moscow")
        first = datetime(2031, 1, 31, 21, tzinfo=UTC)
        end = datetime(2031, 2, 28, 21, tzinfo=UTC)
        archived = Student.objects.create(name="Архив", archived=True, archived_at=timezone.now())
        past = BillingAccount.objects.create(student=archived, price=Decimal("3.00"), currency="USD")
        current = BillingAccount.objects.create(
            student=self.student, price=Decimal("9.50"), currency="EUR"
        )
        for account, stamp, currency, amount, lessons in (
            (current, first - timedelta(seconds=1), "EUR", "15.00", 2),
            (current, first, "USD", "0.10", 1),
            (past, first, "USD", "0.20", 1),
            (current, end - timedelta(seconds=1), "EUR", "9.50", 1),
            (current, end, "EUR", "9.50", 1),
            (current, end, "EUR", "0.00", -6),
        ):
            with patch("django.utils.timezone.now", return_value=stamp):
                BillingEntry.objects.create(
                    account=account,
                    legacy=True,
                    kind="adjustment" if amount == "0.00" else "payment",
                    price=account.price,
                    currency=currency,
                    lessons=lessons,
                    amount=Decimal(amount),
                    note="Не входит в сводку",
                )
        data = self.owner.get(OVERVIEW).json()
        self.assertEqual(data["month"], "2031-02")
        self.assertEqual(data["income"], {"USD": "0.30", "EUR": "9.50"})
        other = Student.objects.get(name="Алексей")
        self.assertEqual(
            data["accounts"],
            [
                {
                    "student_id": other.pk,
                    "name": other.name,
                    "price": None,
                    "currency": None,
                    "balance": 0,
                },
                {
                    "student_id": self.student.pk,
                    "name": self.student.name,
                    "price": "9.50",
                    "currency": "EUR",
                    "balance": -1,
                },
            ],
        )
        self.assertEqual(self.owner.get("/api/v2/billing?month=2031-02").json()["accounts"], [])
        self.assertEqual(self.owner.get("/api/v2/billing?overview=true&month=2031-13").status_code, 422)

    def test_ledger_tracks_lesson_removal_and_restoration(self) -> None:
        self.owner.put(self.url + "/rate", self.rate, **key())
        self.owner.patch(self.base, {"expected_version": 0, "status": "completed"}, **key())
        ledger = self.url + "/ledger"
        movement = self.owner.get(ledger).json()["items"][0]
        self.assertEqual(movement["lesson_id"], self.lesson.pk)
        self.assertFalse(movement["lesson_deleted"])
        self.assertEqual(self.owner.delete(self.base + "?expected_version=1").status_code, 204)
        self.assertEqual(
            [x["lesson_deleted"] for x in self.owner.get(ledger).json()["items"]], [True, True]
        )
        self.owner.post(self.base + "/restore", {"expected_version": 2}, **key())
        self.assertEqual(
            [x["lesson_deleted"] for x in self.owner.get(ledger).json()["items"]], [False] * 3
        )

    def test_missing_rate_and_retries_of_identical_rates(self) -> None:
        missing = self.owner.post(self.url + "/entries", self.payment, **key())
        self.assertEqual(missing.status_code, 409)
        self.assertEqual(missing.json()["code"], "billing.rate_required")
        url = self.url + "/rate"
        for _ in range(2):
            self.assertEqual(self.owner.put(url, self.rate, **key()).json()["version"], 0)
        self.assertEqual(self.owner.post(self.url + "/entries", self.payment, **key()).status_code, 201)
        self.assertEqual(self.owner.put(url, self.rate, **key()).json()["version"], 1)
        change = {**self.rate, "price": "35.00", "expected_version": 1}
        for _ in range(2):
            self.assertEqual(self.owner.put(url, change, **key()).json()["version"], 2)
        self.assertEqual(self.owner.put(url, self.rate, **key()).status_code, 409)
        self.assertEqual(self.owner.get(self.url + "/ledger").json()["balance"], 1)
