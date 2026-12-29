from datetime import date, timedelta
from uuid import uuid4

from django.contrib.auth.models import User
from django.db import connection
from django.test import Client, TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from modules.content.public import Block, MaterialNote, add_block, create_material
from modules.identity.public import Student, StudentNote, Studio, SupportAdmin
from modules.planning.public import Lesson

from ..issuance import issue_homework
from ..models import AnswerDraft, Assignment, Attempt

QUEUE = "/api/v2/review-queue"


class ReviewQueueTests(TestCase):
    def setUp(self) -> None:
        self.teacher = User.objects.create_user(username="teacher")
        Studio.objects.create(owner=self.teacher)
        self.client.force_login(self.teacher)
        self.pupil = User.objects.create_user(username="pupil")
        self.other = User.objects.create_user(username="other")
        self.next_start = timezone.now()
        self.first = self.meeting(Student.objects.create(name="Sam", user=self.pupil))
        self.second = self.meeting(Student.objects.create(name="Jo", user=self.other))

    def meeting(self, student: Student, title: str = "Lesson") -> Lesson:
        material = create_material(student.pk, title, published=True)
        self.next_start += timedelta(days=1)
        return Lesson.objects.create(student=student, material=material, start=self.next_start)

    def work(
        self,
        lesson: Lesson,
        status: str = "submitted",
        *,
        due: date | None = None,
        priority: bool = False,
    ) -> Assignment:
        block = add_block(
            lesson.material,
            self.teacher.pk,
            kind="gap" if status == "incorrect" else "open",
            prompt="A question",
            answer_key=["private key"] if status == "incorrect" else [],
            hint="private hint",
        )
        work = issue_homework(lesson.pk, block, due)
        work.status, work.priority = status, priority
        work.save(update_fields=["status", "priority"])
        return work

    def test_own_pupil_other_pupil_and_support_cannot_read_the_queue(self) -> None:
        self.work(self.first)
        support = User.objects.create_user(username="support", is_staff=True, is_superuser=True)
        SupportAdmin.objects.create(user=support)
        client = Client()
        self.assertEqual(client.get(QUEUE).status_code, 401)
        for user in (self.pupil, self.other, support):
            with self.subTest(user=user.username):
                client.force_login(user)
                response = client.get(QUEUE)
                self.assertEqual(response.status_code, 403)
                self.assertNotIn("items", response.json())
                self.assertNotIn("total", response.json())
                filtered = client.get(QUEUE, {"student_id": self.first.student_id})
                self.assertEqual(filtered.status_code, 403)

    def test_student_filter_limits_items_totals_and_cursor_scope(self) -> None:
        self.work(self.first)
        self.work(self.second)
        self.work(self.first, "incorrect", priority=True)
        hidden = self.work(self.first)
        Block.objects.filter(pk=hidden.block_id).update(visible=False)
        all_items = self.client.get(QUEUE).json()["items"]
        expected = [item for item in all_items if item["student_id"] == self.first.student_id]
        self.assertEqual(len(expected), 2)
        selected = {"student_id": self.first.student_id, "limit": 1}
        first = self.client.get(QUEUE, selected).json()
        cursor = first["next_cursor"]
        self.assertTrue(cursor)
        second = self.client.get(QUEUE, selected | {"cursor": cursor}).json()
        self.assertEqual(first["total"], 2)
        self.assertEqual(second["total"], 2)
        self.assertEqual(first["items"] + second["items"], expected)
        self.assertIsNone(second["next_cursor"])
        global_cursor = self.client.get(QUEUE, {"limit": 1}).json()["next_cursor"]
        for query in (
            {"cursor": cursor},
            {"cursor": cursor, "student_id": self.second.student_id},
            selected | {"cursor": global_cursor},
        ):
            with self.subTest(query=query):
                self.assertEqual(self.client.get(QUEUE, query).status_code, 422)

    def test_student_filter_requires_a_valid_active_profile(self) -> None:
        for invalid in (0, -1, "bad", 9007199254740992):
            with self.subTest(student_id=invalid):
                self.assertEqual(self.client.get(QUEUE, {"student_id": invalid}).status_code, 422)
        Student.objects.filter(pk=self.first.student_id).update(
            archived=True, archived_at=timezone.now()
        )
        for unavailable in (self.first.student_id, self.second.student_id + 1):
            with self.subTest(student_id=unavailable):
                self.assertEqual(self.client.get(QUEUE, {"student_id": unavailable}).status_code, 404)

    def test_live_submission_links_to_room_and_disappears_after_review(self) -> None:
        work = self.work(self.first, "draft", due=date(2031, 5, 6))
        pupil = Client()
        pupil.force_login(self.pupil)
        submitted = pupil.post(
            f"/api/v2/assignments/{work.pk}/attempts",
            {"expected_version": 0, "answer": {"type": "text", "value": "private submission"}},
            content_type="application/json",
            headers={"Idempotency-Key": str(uuid4())},
        )
        self.assertEqual(submitted.status_code, 201, submitted.content)
        MaterialNote.objects.create(
            material=self.first.material, field="private_note", body="lesson note"
        )
        StudentNote.objects.create(
            student=self.first.student, field="notes", body="student note", author=self.teacher
        )
        item = {
            "id": work.pk,
            "student_id": self.first.student_id,
            "student_name": "Sam",
            "lesson_id": self.first.pk,
            "lesson_title": self.first.material.title,
            "block_id": work.block_id,
            "prompt": "A question",
            "mode": "homework",
            "priority": False,
            "skill": "",
            "assisted": False,
            "warmup": False,
            "reinforcing": False,
            "status": "submitted",
            "due": "2031-05-06",
        }
        response = self.client.get(QUEUE)
        self.assertEqual(response.json(), {"items": [item], "total": 1, "next_cursor": None})
        room = self.client.get(f"/api/v2/lessons/{item['lesson_id']}/room").json()
        block = next(b for b in room["blocks"] if b["id"] == item["block_id"])
        self.assertEqual(block["assignment"]["id"], item["id"])
        reviewed = self.client.post(
            f"/api/v2/attempts/{submitted.json()['id']}/feedback",
            {"kind": "accepted", "expected_version": submitted.json()["version"]},
            content_type="application/json",
            headers={"Idempotency-Key": str(uuid4())},
        )
        self.assertEqual(reviewed.status_code, 201, reviewed.content)
        self.assertEqual(self.client.get(QUEUE).json(), {"items": [], "total": 0, "next_cursor": None})

    def test_only_current_released_homework_with_active_student_and_lesson(self) -> None:
        for status in ("draft", "correct", "accepted", "returned"):
            self.work(self.first, status)
        for change in (
            {"mode": "classwork"},
            {"retired_at": timezone.now()},
            {"released": False},
        ):
            Assignment.objects.filter(pk=self.work(self.first).pk).update(**change)
        # Simulate an inconsistent legacy link only until the assertion, before deferred FK checks.
        inconsistent = Assignment.objects.filter(pk=self.work(self.first).pk)
        inconsistent.update(lesson=self.second)
        for block_change in ({"archived": True}, {"visible": False}, {"current_revision": None}):
            Block.objects.filter(pk=self.work(self.first).block_id).update(**block_change)
        self.work(self.second, "incorrect")
        Student.objects.filter(pk=self.second.student_id).update(
            archived=True, archived_at=timezone.now()
        )
        hidden = self.meeting(self.first.student)
        self.work(hidden)
        hidden.material.published = False
        hidden.material.save(update_fields=["published"])
        deleted = self.meeting(self.first.student)
        self.work(deleted)
        deleted.deleted_at = timezone.now()
        deleted.save(update_fields=["deleted_at"])
        self.assertEqual(self.client.get(QUEUE).json(), {"items": [], "total": 0, "next_cursor": None})
        inconsistent.update(lesson=deleted)
        self.assertEqual(self.client.get(QUEUE).json()["total"], 0)
        inconsistent.update(lesson=self.first)

    def test_import_and_trashed_lesson_use_the_first_surviving_meeting(self) -> None:
        linked = self.work(self.first)
        imported = self.work(self.first, "incorrect")
        Assignment.objects.filter(pk=imported.pk).update(lesson=None)
        earlier = Lesson.objects.create(
            student=self.first.student,
            material=self.first.material,
            start=self.first.start - timedelta(days=1),
        )
        items = self.client.get(QUEUE).json()["items"]
        self.assertEqual(
            [(item["id"], item["lesson_id"]) for item in items],
            [(linked.pk, self.first.pk), (imported.pk, earlier.pk)],
        )
        Lesson.objects.filter(pk=self.first.pk).update(deleted_at=timezone.now())
        page = self.client.get(QUEUE).json()
        self.assertEqual(page["total"], 2)
        self.assertEqual(page["items"], [items[0] | {"lesson_id": earlier.pk}, items[1]])
        Lesson.objects.filter(pk=earlier.pk).update(deleted_at=timezone.now())
        self.assertEqual(self.client.get(QUEUE).json()["total"], 0)

    def test_v1_priority_due_and_id_order_across_pages(self) -> None:
        undated = self.work(self.first)
        late = self.work(self.first, due=date(2031, 7, 1), priority=True)
        early = self.work(self.second, due=date(2031, 5, 1))
        tied = self.work(self.first, "incorrect", due=date(2031, 5, 1))
        priority = self.work(self.second, "incorrect", priority=True)
        first = self.client.get(QUEUE, {"limit": 2}).json()
        self.assertTrue(first["next_cursor"])
        second = self.client.get(QUEUE, {"limit": 2, "cursor": first["next_cursor"]}).json()
        self.assertTrue(second["next_cursor"])
        last = self.client.get(QUEUE, {"limit": 2, "cursor": second["next_cursor"]}).json()
        self.assertIsNone(last["next_cursor"])
        for result in (first, second, last):
            self.assertEqual(result["total"], 5)
        items = first["items"] + second["items"] + last["items"]
        self.assertEqual(
            [item["id"] for item in items], [priority.pk, early.pk, tied.pk, late.pk, undated.pk]
        )
        self.assertEqual(items[0]["student_name"], "Jo")
        self.assertTrue(items[0]["priority"])
        self.assertFalse(items[1]["priority"])
        self.assertEqual(items[0]["status"], "incorrect")
        self.assertIsNone(items[0]["due"])
        self.assertEqual(self.client.get(QUEUE).json()["items"], items)

    def test_pagination_rejects_other_scopes_and_invalid_limits(self) -> None:
        self.work(self.first)
        self.work(self.first)
        path = f"/api/v2/students/{self.first.student_id}/assignments"
        foreign = self.client.get(path, {"limit": 1}).json()["next_cursor"]
        self.assertTrue(foreign)
        for query in ({"cursor": "broken"}, {"cursor": foreign}, {"limit": 0}, {"limit": 101}):
            with self.subTest(query=query):
                self.assertEqual(self.client.get(QUEUE, query).status_code, 422)

    def test_overview_filters_all_pupils_without_exposing_attempts(self) -> None:
        warm = self.work(self.first, "correct")
        warm.block.warmup = True
        warm.block.save()
        self.work(self.second)
        self.assertEqual(self.client.get(QUEUE).json()["total"], 1)
        self.assertEqual(self.client.get(QUEUE, {"view": "homework"}).json()["total"], 2)
        (item,) = self.client.get(QUEUE, {"view": "warmup"}).json()["items"]
        self.assertEqual(item["block_id"], warm.block_id)
        self.assertEqual(item["status"], "correct")
        self.assertNotIn("attempts", item)
        self.assertEqual(
            self.client.get(QUEUE, {"view": "warmup", "student_id": str(self.second.student_id)}).json()[
                "total"
            ],
            0,
        )
        client = Client()
        client.force_login(self.pupil)
        for view in ("homework", "warmup"):
            self.assertEqual(client.get(QUEUE, {"view": view}).status_code, 403)
        after = self.client.get(QUEUE, {"view": "homework", "limit": "1"}).json()["next_cursor"]
        self.assertEqual(self.client.get(QUEUE, {"view": "warmup", "cursor": after}).status_code, 422)

    def test_unpublished_warmup_with_no_assignment_still_opens_the_teacher_lesson(self) -> None:
        block = add_block(
            self.first.material,
            self.teacher.pk,
            kind="gap",
            prompt="Warmup",
            answer_key=["hidden"],
            warmup=True,
        )
        response = self.client.get(QUEUE, {"view": "warmup"})
        (item,) = response.json()["items"]
        self.assertEqual(item["lesson_id"], self.first.pk)
        self.assertEqual(item["block_id"], block.pk)
        self.assertTrue(item["warmup"])
        self.assertEqual(item["status"], "planned")
        self.assertNotIn("hidden", response.content.decode())

    def test_queue_explains_assistance_without_exposing_the_hint(self) -> None:
        work = self.work(self.first, "incorrect")
        work.hint_released, work.skill = True, "Speaking"
        work.save()
        response = self.client.get(QUEUE)
        (item,) = response.json()["items"]
        self.assertTrue(item["assisted"])
        self.assertEqual(item["skill"], "Speaking")
        self.assertNotIn("private hint", response.content.decode())

    def test_query_cost_is_constant_and_does_not_read_answers_or_keys(self) -> None:
        work = self.work(self.first, "incorrect")
        Attempt.objects.create(
            assignment=work, number=1, answer={"type": "text", "value": "private attempt"}, correct=False
        )
        AnswerDraft.objects.create(assignment=work, answer={"type": "text", "value": "private draft"})
        with CaptureQueriesContext(connection) as small:
            response = self.client.get(QUEUE)
        self.assertEqual(response.json()["total"], 1)
        self.assertNotIn("private", response.content.decode())
        titles = [f"Lesson {i}" for i in range(12)]
        for title in titles:
            self.work(self.meeting(self.second.student, title))
        with CaptureQueriesContext(connection) as large:
            response = self.client.get(QUEUE)
        self.assertEqual(
            [item["lesson_title"] for item in response.json()["items"]], ["Lesson", *titles]
        )
        self.assertEqual(len(small), len(large))
        sql = " ".join(query["sql"] for query in large)
        for private in (
            "practice_attempt",
            "practice_answerdraft",
            "answer_key",
            "student_note",
            "materialnote",
        ):
            self.assertNotIn(private, sql)
