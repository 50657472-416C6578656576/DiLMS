from uuid import uuid4

from django.contrib.auth.models import User
from django.test import Client, TestCase

from studio.adaptive_models import Adaptation
from studio.independent_models import IndependentAttempt
from studio.mistake_models import Mistake
from studio.models import Attempt, Block, Student, Studio, SupportAdmin

from .test_vocabulary import identity, lesson


def submission(question, value, **extra):
    return {
        **identity(question),
        "value": value,
        "request_id": str(uuid4()),
        "assisted": False,
        **extra,
    }


class IndependentPractice(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher, pupil, other, cls.admin = [
            User.objects.create_user(username=name) for name in ("teacher", "sam", "lee", "support")
        ]
        Studio.objects.create(owner=cls.teacher, name="Studio", teacher="Tutor", timezone="UTC")
        SupportAdmin.objects.create(user=cls.admin)
        cls.student = Student.objects.create(user=pupil, name="Sam", timezone="UTC")
        cls.other = Student.objects.create(user=other, name="Lee", timezone="UTC")
        cls.url = f"/api/independent/{cls.student.pk}/"
        cls.material = lesson(cls.student).material

    def setUp(self):
        self.client.force_login(self.student.user)

    def exercise(self, **fields):
        defaults = {
            "material": self.material,
            "position": 0,
            "skill": "Grammar",
            "kind": "gap",
            "prompt": "The office is ___ today.",
            "hint": "Think of the opening hours.",
            "accepted": ["closed"],
            "visible": True,
            "status": "correct",
            "value": "CLOSED",
            "comment": "teacher comment",
            "version": 3,
        }
        return Block.objects.create(**(defaults | fields))

    def get(self, block=None, status=200):
        path = f"question/{block.pk}/" if block else ""
        response = self.client.get(self.url + path)
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def post(self, action, data, status=200):
        response = self.client.post(self.url + action + "/", data, content_type="application/json")
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def test_only_own_completed_visible_checkable_exercises_and_at_most_five(self):
        blocks = [self.exercise(prompt=str(i), homework=i % 2 == 0) for i in range(7)]
        other = self.exercise(status="accepted", skill="")
        for fields in (
            {"visible": False},
            {"archived": True},
            {"status": "draft"},
            {"status": "incorrect"},
            {"status": "returned"},
            {"kind": "open", "status": "submitted"},
            {"kind": "voice"},
            {"kind": "text"},
            {"material": lesson(self.student, published=False).material},
            {"material": lesson(self.other).material},
        ):
            excluded = self.exercise(skill="private", **fields)
            self.get(excluded, 404)
            self.post("answer", {"id": excluded.pk}, 404)
        self.assertEqual(
            self.get()["skills"], [{"skill": "", "count": 1}, {"skill": "Grammar", "count": 7}]
        )
        ids = self.post("start", {"skill": "Grammar"})["ids"]
        self.assertEqual(len(set(ids)), 5)
        self.assertTrue(set(ids) <= {block.pk for block in blocks})
        self.assertEqual(self.post("start", {"skill": ""}), {"ids": [other.pk]})
        self.assertEqual(self.post("start", {"skill": "private"}), {"ids": []})

    def test_no_class_homework_or_mistake_side_effects_and_no_keys(self):
        block = self.exercise(homework=True, class_answer="old response")
        block.attempts.create(
            request_id="course", correct=True, value=block.value, homework=True, assisted=False
        )
        original = Block.objects.values().get()
        attempts = list(Attempt.objects.values())
        self.assertEqual(self.post("start", {"skill": None}), {"ids": [block.pk]})
        question = self.get(block)
        self.assertEqual(
            question.keys(), {"id", "kind", "prompt", "skill", "choices", "has_hint", "revision"}
        )
        for text in (block.value, block.class_answer, block.comment, block.hint, *block.accepted):
            self.assertNotIn(text, str(question))
        self.assertEqual(self.post("hint", identity(question)), {"hint": block.hint})
        wrong = submission(question, "open", assisted=True)
        self.assertEqual(self.post("answer", wrong), {"correct": False})
        self.assertEqual(self.post("answer", wrong), {"correct": False})
        self.post("answer", wrong | {"value": "closed"}, 409)
        self.post("answer", wrong | {"assisted": False}, 409)
        self.assertEqual(self.post("answer", submission(question, " CLOSED ")), {"correct": True})
        self.assertEqual(self.get()["history"], {"total": 2, "correct": 1, "assisted": 1})
        self.assertEqual(Block.objects.values().get(), original)
        self.assertEqual(list(Attempt.objects.values()), attempts)
        self.assertFalse(Mistake.objects.exists())

    def test_multiple_meetings_cannot_repeat_a_block_or_double_count_its_result(self):
        block = self.exercise()
        meeting = lesson(self.student)
        meeting.material = self.material
        meeting.save()
        self.assertEqual(self.post("start", {"skill": None}), {"ids": [block.pk]})
        question = self.get(block)
        data = submission(question, "closed")
        self.post("answer", data)
        self.assertEqual(self.get()["history"]["total"], 1)
        another = self.get(self.exercise(prompt="Use the same word here ___"))
        self.post("answer", data | identity(another), 409)
        self.assertEqual(IndependentAttempt.objects.count(), 1)

    def test_answer_requires_csrf_even_with_a_valid_question(self):
        question = self.get(self.exercise())
        self.client = Client(enforce_csrf_checks=True)
        self.client.force_login(self.student.user)
        self.post("answer", submission(question, "closed"), 403)
        self.assertFalse(IndependentAttempt.objects.exists())

    def test_same_rules_as_classwork_and_malformed_requests_do_not_count(self):
        cases = [
            ("fix", [], ["It's fine."], "  IT’S  fine. ", "it's", ""),
            ("choice", ["x", "y"], ["x"], "x", "y", "z"),
            ("multi", ["x", "y", "z"], ["x", "y"], '["y","x"]', '["x"]', '["x","x"]'),
            ("order", ["a", "a", "b"], ["a", "b", "a"], '["a","b","a"]', '["a","a","b"]', '["a"]'),
        ]
        for kind, choices, accepted, right, wrong, invalid in cases:
            with self.subTest(kind=kind):
                question = self.get(self.exercise(kind=kind, choices=choices, accepted=accepted))
                self.post("answer", submission(question, invalid), 400)
                self.post("answer", submission(question, right, request_id="bad"), 400)
                self.post("answer", submission(question, right, assisted="false"), 400)
                self.assertFalse(self.post("answer", submission(question, wrong))["correct"])
                self.assertTrue(self.post("answer", submission(question, right))["correct"])
        self.assertEqual(IndependentAttempt.objects.count(), 2 * len(cases))

    def test_no_adaptive_hint_or_hidden_steps_before_own_error(self):
        block = self.exercise(homework=True)
        Adaptation.objects.create(block=block, explanation="private", steps=[{"prompt": "secret"}])
        question = self.get(block)
        self.assertFalse(question["has_hint"])
        self.assertNotIn("secret", str(question))
        self.post("hint", identity(question), 400)
        self.post("answer", submission(question, "x", assisted=True), 400)
        self.post("answer", submission(question, "x"))
        self.assertFalse(self.get(block)["has_hint"])

    def test_recheck_revocation_and_version_even_for_retries(self):
        block = self.exercise()
        question = self.get(block)
        data = submission(question, "open")
        self.post("answer", data)
        for changes in ({"version": 4}, {"accepted": ["open"]}, {"prompt": "New question"}):
            Block.objects.update(**changes)
            self.post("answer", data, 409)
            self.post("hint", identity(question), 409)
            block.save()
        for changes in ({"status": "returned"}, {"visible": False}, {"archived": True}):
            Block.objects.update(**changes)
            self.post("answer", data, 404)
            self.post("hint", identity(question), 404)
            self.assertEqual(self.get()["history"]["total"], 0)
            block.save()
        self.material.published = False
        self.material.save()
        self.get(block, 404)
        self.post("answer", data, 404)
        self.post("answer", submission(question, "closed"), 404)
        self.assertEqual(self.get()["skills"], [])
        self.assertEqual(IndependentAttempt.objects.count(), 1)

    def test_all_endpoints_are_pupil_only(self):
        block = self.exercise()
        question = self.get(block)
        for user, status in (
            (None, 401),
            (self.teacher, 403),
            (self.admin, 404),
            (self.other.user, 404),
            (self.student.user, 404),
        ):
            with self.subTest(user=user):
                self.client = Client()
                if user:
                    self.client.force_login(user)
                if user == self.student.user:
                    Student.objects.filter(pk=self.student.pk).update(archived=True)
                self.get(status=status)
                self.get(block, status)
                self.post("start", {"skill": None}, status)
                self.post("hint", identity(question), status)
                self.post("answer", submission(question, "closed"), status)
        self.assertFalse(IndependentAttempt.objects.exists())
