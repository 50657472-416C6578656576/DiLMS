from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.db import close_old_connections, connections, transaction
from django.test import Client, TransactionTestCase, skipUnlessDBFeature
from django.utils import timezone
from shared.models import CommandReceipt
from shared.types import Actor

from modules.content.public import add_block, create_material
from modules.identity.public import Student, Studio
from modules.planning.public import Lesson

from ..access import assignment_for
from ..issuance import issue_homework
from ..models import Assignment, Attempt


@skipUnlessDBFeature("has_select_for_update")
class ConcurrentAnswers(TransactionTestCase):
    def setUp(self) -> None:
        teacher = User.objects.create_user(username="owner")
        Studio.objects.create(owner=teacher)
        user = User.objects.create_user(username="pupil")
        student = Student.objects.create(name="Synthetic", user=user)
        material = create_material(student.pk, "Lesson", published=True)
        lesson = Lesson.objects.create(student=student, material=material, start=timezone.now())
        with transaction.atomic():
            block = add_block(
                material, teacher.pk, kind="gap", prompt="Use the ___", answer_key=["word"]
            )
            self.work = issue_homework(lesson.pk, block)
        self.windows = [Client(), Client()]
        for client in self.windows:
            client.force_login(user)

    def send_pair(self, duplicate: bool) -> list[int]:
        barrier = Barrier(2)
        original_key = str(uuid4())

        def acquire(
            actor: Actor, assignment_id: int, *, history: bool = False, lock: bool = False
        ) -> Assignment:
            barrier.wait(timeout=10)
            return assignment_for(actor, assignment_id, history=history, lock=lock)

        def submit(index: int) -> int:
            close_old_connections()
            try:
                reply = self.windows[index].post(
                    f"/api/v2/assignments/{self.work.pk}/attempts",
                    {
                        "expected_version": 0,
                        "answer": {
                            "type": "text",
                            "value": "word" if not index or duplicate else "test",
                        },
                    },
                    content_type="application/json",
                    headers={
                        "Idempotency-Key": original_key if not index or duplicate else str(uuid4())
                    },
                )
                return reply.status_code
            finally:
                connections.close_all()

        with (
            patch("modules.practice.api.answers.assignment_for", side_effect=acquire),
            ThreadPoolExecutor(max_workers=2) as pool,
        ):
            return sorted(pool.map(submit, [0, 1]))

    def test_same_key_replays_one_committed_answer(self) -> None:
        self.assertEqual(self.send_pair(True), [201, 201])
        self.assertEqual(Attempt.objects.count(), 1)
        self.assertEqual(CommandReceipt.objects.count(), 1)

    def test_two_different_commands_cannot_both_consume_the_version(self) -> None:
        self.assertEqual(self.send_pair(False), [201, 409])
        self.assertEqual(Attempt.objects.count(), 1)
        self.assertEqual(CommandReceipt.objects.count(), 1)
