from django.test import TestCase
from modules.billing.models import BillingEntry

from .base import StudioFixture, key


class BillingTests(StudioFixture, TestCase):
    def setUp(self) -> None:
        super().setUp()
        self.student_url = f"/api/v2/students/{self.student.pk}"
        self.rate = {"currency": "EUR", "price": "25.50", "expected_version": None}
        self.entry = {"kind": "payment", "lessons": 3, "amount": "76.50", "expected_version": 0}
        self.assertEqual(self.owner.put(self.student_url + "/rate", self.rate, **key()).status_code, 200)

    def test_exact_amounts_and_scoped_access(self) -> None:
        for actor in [self.pupil, self.other, self.support]:
            self.assertEqual(actor.get(self.student_url + "/ledger").status_code, 403)
            self.assertEqual(actor.get("/api/v2/billing").status_code, 403)
        target = self.student_url + "/entries"
        for value in (0.25, "1.011", "-1.00", "0.00"):
            self.assertEqual(
                self.owner.post(target, {**self.entry, "amount": value}, **key()).status_code, 422
            )
        payment = key()
        first = self.owner.post(target, self.entry, **payment)
        self.assertEqual(first.status_code, 201, first.content)
        self.assertEqual(first.json(), self.owner.post(target, self.entry, **payment).json())
        self.assertEqual(
            self.owner.post(target, {**self.entry, "lessons": 4}, **payment).status_code, 409
        )
        updated = {**self.rate, "currency": "RUB", "expected_version": 1}
        self.assertEqual(self.owner.put(self.student_url + "/rate", updated, **key()).status_code, 200)
        self.assertEqual(
            self.owner.post(target, {**self.entry, "expected_version": 2}, **key()).status_code, 201
        )
        self.assertEqual(
            self.owner.get("/api/v2/billing").json()["income"], {"EUR": "76.50", "RUB": "76.50"}
        )
        self.assertEqual(self.owner.get(self.student_url + "/ledger").json()["balance"], 6)

    def test_completed_cancelled_deleted_restored(self) -> None:
        for version, status in enumerate(("completed", "cancelled", "completed")):
            data = {"expected_version": version, "status": status}
            response = self.owner.patch(self.base, data, **key())
            self.assertEqual(response.status_code, 200, response.content)
            self.assertEqual(self.owner.patch(self.base, data, **key()).status_code, 409)
            self.assertEqual(BillingEntry.objects.count(), version + 1)
        self.assertEqual(self.owner.delete(self.base + "?expected_version=3").status_code, 204)
        command = key()
        for _ in range(2):
            self.assertEqual(
                self.owner.post(self.base + "/restore", {"expected_version": 4}, **command).status_code,
                200,
            )
        ledger = self.owner.get(self.student_url + "/ledger").json()
        self.assertEqual([x["lessons"] for x in ledger["items"]], [-1, 1, -1, 1, -1])
        self.assertEqual(ledger["balance"], -1)

    def test_notices_authorized_on_every_read(self) -> None:
        url = "/api/v2/notifications"
        owner = self.owner.get(url).json()["items"]
        self.assertEqual({row["kind"] for row in owner}, {"upcoming", "balance"})
        self.assertEqual(self.support.get(url).status_code, 403)
        self.assertEqual(self.other.get(url).json()["items"], [])
        notices = self.pupil.get("/api/v2/home").json()
        self.assertEqual(notices["unread"], 1)
        read = {"keys": [notices["notifications"][0]["key"]]}
        self.assertEqual(self.owner.post(url + "/read", read, **key()).status_code, 404)
        self.assertEqual(self.pupil.post(url + "/read", read, **key()).status_code, 200)
        self.assertTrue(self.pupil.get(url).json()["items"][0]["read"])
        self.lesson.material.published = False
        self.lesson.material.save()
        self.assertEqual(self.pupil.get(url).json()["items"], [])
        self.assertEqual(self.pupil.post(url + "/read", read, **key()).status_code, 404)
