from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, datetime, timedelta
from threading import Barrier
from uuid import uuid4

from django.contrib.auth.models import User
from django.db import connections
from django.test import Client, TestCase, TransactionTestCase, skipUnlessDBFeature

from studio.billing import lesson_status_changed, reminders
from studio.billing_models import BillingAccount, BillingEntry
from studio.models import Lesson, Student, Studio, SupportAdmin


def payment(revision=1, **fields):
    return {
        "request_id": str(uuid4()),
        "revision": revision,
        "lessons": 3,
        "amount": "270.50",
        "note": "Скидка за пакет",
    } | fields


class BillingTests(TestCase):
    def setUp(self):
        teacher, self.pupil, self.other, self.support = [
            User.objects.create_user(username=name) for name in ("teacher", "first", "second", "support")
        ]
        Studio.objects.create(owner=teacher, name="Test", teacher="Teacher", timezone="Asia/Shanghai")
        SupportAdmin.objects.create(user=self.support)
        self.student, self.another = [
            Student.objects.create(user=user, name=user.username, timezone="UTC")
            for user in (self.pupil, self.other)
        ]
        self.client.force_login(teacher)
        self.path = f"/api/billing/{self.student.pk}/"
        self.month = "/api/billing/month/2037-01/"
        self.rate = {"price": "95,50", "currency": "rub", "revision": 0}
        self.fields = {
            "source_timezone": "Asia/Shanghai",
            "student": self.student.pk,
            "title": "Урок",
            "date": "2037-01-15",
            "time": "12:00",
            "duration": 60,
            "request_id": str(uuid4()),
            "status": "completed",
        }

    def post(self, action, data, status=200):
        path = "/api/lesson/" if action == "lesson" else f"{self.path}{action}/"
        response = self.client.post(path, data, content_type="application/json")
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def test_replay_after_moving_or_cancelling_a_completed_lesson(self):
        self.post("rate", self.rate)
        self.post("lesson", {k: v for k, v in self.fields.items() if k != "request_id"}, 400)
        lid = self.post("lesson", self.fields)["created_id"]
        self.post("lesson", self.fields | {"id": lid, "time": "17:00", "revision": 0})
        self.post("lesson", self.fields, 409)
        self.assertEqual(self.client.get(self.path).json()["balance"], -1)
        self.post("lesson", self.fields | {"id": lid, "status": "cancelled", "revision": 1})
        self.post("lesson", self.fields, 409)
        self.assertEqual(self.client.get(self.path).json()["balance"], 0)
        self.assertEqual(Lesson.objects.count(), 1)

    def test_only_teacher_can_read_or_write(self):
        self.post("rate", self.rate)
        entry = payment(lessons=1)
        self.post("payment", entry)
        lesson_id = self.post("lesson", self.fields)["created_id"]
        for user in (self.pupil, self.other, self.support, None):
            with self.subTest(user=user):
                client = Client()
                if user:
                    client.force_login(user)
                status = 403 if user else 401
                for url in (self.path, self.month):
                    response = client.get(url)
                    self.assertEqual(response.status_code, status)
                    self.assertEqual(set(response.json()), {"error"})
                for action in ("rate", "payment", "adjustment"):
                    response = client.post(
                        self.path + action + "/", entry, content_type="application/json"
                    )
                    self.assertEqual(response.status_code, status)
                    self.assertEqual(set(response.json()), {"error"})
                state = client.get("/api/state/").json()
                self.assertNotIn("billing_reminders", state)
                self.assertNotIn(entry["note"], str(state))
                self.assertNotIn("RUB", str(state))
        client = Client()
        client.force_login(self.pupil)
        for room in (
            client.get(f"/api/room/{lesson_id}/"),
            self.client.get(f"/api/preview/{lesson_id}/"),
        ):
            self.assertEqual(room.status_code, 200)
            self.assertNotIn("RUB", str(room.json()))
            self.assertNotIn(entry["note"], str(room.json()))
        self.assertEqual(BillingEntry.objects.count(), 2)

    def test_unconfigured_completed_lessons_are_not_billed_or_refunded_retroactively(self):
        lid = self.post("lesson", self.fields)["created_id"]
        self.assertEqual(reminders(), [])
        self.post("payment", payment(), 409)
        self.post("rate", self.rate)
        self.post("lesson", self.fields | {"id": lid, "revision": 0})
        self.post("lesson", self.fields | {"id": lid, "revision": 1, "status": "cancelled"})
        self.assertFalse(BillingEntry.objects.exists())
        self.post("lesson", self.fields | {"id": lid, "revision": 2})
        self.assertEqual(self.client.get(self.path).json()["balance"], -1)

    def test_completion_retries_undo_and_recompletion_keep_the_actual_rates(self):
        self.post("rate", self.rate)
        lid = self.post("lesson", self.fields)["created_id"]
        lesson_status_changed(Lesson.objects.get(pk=lid), None)
        self.assertEqual(reminders(), [{"student": self.student.pk, "revision": 2, "balance": -1}])
        completed = self.fields | {"id": lid, "revision": 0}
        self.post("lesson", completed)
        self.post("lesson", completed, 409)
        self.post("rate", {"price": "10", "currency": "USD", "revision": 2})
        for revision, status in enumerate(["cancelled", "missed", "planned", "completed"], 1):
            self.post("lesson", completed | {"revision": revision, "status": status})
        journal = self.client.get(self.path).json()
        self.assertEqual(journal["balance"], -1)
        self.assertEqual(
            [(e["kind"], e["lessons"], e["price"], e["currency"]) for e in journal["entries"]],
            [
                ("charge", -1, "10.00", "USD"),
                ("restore", 1, "95.50", "RUB"),
                ("charge", -1, "95.50", "RUB"),
            ],
        )

    def test_retries_and_stale_tabs_do_not_overwrite_rate_or_apply_amount_twice(self):
        rate = self.post("rate", self.rate)
        self.assertEqual(rate, self.post("rate", self.rate))
        self.assertEqual(rate["currency"], "RUB")
        entry = payment()
        self.assertEqual(self.post("payment", entry)["balance"], 3)
        self.assertEqual(reminders(), [])
        self.post("rate", self.rate | {"price": "1"}, 409)
        self.post("payment", entry | {"lessons": 4}, 409)
        self.post("payment", payment(), 409)
        other_path = f"/api/billing/{self.another.pk}/"
        self.client.post(other_path + "rate/", self.rate, content_type="application/json")
        replay = self.client.post(other_path + "payment/", entry, content_type="application/json")
        self.assertEqual(replay.status_code, 409)
        for revision, lessons, expected in [(2, -4, -1), (3, 2, 1)]:
            adjustment = {
                "request_id": str(uuid4()),
                "revision": revision,
                "lessons": lessons,
                "note": "",
            }
            for _ in range(2):
                self.assertEqual(self.post("adjustment", adjustment)["balance"], expected)
        self.assertEqual(self.post("payment", entry)["balance"], 1)
        self.assertEqual(BillingEntry.objects.count(), 3)
        self.assertEqual({row["balance"] for row in reminders()}, {0, 1})

    def test_month_uses_local_receipt_time_actual_amount_and_original_currency_even_after_archive(self):
        self.post("rate", self.rate)
        start = datetime(2036, 12, 31, 16, tzinfo=UTC)
        end = start + timedelta(days=31)
        for revision, instant in enumerate([start - timedelta(seconds=1), start, start, end], 1):
            entry = self.post("payment", payment(revision))
            BillingEntry.objects.filter(pk=entry["entries"][0]["id"]).update(created=instant)
        self.post("rate", {"price": "10", "currency": "USD", "revision": 5})
        entry = self.post("payment", payment(6, lessons=1, amount="10.01"))
        BillingEntry.objects.filter(pk=entry["entries"][0]["id"]).update(
            created=end - timedelta(seconds=1)
        )
        self.post("adjustment", {"revision": 7, "request_id": str(uuid4()), "note": "", "lessons": -12})
        self.assertEqual(reminders()[0]["balance"], 1)
        self.student.archived = True
        self.student.save()
        self.assertEqual(reminders(), [])
        self.post("payment", payment(8), 404)
        self.assertEqual(self.client.get(self.path).json()["balance"], 1)
        report = self.client.get(self.month).json()
        self.assertEqual(report["accounts"], [])
        self.assertEqual(report["income"], {"RUB": "541.00", "USD": "10.01"})

    def test_validates_money_lesson_counts_and_immutable_fields(self):
        for value in ("0", "-1", "1.999", "NaN", "1e2", "100000000", 12.5, True):
            self.post("rate", self.rate | {"price": value}, 400)
        for currency in ("₽", "руб", "US", "EU1"):
            self.post("rate", self.rate | {"currency": currency}, 400)
        self.post("rate", self.rate)
        for lessons in (0, -1, "2.5", True, 1000):
            self.post("payment", payment(lessons=lessons), 400)
        for amount in ("1.233", "0", "NaN", "-1", "100000000000"):
            self.post("payment", payment(amount=amount), 400)
        self.post("payment", payment(currency="USD"), 400)
        self.post("adjustment", payment(), 400)
        self.post(
            "adjustment", {"revision": 1, "request_id": str(uuid4()), "note": "", "lessons": 0}, 400
        )
        self.assertFalse(BillingEntry.objects.exists())


@skipUnlessDBFeature("has_select_for_update")
class ConcurrentBillingTests(TransactionTestCase):
    def test_payment_retry_in_two_connections_is_recorded_once(self):
        teacher = User.objects.create_user(username="teacher")
        Studio.objects.create(owner=teacher, name="Test", teacher="Teacher", timezone="UTC")
        student = Student.objects.create(name="Pupil", timezone="UTC")
        BillingAccount.objects.create(student=student, currency="USD", price="100")
        clients = [Client(), Client()]
        for client in clients:
            client.force_login(teacher)
        body = payment()
        ready = Barrier(2, timeout=10)

        def submit(client):
            try:
                ready.wait()
                return client.post(
                    f"/api/billing/{student.pk}/payment/", body, content_type="application/json"
                )
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(submit, clients))
        self.assertEqual([res.status_code for res in responses], [200, 200])
        self.assertEqual([res.json()["balance"] for res in responses], [3, 3])
        self.assertEqual(BillingEntry.objects.count(), 1)
