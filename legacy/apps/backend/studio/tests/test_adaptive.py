import json
from types import SimpleNamespace
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.utils import timezone

from studio import adaptive, mcp_tools
from studio.adaptive_models import Adaptation, AdaptiveAttempt
from studio.models import Attempt, Block, Lesson, Material, Student, Studio, SupportAdmin
from studio.practice import clean_block


def gap(prompt, answer, **extra):
    return {"kind": "gap", "prompt": prompt, "accepted": [answer]} | extra


FIRST = gap("They ___ me yesterday.", "called", hint="Regular verb")
SECOND = {
    "kind": "choice",
    "prompt": "We ___ home last week.",
    "choices": ["go", "went"],
    "accepted": ["went"],
    "hint": "Irregular verb",
}
THIRD = gap("She ___ up early.", "woke")
WARMUP = gap("I ___ to the station.", "walked")
CONFIG = {
    "hint": "Think about time",
    "explanation": "Use the past form",
    "steps": [FIRST, SECOND],
    "warmup": WARMUP,
}


class AdaptiveHomework(TestCase):
    def setUp(self):
        teacher, pupil, other, admin = [
            User.objects.create_user(username=name) for name in ("teacher", "pupil", "other", "admin")
        ]
        Studio.objects.create(owner=teacher, name="Test", teacher="Tutor", timezone="UTC")
        SupportAdmin.objects.create(user=admin)
        self.teacher, self.other, self.admin = Client(), Client(), Client()
        self.teacher.force_login(teacher)
        self.client.force_login(pupil)
        self.other.force_login(other)
        self.admin.force_login(admin)
        self.lesson, self.unrelated = [
            Lesson.objects.create(
                material=Material.objects.create(title="Practice"),
                student=Student.objects.create(name=user.username, user=user, timezone="UTC"),
                start=timezone.now(),
                duration=40,
            )
            for user in (pupil, other)
        ]
        self.block = Block.objects.create(
            material=self.lesson.material,
            position=0,
            visible=True,
            **gap("They ___ a film.", "saw"),
        )
        self.room = f"/api/room/{self.lesson.pk}/"
        self.preview = f"/api/preview/{self.lesson.pk}/"
        self.path = f"/api/adaptive/{self.lesson.pk}/"

    def post(self, client, url, status=200, **payload):
        result = client.post(url, {"id": self.block.pk} | payload, content_type="application/json")
        self.assertEqual(result.status_code, status, result.content)
        if status != 200:
            self.assertEqual(set(result.json()), {"error"})
        return result.json()

    def assign(self, config=CONFIG, status=200, **extra):
        return self.post(
            self.teacher,
            self.room + "assign/",
            status,
            version=0,
            skill="Past Simple",
            adaptive=config,
            **extra,
        )

    def root(self, value):
        self.block.refresh_from_db()
        self.post(self.client, self.room + "save/", version=self.block.version, value=value)
        return self.post(
            self.client,
            self.room + "submit/",
            version=self.block.version + 1,
            request_id=str(uuid4()),
        )["blocks"][0]

    def start(self, config=CONFIG):
        self.assign(config)
        self.root("see")
        return self.root("saw")["adaptive"]

    def step(self, action, step, version, status=200, **payload):
        return self.post(
            self.client, f"{self.path}{action}/", status, step=step, version=version, **payload
        )

    def test_identical_choice_instructions_can_introduce_different_questions(self):
        a = SECOND | {
            "prompt": "Choose the sentence",
            "choices": ["She works", "She work"],
            "accepted": ["She works"],
        }
        b = a | {"choices": ["They works", "They work"], "accepted": ["They work"]}
        self.assign(CONFIG | {"steps": [a, a | {"choices": a["choices"][::-1]}]}, 400)
        self.assign(CONFIG | {"steps": [a, b], "warmup": SECOND | {"prompt": a["prompt"]}})
        self.assertEqual(len(Adaptation.objects.get().steps), 2)

    def test_incomplete_or_duplicate_content_rolls_back_assignment(self):
        for config in (
            False,
            {},
            CONFIG | {"steps": [FIRST]},
            CONFIG | {"steps": [FIRST, SECOND, THIRD, WARMUP]},
            CONFIG | {"steps": [FIRST, FIRST | {"prompt": " THEY   ___ ME YESTERDAY. "}]},
            CONFIG | {"steps": [FIRST, gap(self.block.prompt, "duplicate")]},
            CONFIG | {"steps": [FIRST, SECOND | {"accepted": ["unknown"]}]},
            CONFIG | {"steps": [FIRST, SECOND | {"kind": "open"}]},
            CONFIG | {"steps": [FIRST, SECOND | {"value": "pre-filled"}]},
            CONFIG | {"warmup": FIRST},
            CONFIG | {"explanation": "   "},
            CONFIG | {"hint": 123},
        ):
            with self.subTest(config=config):
                self.assign(config, 400, fresh=True)
                self.block.refresh_from_db()
                self.assertFalse(self.block.homework or self.block.snapshots.exists())
                self.assertFalse(Adaptation.objects.exists())
        self.block.kind = "open"
        self.block.save()
        self.assign(CONFIG, 400)
        self.assign(None)
        self.assertIsNone(self.root("My answer").get("adaptive"))
        self.assertFalse(Adaptation.objects.exists())

    def test_correct_first_homework_attempt_skips_branch_even_after_class_errors(self):
        self.root("see")
        self.post(
            self.teacher,
            self.room + "assign/",
            version=2,
            fresh=True,
            adaptive=CONFIG,
            skill="Past Simple",
        )
        branch = self.root("SAW")["adaptive"]
        self.assertEqual(branch["steps"], [])
        self.assertFalse(branch["pending"] or branch["explanation"])
        self.assertEqual(Adaptation.objects.get().failures, 0)
        self.step("save", 1, 0, 409, value="early")
        self.step("submit", 1, 0, 409, request_id="early")
        self.assertFalse(AdaptiveAttempt.objects.exists())

    def test_continuing_class_answer_does_not_expose_new_homework_hint(self):
        self.block.hint = "Class hint"
        self.block.hint_shown = True
        self.block.value = "see"
        self.block.save()
        self.assign(fresh=False)
        student = self.client.get(self.room).json()["blocks"][0]
        self.assertEqual(student["value"], "see")
        self.assertFalse(student["hint"] or student["hint_shown"])
        self.assertEqual(self.root("see")["hint"], CONFIG["hint"])

    def test_choice_without_hint_counts_help_only_after_explanation(self):
        self.block.kind = "choice"
        self.block.choices = ["saw", "seen", "see"]
        self.block.save()
        self.assign(CONFIG | {"hint": "", "warmup": None})
        first = self.root("see")
        self.assertFalse(first["hint_shown"] or first["adaptive"]["explanation"])
        second = self.root("seen")
        self.assertEqual(second["adaptive"]["explanation"], CONFIG["explanation"])
        corrected = self.root("saw")
        self.assertEqual([a["assisted"] for a in corrected["attempts"]], [False, False, True])
        self.assertTrue(corrected["adaptive"]["pending"])
        self.assertIsNone(adaptive.warmup(self.block))

    def test_teacher_accepting_an_error_does_not_release_questions(self):
        self.assign()
        answer = self.root("see")
        self.post(
            self.teacher, self.room + "feedback/", version=answer["version"], comment="OK", redo=False
        )
        current = self.client.get(self.room).json()["blocks"][0]
        self.assertEqual(current["status"], "accepted")
        self.assertFalse(current["adaptive"]["steps"] or current["adaptive"]["pending"])
        self.step("save", 1, 0, 409, value="too soon")

    def test_only_correction_releases_first_question_and_only_one_at_a_time(self):
        teacher = self.assign()["blocks"][0]["adaptive"]
        self.assertEqual([q["accepted"] for q in teacher["steps"]], [["called"], ["went"]])
        self.assertEqual(teacher["warmup"], clean_block(WARMUP))
        self.assertEqual(adaptive.warmup(self.block), clean_block(WARMUP))
        for client, url in ((self.client, self.room), (self.teacher, self.preview)):
            before = client.get(url).json()
            for secret in (
                FIRST["prompt"],
                SECOND["prompt"],
                WARMUP["prompt"],
                CONFIG["hint"],
                CONFIG["explanation"],
            ):
                self.assertNotIn(secret, str(before))
        self.post(self.client, self.room + "hint/", 400)
        first = self.root("see")
        self.assertEqual(first["hint"], CONFIG["hint"])
        self.assertFalse(first["attempts"][0]["assisted"])
        self.assertEqual(first["adaptive"]["explanation"], "")
        self.assertEqual(first["adaptive"]["steps"], [])
        retry = self.post(
            self.client,
            self.room + "submit/",
            version=first["version"] - 1,
            request_id=Attempt.objects.get().request_id,
        )
        self.assertEqual(retry["blocks"][0]["adaptive"], first["adaptive"])
        self.assertEqual(Adaptation.objects.get().failures, 1)
        second = self.root("seen")
        self.assertTrue(second["attempts"][-1]["assisted"])
        self.assertEqual(second["adaptive"]["explanation"], CONFIG["explanation"])
        self.assertEqual(second["adaptive"]["steps"], [])
        self.step("save", 1, 0, 409, value="too soon")
        corrected = self.root("saw")
        self.assertEqual(corrected["status"], "correct")
        row = corrected["adaptive"]
        self.assertTrue(row["pending"])
        self.assertEqual(len(row["steps"]), 1)
        self.assertEqual(row["steps"][0]["prompt"], FIRST["prompt"])
        for secret in ("accepted", "called", FIRST["hint"], SECOND["prompt"], WARMUP["prompt"]):
            self.assertNotIn(secret, str(row))
        self.step("save", 2, 0, 409, value="go")
        self.step("submit", 2, 0, 409, request_id="skip")
        self.step("submit", 1, 0, 400, request_id="empty")
        self.assertFalse(AdaptiveAttempt.objects.exists())

    def test_draft_private_in_room_preview_dashboard_and_mcp_and_stale_tabs_conflict(self):
        self.start()
        with patch("studio.live.notify") as notify:
            saved = self.step("save", 1, 0, value="secret draft")
            notify.assert_not_called()
        self.assertEqual(saved, self.client.get(self.room).json()["blocks"][0]["adaptive"])
        self.assertEqual(saved["version"], 1)
        self.step("save", 1, 0, 409, value="late")
        self.step("submit", 1, 0, 409, request_id="late")
        self.assertFalse(AdaptiveAttempt.objects.exists())
        self.assertEqual(Adaptation.objects.get().value, "secret draft")
        for url in (self.room, self.preview):
            row = self.teacher.get(url).json()["blocks"][0]["adaptive"]
            self.assertEqual((row["value"], row["version"]), ("", 0))
            self.assertNotIn("secret draft", str(row))
        for client in (self.teacher, self.client, self.admin):
            state = client.get("/api/state/").json()
            self.assertNotIn("secret draft", str(state))
            self.assertNotIn(SECOND["prompt"], str(state))
        for tool in ("get_lesson", "list_homework", "get_submitted_answers"):
            result = mcp_tools.read_materials(
                tool, {"lesson_id": self.lesson.id}, SimpleNamespace(read_answers=True)
            )
            for secret in ("secret draft", FIRST["prompt"], SECOND["prompt"], WARMUP["prompt"]):
                self.assertNotIn(secret, json.dumps(result))

    def test_correcting_steps_keeps_original_grade_and_supports_three_questions(self):
        self.start(CONFIG | {"steps": [FIRST, SECOND, THIRD]})
        self.step("save", 1, 0, value="call")
        with patch("studio.live.notify") as notify:
            wrong = self.step("submit", 1, 1, request_id="one")
            self.assertEqual(wrong, self.step("submit", 1, 1, request_id="one"))
            notify.assert_called_once_with(self.lesson.pk)
        self.assertEqual(wrong["steps"][0]["hint"], FIRST["hint"])
        self.assertEqual(wrong["steps"][0]["attempts"][0]["receipt"], "one")
        self.assertNotContains(self.teacher.get(self.room), '"receipt"')
        self.assertNotContains(self.teacher.get(self.preview), '"receipt"')
        self.assertEqual(wrong["steps"][0]["attempts"][0]["skill"], "Past Simple")
        self.assertEqual(len(wrong["steps"]), 1)
        self.step("save", 1, 2, value=" CALLED ")
        checked = self.step("submit", 1, 3, request_id="two")
        self.assertEqual([a["assisted"] for a in checked["steps"][0]["attempts"]], [False, True])
        self.assertEqual(checked["completed"], 1)
        self.assertEqual(checked["value"], "")
        self.assertEqual(checked["steps"][1]["choices"], SECOND["choices"])
        self.assertNotIn("accepted", str(checked))
        self.assertNotIn(THIRD["prompt"], str(checked))
        self.assertNotIn(SECOND["hint"], str(checked))
        self.step("save", 1, 4, 409, value="late change")
        self.step("save", 2, 4, 400, value="invalid")
        self.step("save", 2, 4, value="went")
        self.step("submit", 2, 5, 409, request_id="two")
        unlocked = self.step("submit", 2, 5, request_id="three")
        self.assertEqual(unlocked["steps"][2]["prompt"], THIRD["prompt"])
        self.assertNotIn(WARMUP["prompt"], str(unlocked))
        self.step("save", 3, 6, value="woke")
        done = self.step("submit", 3, 7, request_id="four")
        self.assertFalse(done["pending"])
        self.assertEqual(done["completed"], 3)
        self.assertEqual(done, self.step("submit", 1, 1, request_id="one"))
        self.step("save", 3, 8, 409, value="late")
        self.assertEqual(AdaptiveAttempt.objects.count(), 4)
        self.assertEqual(Block.objects.count(), 1)
        self.assertEqual(list(Attempt.objects.values_list("correct", flat=True)), [False, True])
        self.block.refresh_from_db()
        self.assertEqual((self.block.value, self.block.status), ("saw", "correct"))
        self.assertFalse(adaptive.pending(self.block))

    def test_feedback_and_comments_survive_concurrent_work(self):
        self.start()
        self.step("save", 1, 0, value="call")
        self.step("submit", 1, 1, request_id="one")
        self.step("save", 1, 2, value="private correction")
        comment = {
            "attempt_id": AdaptiveAttempt.objects.get().pk,
            "previous_comment": "",
            "comment": "Review this verb",
        }
        path = self.path + "comment/"
        self.post(self.client, path, 403, **comment)
        self.post(self.teacher, path, 404, **(comment | {"attempt_id": comment["attempt_id"] + 1}))
        saved = self.post(self.teacher, path, **comment)
        self.assertNotIn("private correction", str(saved))
        self.assertEqual(saved, self.post(self.teacher, path, **comment))
        self.post(self.teacher, path, 409, **(comment | {"comment": "Changed in another tab"}))
        self.block.refresh_from_db()
        self.post(
            self.teacher, self.room + "feedback/", version=self.block.version, comment="Again", redo=True
        )
        again = self.root("saw")["adaptive"]
        self.assertEqual(again["value"], "private correction")
        self.assertEqual(again["steps"][0]["attempts"][0]["comment"], comment["comment"])
        self.assertEqual(again["version"], 3)
        self.block.refresh_from_db()
        self.post(
            self.teacher,
            self.room + "feedback/",
            version=self.block.version,
            comment="Great",
            redo=False,
        )
        self.step("save", 1, 3, value="called")
        self.assertEqual(self.step("submit", 1, 4, request_id="two")["completed"], 1)
        self.block.refresh_from_db()
        self.assertEqual(self.block.status, "accepted")
        self.assertTrue(adaptive.pending(self.block))

    def test_role_visibility_and_lesson_are_checked_on_every_write(self):
        self.start()
        payload = {"step": 1, "version": 0, "value": "forged"}
        path = self.path + "save/"
        for client, status in (
            (self.teacher, 403),
            (self.other, 404),
            (self.admin, 404),
            (Client(), 401),
        ):
            self.post(client, path, status, **payload)
        self.post(self.other, f"/api/adaptive/{self.unrelated.id}/save/", 404, **payload)
        self.post(self.client, self.room + "assign/", 403, adaptive=CONFIG, version=0)
        self.post(self.client, path, 400, **payload, completed=2)
        self.assertEqual(self.other.get(self.room).status_code, 404)
        self.assertEqual(self.admin.get(self.room).status_code, 404)
        self.assertEqual(self.client.get(self.preview).status_code, 403)
        self.assertEqual(self.client.get(path).status_code, 405)
        for obj, key, value in (
            (self.lesson.student, "archived", True),
            (self.lesson.material, "published", False),
            (self.block, "archived", True),
            (self.block, "visible", False),
        ):
            setattr(obj, key, value)
            obj.save(update_fields=[key])
            self.post(self.client, path, 404, **payload)
            setattr(obj, key, not value)
            obj.save(update_fields=[key])
        self.assertEqual(Adaptation.objects.get().version, 0)
        self.assertFalse(AdaptiveAttempt.objects.exists())
