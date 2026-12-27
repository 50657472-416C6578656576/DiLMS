from uuid import uuid4

from django.contrib.auth.models import User
from django.db import connection
from django.test import TestCase
from django.test.utils import CaptureQueriesContext
from django.utils import timezone

from modules.content.public import add_block, create_material
from modules.identity.public import Student, Studio
from modules.planning.public import Lesson

from ..issuance import issue_homework
from ..models import Attempt


class RoomQueryBudget(TestCase):
    def setUp(self) -> None:
        self.owner = User.objects.create_user(username="teacher")
        Studio.objects.create(owner=self.owner)
        learner = User.objects.create_user(username="student")
        student = Student.objects.create(name="Synthetic", user=learner)
        self.client.force_login(learner)
        self.material = create_material(student.pk, "Lesson", published=True)
        self.lesson = Lesson.objects.create(
            student=student, material=self.material, start=timezone.now()
        )

    def exercise(self) -> int:
        block = add_block(
            self.material, self.owner.pk, kind="gap", prompt="Use the ___", answer_key=["word"]
        )
        work = issue_homework(self.lesson.pk, block)
        Attempt.objects.bulk_create(
            [
                Attempt(
                    assignment=work,
                    step=0,
                    number=n,
                    answer={"type": "text", "value": "test"},
                    correct=False,
                )
                for n in [1, 2, 3]
            ]
        )
        return work.pk

    def snapshot(self, size: int) -> int:
        with CaptureQueriesContext(connection) as queries:
            room = self.client.get(f"/api/v2/lessons/{self.lesson.pk}/room")
        self.assertEqual(room.status_code, 200)
        self.assertEqual(len(room.json()["blocks"]), size)
        for block in room.json()["blocks"]:
            attempts = block["assignment"]["attempts"]
            self.assertEqual([a["number"] for a in attempts], [3])
        return len(queries)

    def save(self, assignment_id: int, version: int) -> tuple[int, int]:
        with CaptureQueriesContext(connection) as queries:
            result = self.client.put(
                f"/api/v2/assignments/{assignment_id}/draft",
                {"expected_version": version, "answer": {"type": "text", "value": "word"}},
                content_type="application/json",
                headers={"Idempotency-Key": str(uuid4())},
            )
        self.assertEqual(result.status_code, 200, result.content)
        self.assertEqual(set(result.json()), {"assignment_id", "version", "status"})
        self.assertFalse(any('FROM "practice_attempt"' in row["sql"] for row in queries))
        return len(queries), len(result.content)

    def test_constant_cost_and_bounded_latest_attempt(self) -> None:
        first = self.exercise()
        self.save(first, 0)  # Compare updates with updates, excluding the initial insert.
        small_read = self.snapshot(1)
        small_save = self.save(first, 1)
        for _ in range(99):
            self.exercise()
        large_read = self.snapshot(100)
        large_save = self.save(first, 2)
        self.assertEqual(small_read, large_read)
        self.assertLessEqual(large_read, 28)
        self.assertEqual(small_save, large_save)
        self.assertLessEqual(large_save[1], 80)
