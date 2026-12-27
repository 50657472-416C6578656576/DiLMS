from typing import Any, cast
from uuid import uuid4

from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.utils import timezone

from modules.content.public import add_block, create_material
from modules.identity.public import Student, Studio
from modules.planning.public import Lesson

from ..dto import Branch
from ..homework import add_adaptation
from ..issuance import issue_homework
from ..models import Attempt

ROOT = "/api/v2"


class HistoricalQuestions(TestCase):
    def setUp(self) -> None:
        self.teacher = User.objects.create_user(username="teacher")
        Studio.objects.create(owner=self.teacher)
        self.client.force_login(self.teacher)
        user = User.objects.create_user(username="pupil")
        self.pupil = Client()
        self.pupil.force_login(user)
        student = Student.objects.create(name="Synthetic", user=user)
        self.material = create_material(student.pk, "Draft", published=True)
        self.lesson = Lesson.objects.create(
            student=student, material=self.material, start=timezone.now()
        )

    def post(self, client: Client, path: str, payload: dict[str, Any]) -> dict[str, Any]:
        response = client.post(
            ROOT + path,
            payload,
            content_type="application/json",
            headers={"Idempotency-Key": str(uuid4())},
        )
        self.assertEqual(response.status_code, 201, response.content)
        return cast(dict[str, Any], response.json())

    def exercise(self, kind: str) -> None:
        block = add_block(
            self.material,
            self.teacher.pk,
            kind=kind,
            prompt="Original",
            options=[{"id": 1, "text": "main one"}, {"id": 2, "text": "main two"}]
            if kind == "choice"
            else [],
            answer_key=[2] if kind == "choice" else ["right"],
            visible=True,
        )
        work = issue_homework(self.lesson.pk, block)
        steps: list[dict[str, object]] = [
            {
                "kind": "choice",
                "prompt": "First step",
                "hint": "secret hint",
                "options": [{"id": 1, "text": "step one"}, {"id": 2, "text": "step two"}],
                "answer_key": [1],
            },
            {"kind": "gap", "prompt": "Unanswered step", "answer_key": ["secret key"]},
        ]
        branch = {"steps": steps, "explanation": "secret explanation"}
        add_adaptation(work, Branch.model_validate(branch))
        path = f"/assignments/{work.pk}"
        answers: list[str | int] = [1, 2] if kind == "choice" else ["wrong", "right"]
        for version, value in enumerate(answers):
            self.post(
                self.pupil,
                path + "/attempts",
                {
                    "expected_version": version,
                    "answer": {"type": "choice" if kind == "choice" else "text", "value": value},
                },
            )
        cleared = self.pupil.put(
            ROOT + path + "/steps/1/draft",
            {"expected_version": 2, "answer": None},
            content_type="application/json",
            headers={"Idempotency-Key": str(uuid4())},
        )
        self.assertEqual(cleared.status_code, 200, cleared.content)
        for client in (self.pupil, self.client):
            step_draft = client.get(ROOT + path).json()["adaptation"]["current"]
            self.assertIsNone(step_draft["draft"])
            self.assertEqual(step_draft["draft_cleared"], client is self.pupil)
        self.post(
            self.pupil,
            path + "/steps/1/attempts",
            {"expected_version": cleared.json()["version"], "answer": {"type": "choice", "value": 1}},
        )
        work.refresh_from_db()
        self.post(
            self.client,
            f"/blocks/{block.pk}/revisions",
            {
                "lesson_id": self.lesson.pk,
                "lesson_version": self.lesson.version,
                "material_id": self.material.pk,
                "previous_visible": True,
                "expected_version": block.version,
                "assignment_version": work.version,
                "kind": "gap",
                "prompt": "New revision",
                "answer_key": ["changed"],
                "adaptation": branch | {"steps": [steps[0] | {"prompt": "Replacement"}, steps[1]]},
            },
        )
        for client in (self.client, self.pupil):
            response = client.get(ROOT + path + "/attempts")
            self.assertEqual(response.status_code, 200, response.content)
            for private in ("answer_key", "secret", "Unanswered step", "Replacement", "New revision"):
                self.assertNotIn(private, response.content.decode())
            step, main, _ = response.json()["items"]
            self.assertEqual(step["step"], 1)
            self.assertEqual(step["answer"]["value"], 1)
            self.assertEqual(set(step["question"]), {"kind", "prompt", "options"})
            self.assertEqual(step["question"]["kind"], "choice")
            self.assertEqual(step["question"]["prompt"], "First step")
            self.assertEqual(step["question"]["options"][0]["text"], "step one")
            self.assertEqual(main["question"]["prompt"], "Original")
            self.assertEqual(main["question"]["kind"], kind)
            if kind == "choice":
                self.assertEqual(main["question"]["options"][0]["text"], "main one")
            self.assertEqual("receipt" in step, client is self.pupil)

    def test_choice_after_gap_uses_retired_branch(self) -> None:
        self.exercise("gap")

    def test_returned_reply_and_cleared_draft_are_distinct_and_private(self) -> None:
        block = add_block(
            self.material, self.teacher.pk, kind="gap", prompt="Original", answer_key=["word"]
        )
        work = issue_homework(self.lesson.pk, block)
        path = f"/assignments/{work.pk}"
        old = self.post(
            self.pupil,
            path + "/attempts",
            {"expected_version": 0, "answer": {"type": "text", "value": "original answer"}},
        )
        self.post(
            self.client, f"/attempts/{old['id']}/feedback", {"kind": "returned", "expected_version": 1}
        )
        original = self.pupil.get(ROOT + path).json()
        self.assertIsNone(original["draft"])
        self.assertFalse(original["draft_cleared"])
        reply = self.pupil.put(
            ROOT + path + "/draft",
            {"expected_version": 2, "answer": None},
            content_type="application/json",
            headers={"Idempotency-Key": str(uuid4())},
        )
        self.assertEqual(reply.status_code, 200, reply.content)
        cleared = self.pupil.get(ROOT + path).json()
        self.assertIsNone(cleared["draft"])
        self.assertTrue(cleared["draft_cleared"])
        self.assertEqual(cleared["status"], "returned")
        self.assertEqual(cleared["attempts"][0]["answer"]["value"], "original answer")
        for view in (
            self.client.get(ROOT + path).json(),
            self.client.get(ROOT + path + "/history").json()["items"][0],
        ):
            self.assertIsNone(view["draft"])
            self.assertFalse(view["draft_cleared"])

    def test_full_length_legacy_branch_is_readable_without_exposing_future_steps(self) -> None:
        block = add_block(
            self.material, self.teacher.pk, kind="gap", prompt="Original", answer_key=["word"]
        )
        work = issue_homework(self.lesson.pk, block)
        step = {"kind": "gap", "prompt": "x" * 16000, "hint": "h" * 3000, "answer_key": ["key"]}
        branch = Branch.model_validate(
            {
                "steps": [step, step | {"prompt": "y" * 16000}],
                "explanation": "e" * 3000,
                "warmup": step | {"prompt": "w" * 16000},
            }
        )
        add_adaptation(work, branch)
        path = f"{ROOT}/lessons/{self.lesson.pk}/room"
        own = self.client.get(path)
        self.assertEqual(own.status_code, 200, own.content)
        adaptation = own.json()["blocks"][0]["adaptation"]
        self.assertEqual(adaptation["steps"][0]["prompt"], step["prompt"])
        self.assertEqual(adaptation["warmup"]["prompt"], "w" * 16000)
        self.assertNotIn("x" * 16000, self.pupil.get(path).content.decode())

    def test_choice_ids_do_not_collide_with_main_choice(self) -> None:
        self.exercise("choice")

    def test_legacy_step_without_branch_never_defaults_to_main_question(self) -> None:
        block = add_block(
            self.material, self.teacher.pk, kind="gap", prompt="Do not infer", answer_key=["word"]
        )
        work = issue_homework(self.lesson.pk, block)
        Attempt.objects.create(assignment=work, number=1, step=1, answer={"type": "choice", "value": 1})
        response = self.pupil.get(f"{ROOT}/assignments/{work.pk}/attempts")
        self.assertIsNone(response.json()["items"][0]["question"])
