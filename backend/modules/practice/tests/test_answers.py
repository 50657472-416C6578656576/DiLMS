from typing import Any, cast
from uuid import uuid4

from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.utils import timezone
from shared.models import CommandReceipt
from shared.types import Actor, UserId

from modules.content.public import add_block, create_material
from modules.identity.public import Student, Studio, SupportAdmin
from modules.planning.public import Lesson
from modules.progress.public import Mistake

from ..access import available
from ..issuance import release_classwork
from ..models import AnswerDraft, Assignment, Attempt, Feedback, IndependentAttempt

ROOT = "/api/v2"


class AnswerTests(TestCase):
    def setUp(self) -> None:
        self.owner = User.objects.create_user(username="owner")
        Studio.objects.create(owner=self.owner)
        self.client.force_login(self.owner)
        learner = User.objects.create_user(username="pupil")
        self.student = Student.objects.create(name="Sam", user=learner)
        self.pupil = Client()
        self.pupil.force_login(learner)
        self.material = create_material(self.student.pk, "Lesson", published=True)
        self.lesson = Lesson.objects.create(
            student=self.student, material=self.material, start=timezone.now()
        )
        self.block = add_block(
            self.material,
            self.owner.pk,
            kind="gap",
            prompt="I ___",
            answer_key=["am"],
            hint="class secret",
            visible=True,
        )
        release_classwork(self.lesson.pk, self.block)
        self.work = Assignment.objects.get()
        self.path = f"/assignments/{self.work.pk}"
        self.issue: dict[str, Any] = {
            "lesson_id": self.lesson.pk,
            "lesson_version": 0,
            "material_id": self.material.pk,
            "block_revision_id": self.block.current_revision_id,
            "previous_visible": True,
            "expected_version": 0,
            "source_assignment_id": self.work.pk,
            "source_version": 0,
            "mode": "fresh",
            "due": "2031-02-01",
        }

    def test_student_actor_without_profile_cannot_list_assignments(self) -> None:
        if self.student.user_id is None:
            self.fail("Synthetic student must have a user")
        self.assertFalse(available(Actor(UserId(self.student.user_id), "student")).exists())

    def send(
        self,
        client: Client,
        path: str,
        body: dict[str, Any],
        status: int = 201,
        *,
        key: str | None = None,
        method: str = "post",
    ) -> dict[str, Any]:
        response = getattr(client, method)(
            ROOT + path,
            body,
            content_type="application/json",
            headers={"Idempotency-Key": key or str(uuid4())},
        )
        self.assertEqual(response.status_code, status, (path, response.content))
        return cast(dict[str, Any], response.json())

    def answer(
        self,
        path: str,
        version: int,
        value: str,
        status: int = 201,
        *,
        key: str | None = None,
        draft: bool = False,
    ) -> dict[str, Any]:
        return self.send(
            self.pupil,
            path + ("/draft" if draft else "/attempts"),
            {"expected_version": version, "answer": {"type": "text", "value": value}},
            status,
            key=key,
            method="put" if draft else "post",
        )

    def test_continue_privacy_retry_and_revision(self) -> None:
        self.answer(self.path, 0, "in class", 200, draft=True)
        self.assertEqual(self.client.get(ROOT + self.path).json()["draft"]["value"], "in class")
        work = self.send(
            self.client, "/assignments", self.issue | {"mode": "continue", "source_version": 1}
        )
        path = f"/assignments/{work['id']}"
        self.assertEqual(self.pupil.get(ROOT + path).json()["draft"]["value"], "in class")
        self.assertIsNone(self.client.get(ROOT + path).json()["draft"])
        self.answer(path, 0, "private draft", 200, draft=True)
        self.answer(path, 0, "stale", 409, draft=True)
        self.assertEqual(
            AnswerDraft.objects.get(assignment_id=work["id"]).answer["value"], "private draft"
        )
        key = str(uuid4())
        attempt = self.answer(path, 1, "Am", key=key)
        self.assertEqual(attempt, self.answer(path, 1, "Am", key=key))
        self.answer(path, 1, "changed", 409, key=key)
        self.assertEqual(Attempt.objects.count(), 1)
        self.assertTrue(attempt["result"]["correct"])
        self.assertNotIn("Am", str(CommandReceipt.objects.get(key=key).result))
        self.assertEqual(self.pupil.get(ROOT + path).json()["attempts"][0]["receipt"], key)
        self.assertNotIn("receipt", self.client.get(ROOT + path).content.decode())
        self.send(
            self.client,
            f"/attempts/{attempt['id']}/feedback",
            {"kind": "returned", "expected_version": 2},
        )
        self.answer(path, 3, "private retry", 200, draft=True)
        for suffix in ["/room", "/preview"]:
            self.assertNotIn(
                "private retry",
                self.client.get(f"{ROOT}/lessons/{self.lesson.pk}" + suffix).content.decode(),
            )
        revision = {
            "lesson_id": self.lesson.pk,
            "lesson_version": 0,
            "material_id": self.material.pk,
            "previous_visible": True,
            "expected_version": 0,
            "assignment_version": 4,
            "kind": "gap",
            "prompt": "You ___",
            "answer_key": ["are"],
        }
        self.send(self.client, f"/blocks/{self.block.pk}/revisions", revision)
        self.answer(path, 4, "late", 409)
        current = Assignment.objects.get(retired_at=None)
        self.assertNotEqual(current.pk, work["id"])
        self.assertEqual(current.due.isoformat() if current.due else None, "2031-02-01")
        history = self.client.get(f"{ROOT}/assignments/{current.pk}/history")
        self.assertNotIn("private retry", history.content.decode())
        self.assertIn("I ___", history.content.decode())
        self.assertEqual(Attempt.objects.get().assignment_id, work["id"])
        self.assertFalse(current.attempts.exists())

    def test_new_hint_and_adaptive_steps_do_not_erase_class_attempt(self) -> None:
        before = self.pupil.get(ROOT + self.path).json()
        self.assertIsNone(before["hint"])
        self.assertTrue(before["hint_available"])
        self.send(self.pupil, self.path + "/hints", {"expected_version": 0}, 200)
        self.assertFalse(self.pupil.get(ROOT + self.path).json()["hint_available"])
        old = self.answer(self.path, 1, "incorrect")
        branch = {
            "hint": "new hint",
            "explanation": "new explanation",
            "steps": [{"kind": "gap", "prompt": f"Question {i}", "answer_key": ["yes"]} for i in [1, 2]],
        }
        work = self.send(
            self.client,
            "/assignments",
            self.issue | {"mode": "continue", "source_version": 2, "adaptation": branch},
        )
        path = f"/assignments/{work['id']}"
        self.assertNotIn("new hint", self.pupil.get(ROOT + path).content.decode())
        self.assertFalse(self.pupil.get(ROOT + path).json()["hint_available"])
        self.send(self.pupil, path + "/hints", {"expected_version": 0}, 409)
        review = f"/attempts/{old['id']}/feedback"
        self.send(
            self.client,
            review,
            {"kind": "comment", "body": "remember", "expected_feedback_version": None},
        )
        self.send(
            self.client,
            review,
            {"kind": "comment", "body": "stale", "expected_feedback_version": None},
            409,
        )
        self.assertEqual(Feedback.objects.get().body, "remember")
        first = self.answer(path, 0, "wrong")
        self.assertTrue(first["result"]["assisted"])
        self.assertIn("new hint", self.pupil.get(ROOT + path).content.decode())
        self.assertNotIn("new explanation", self.pupil.get(ROOT + path).content.decode())
        self.answer(path, 1, "wrong again")
        self.assertEqual(Mistake.objects.count(), 1)
        self.assertIn("new explanation", self.pupil.get(ROOT + path).content.decode())
        self.answer(path, 2, "am")
        next_step = self.pupil.get(ROOT + path).json()["adaptation"]
        self.assertEqual(next_step["current"]["step"], 1)
        self.answer(path + "/steps/2", next_step["version"], "yes", 409)
        result = self.answer(path + "/steps/1", next_step["version"], "yes")
        self.answer(path + "/steps/2", result["version"], "yes")
        self.assertEqual(self.pupil.get(ROOT + path).json()["adaptation"]["completed"], 2)
        self.assertEqual(Mistake.objects.count(), 1)

    def test_pupil_can_request_a_practice_hint_only_for_a_completed_visible_exercise(self) -> None:
        path = f"{ROOT}/independent/{self.work.pk}/hint"
        self.assertEqual(self.pupil.get(path, {"expected_version": 0}).status_code, 409)
        self.answer(self.path, 0, "am")
        self.assertEqual(self.client.get(path, {"expected_version": 1}).status_code, 403)
        self.assertEqual(self.pupil.get(path, {"expected_version": 0}).status_code, 409)
        queue = self.pupil.get(f"{ROOT}/students/{self.student.pk}/independent")
        self.assertNotContains(queue, "class secret")
        self.assertTrue(queue.json()["items"][0]["hint_available"])
        self.assertEqual(self.pupil.get(path, {"expected_version": 1}).json(), {"text": "class secret"})
        result = self.send(
            self.pupil,
            "/independent/attempts",
            {
                "assignment_id": self.work.pk,
                "expected_version": 1,
                "assisted": True,
                "answer": {"type": "text", "value": "am"},
            },
        )
        self.assertTrue(result["assisted"])
        self.assertFalse(Attempt.objects.get().assisted)
        self.work.refresh_from_db()
        self.assertFalse(self.work.hint_released)

    def test_fresh_priority_and_independent_result(self) -> None:
        self.answer(self.path, 0, "am")
        self.send(
            self.client, "/assignments", self.issue | {"mode": "continue", "source_version": 1}, 409
        )
        work = self.send(
            self.client, "/assignments", self.issue | {"source_version": 1, "priority": True}
        )
        path = f"/assignments/{work['id']}"
        self.assertIsNone(self.pupil.get(ROOT + path).json()["draft"])
        self.send(
            self.client,
            path,
            {"expected_version": 0, "priority": False, "previous_priority": 999},
            409,
            method="patch",
        )
        self.answer(path, 0, "am")
        repeat = {
            "assignment_id": work["id"],
            "expected_version": 1,
            "answer": {"type": "text", "value": "am"},
        }
        self.send(self.pupil, "/independent/attempts", repeat)
        self.assertEqual(IndependentAttempt.objects.count(), 1)
        self.assertEqual(Attempt.objects.count(), 2)

    def test_own_role_only_and_no_receipt_bypass(self) -> None:
        other = User.objects.create_user(username="other")
        Student.objects.create(user=other, name="Other")
        tech = User.objects.create_user(username="support")
        SupportAdmin.objects.create(user=tech)
        for user, code in [(other, 404), (tech, 403)]:
            client = Client()
            client.force_login(user)
            self.assertEqual(client.get(ROOT + self.path).status_code, code)
        self.send(
            self.client,
            self.path + "/attempts",
            {"expected_version": 0, "answer": {"type": "text", "value": "am"}},
            403,
        )
        key = str(uuid4())
        self.answer(self.path, 0, "am", key=key)
        self.material.published = False
        self.material.save()
        self.answer(self.path, 0, "am", 404, key=key)
        self.assertEqual(Attempt.objects.count(), 1)

    def test_invalid_key_creation_rolls_back_reveal(self) -> None:
        hidden = add_block(self.material, self.owner.pk, kind="gap", prompt="Hidden", answer_key=["key"])
        data = self.issue | {
            "source_assignment_id": None,
            "source_version": None,
            "block_revision_id": hidden.current_revision_id,
            "previous_visible": False,
            "confirm_reveal": True,
            "priority": True,
            "previous_priority": 100,
        }
        self.send(self.client, "/assignments", data, 409)
        hidden.refresh_from_db()
        self.assertFalse(hidden.visible)
        self.assertFalse(Assignment.objects.filter(block=hidden).exists())

    def test_partial_legacy_draft_is_private_and_unknown_origin_is_never_rewritten(self) -> None:
        from datetime import timedelta

        from ..issuance import issue_homework

        block = add_block(
            self.material,
            self.owner.pk,
            kind="order",
            prompt="Build",
            options=[{"id": 1, "text": "you"}, {"id": 2, "text": "know"}, {"id": 3, "text": "you"}],
            answer_key=[1, 2, 3],
        )
        work = issue_homework(self.lesson.pk, block)
        work.lesson = None
        work.created_at = None
        work.released_at = None
        work.save()
        Attempt.objects.create(
            assignment=work,
            step=0,
            number=1,
            author=None,
            command_receipt=None,
            answer={"type": "order", "value": [2, 1, 3]},
            correct=False,
        )
        partial = {"type": "order", "value": [3]}
        AnswerDraft.objects.create(assignment=work, step=0, author=None, updated_at=None, answer=partial)
        path = f"{ROOT}/assignments/{work.pk}"
        backup = Lesson.objects.create(
            student=self.student, material=self.material, start=self.lesson.start + timedelta(days=1)
        )
        own = self.pupil.get(path).json()
        self.assertEqual(own["draft"], partial)
        self.assertIsNone(own["attempts"][0]["receipt"])
        self.assertEqual(own["lesson_id"], self.lesson.pk)
        seen = self.client.get(path + "/history").json()["items"][0]
        self.assertIsNone(seen["draft"])
        self.assertEqual(seen["attempts"][0]["answer"]["value"], [2, 1, 3])
        self.lesson.deleted_at = timezone.now()
        self.lesson.save()
        self.assertEqual(self.pupil.get(path).json()["lesson_id"], backup.pk)
        work.refresh_from_db()
        self.assertIsNone(work.lesson_id)
        self.assertIsNone(work.created_at)
        backup.deleted_at = timezone.now()
        backup.save()
        self.assertEqual(self.pupil.get(path).status_code, 404)
        self.assertEqual(AnswerDraft.objects.get(assignment=work).answer, partial)

    def test_explicit_clear_does_not_restore_last_wrong_answer_when_continuing(self) -> None:
        self.answer(self.path, 0, "old")
        self.send(
            self.pupil, self.path + "/draft", {"expected_version": 1, "answer": None}, 200, method="put"
        )
        work = self.send(
            self.client, "/assignments", self.issue | {"mode": "continue", "source_version": 2}
        )
        self.assertIsNone(self.pupil.get(f"{ROOT}/assignments/{work['id']}").json()["draft"])

    def test_failure_after_attempt_insert_rolls_back_receipt_attempt_and_draft(self) -> None:
        from unittest.mock import patch

        from shared.errors import Problem

        self.answer(self.path, 0, "keep", 200, draft=True)
        token = str(uuid4())
        with (
            self.captureOnCommitCallbacks(execute=False) as pending,
            patch(
                "modules.practice.api.answers.record_attempt",
                side_effect=Problem(503, "unavailable", "Повторите"),
            ),
        ):
            self.answer(self.path, 1, "am", 503, key=token)
        self.assertFalse(pending)
        self.assertFalse(CommandReceipt.objects.filter(key=token).exists())
        self.assertFalse(Attempt.objects.exists())
        self.assertEqual(AnswerDraft.objects.get().answer["value"], "keep")
        self.assertEqual(self.answer(self.path, 1, "am", key=token)["status"], "correct")

    def test_step_hints_independent_versions_and_later_warmup(self) -> None:
        from datetime import timedelta

        from modules.content.public import Block

        branch = {
            "hint": "main",
            "explanation": "explain",
            "steps": [
                {
                    "kind": "gap",
                    "prompt": f"Question {i}",
                    "answer_key": ["yes"],
                    "hint": f"step hint {i}",
                }
                for i in [1, 2]
            ],
            "warmup": {
                "kind": "gap",
                "prompt": "Later question",
                "answer_key": ["next"],
                "hint": "Later hint",
            },
        }
        work = self.send(self.client, "/assignments", self.issue | {"adaptation": branch})
        path = f"/assignments/{work['id']}"
        self.answer(path, 0, "miss")
        self.answer(path, 1, "am")
        current = self.pupil.get(ROOT + path).json()["adaptation"]
        self.assertIsNone(current["current"]["hint"])
        self.assertNotIn("Later question", self.pupil.get(ROOT + path).content.decode())
        step = self.answer(path + "/steps/1", current["version"], "miss")
        self.assertFalse(step["result"]["assisted"])
        self.assertEqual(
            self.pupil.get(ROOT + path).json()["adaptation"]["current"]["hint"], "step hint 1"
        )
        retry = self.answer(path + "/steps/1", step["version"], "yes")
        self.assertTrue(retry["result"]["assisted"])
        version = self.answer(path + "/steps/2", retry["version"], "yes")["version"]
        journal = self.client.get(f"{ROOT}/students/{self.student.pk}/mistakes").json()["items"]
        self.assertEqual(journal[0]["branch_version"], version)
        self.assertEqual(journal[0]["warmup"]["prompt"], "Later question")
        later = create_material(self.student.pk, "Later", published=True)
        meeting = Lesson.objects.create(
            student=self.student, material=later, start=self.lesson.start + timedelta(days=5)
        )
        payload = {
            "expected_version": 0,
            "lesson_id": meeting.pk,
            "lesson_version": meeting.version,
            "material_id": later.pk,
            "material_version": 0,
            "from_adaptation": True,
            "branch_version": version,
        }
        url = f"/mistakes/{journal[0]['id']}/warmups"
        self.send(self.client, url, payload | {"branch_version": version - 1}, 409)
        self.assertFalse(Block.objects.filter(material=later).exists())
        saved = self.send(self.client, url, payload)
        warm = Block.objects.get(pk=saved["id"])
        self.assertFalse(warm.visible)
        self.assertFalse(Assignment.objects.filter(block=warm).exists())
        self.send(
            self.client,
            f"/blocks/{warm.pk}",
            {
                "lesson_id": meeting.pk,
                "lesson_version": meeting.version,
                "material_id": later.pk,
                "expected_version": 0,
                "previous_visible": False,
                "visible": True,
            },
            200,
            method="patch",
        )
        assignment = Assignment.objects.get(block=warm)
        self.assertEqual(assignment.block_revision.hint, "Later hint")
        response = self.pupil.get(f"{ROOT}/assignments/{assignment.pk}")
        self.assertNotIn("Later hint", response.content.decode())
        self.answer(f"/assignments/{assignment.pk}", 0, "next")
        self.assertTrue(Mistake.objects.get().resolved)
