from datetime import date
from unittest import skipUnless

from django.db import IntegrityError, connection, transaction
from django.test import Client, TestCase
from modules.content.public import BlockRevision, add_block
from modules.practice.public import Attempt, issue_homework

from .base import StudioFixture, key


class HomeworkEvents(StudioFixture, TestCase):
    def setUp(self) -> None:
        super().setUp()
        block = add_block(self.lesson.material, None, kind="gap", prompt="We ___", answer_key=["are"])
        self.work = issue_homework(self.lesson.pk, block)
        self.path = f"/api/v2/assignments/{self.work.pk}/attempts"
        self.payload = {"answer": {"type": "text", "value": "are"}, "expected_version": 0}

    def notices(self, client: Client) -> set[str]:
        return {n["kind"] for n in client.get("/api/v2/notifications").json()["items"]}

    def notice(self, client: Client, kind: str) -> tuple[str, bool]:
        rows = client.get("/api/v2/notifications").json()["items"]
        row = next(item for item in rows if item["kind"] == kind)
        return row["key"], row["read"]

    def read(self, client: Client, kind: str) -> str:
        identity, seen = self.notice(client, kind)
        self.assertFalse(seen)
        result = client.post("/api/v2/notifications/read", {"keys": [identity]}, **key())
        self.assertEqual(result.status_code, 200)
        return identity

    def test_only_new_submissions_and_decisions_reset_read_state(self) -> None:
        self.assertEqual(self.pupil.post(self.path, self.payload, **key()).status_code, 201)
        submitted = self.read(self.owner, "submitted")
        self.work.refresh_from_db()
        self.work.due = date(2037, 1, 21)
        self.work.version += 1
        self.work.save(update_fields=["due", "version"])
        self.assertEqual(self.notice(self.owner, "submitted"), (submitted, True))
        review = self.owner.post(
            f"/api/v2/attempts/{Attempt.objects.get().pk}/feedback",
            {"expected_version": 2, "kind": "returned", "body": "One more try"},
            **key(),
        )
        self.assertEqual(review.status_code, 201, review.content)
        returned = self.read(self.pupil, "returned")
        edit = self.pupil.put(
            f"/api/v2/assignments/{self.work.pk}/draft",
            {**self.payload, "expected_version": 3},
            **key(),
        )
        self.assertEqual(edit.status_code, 200, edit.content)
        self.assertEqual(self.notice(self.pupil, "returned"), (returned, True))
        retry = self.pupil.post(self.path, {**self.payload, "expected_version": 4}, **key())
        self.assertEqual(retry.status_code, 201, retry.content)
        self.assertNotEqual(self.read(self.owner, "submitted"), submitted)

    def test_submit_review_and_hide(self) -> None:
        self.assertIn("homework", self.notices(self.pupil))
        self.assertNotIn("submitted", self.notices(self.owner))
        response = self.pupil.post(self.path, self.payload, **key())
        self.assertEqual(response.status_code, 201, response.content)
        self.assertIn("submitted", self.notices(self.owner))
        self.assertNotIn("submitted", self.notices(self.pupil))
        self.assertEqual(self.notices(self.other), set())
        review = self.owner.post(
            f"/api/v2/attempts/{Attempt.objects.get().pk}/feedback",
            {"expected_version": 1, "kind": "accepted", "body": "Good"},
            **key(),
        )
        self.assertEqual(review.status_code, 201, review.content)
        self.assertIn("accepted", self.notices(self.pupil))
        self.assertNotIn("submitted", self.notices(self.owner))
        self.lesson.material.published = False
        self.lesson.material.save()
        self.assertEqual(self.notices(self.pupil), set())

    @skipUnless(connection.vendor == "postgresql", "Database-level history protection")
    def test_immutable_revision_and_submission(self) -> None:
        self.assertEqual(self.pupil.post(self.path, self.payload, **key()).status_code, 201)
        with self.assertRaises(IntegrityError), transaction.atomic():
            Attempt.objects.all().update(correct=False)
        with self.assertRaises(IntegrityError), transaction.atomic():
            BlockRevision.objects.all().update(prompt="changed")
        with self.assertRaises(IntegrityError), transaction.atomic():
            Attempt.objects.all().delete()
        self.assertTrue(Attempt.objects.get().correct)
