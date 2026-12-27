from unittest.mock import patch

from django.contrib.auth.models import User
from django.test import Client, TestCase

from studio.models import Block, Student, Studio, SupportAdmin

from .test_adaptive import CONFIG
from .test_cycle import post
from .test_vocabulary import lesson


class AssignmentFlow(TestCase):
    def setUp(self):
        teacher, pupil, other, admin = [
            User.objects.create_user(username=name) for name in ("teacher", "pupil", "other", "admin")
        ]
        Studio.objects.create(owner=teacher, name="Test", teacher="Tutor", timezone="UTC")
        SupportAdmin.objects.create(user=admin)
        Student.objects.create(user=other, name="Other", timezone="UTC")
        self.lesson = lesson(Student.objects.create(user=pupil, name="Pupil", timezone="UTC"))
        self.client.force_login(teacher)
        self.pupil, self.other, self.admin = Client(), Client(), Client()
        self.pupil.force_login(pupil)
        self.other.force_login(other)
        self.admin.force_login(admin)
        self.route = f"room/{self.lesson.pk}"
        self.block = Block.objects.create(
            material=self.lesson.material,
            position=0,
            kind="gap",
            prompt="I ___ home.",
            accepted=["walked"],
        )
        self.hidden = {"version": 0, "previous_visible": False, "reveal_on_assign": True}

    def act(self, client, action, status=200, **data):
        result = post(client, f"{self.route}/{action}", id=self.block.pk, **data)
        self.assertEqual(result.status_code, status, result.content)
        return result.json()

    def test_only_teacher_can_release_one_exercise_as_homework(self):
        Block.objects.create(material=self.lesson.material, position=1, kind="text", prompt="Private")
        url = f"/api/{self.route}/"
        self.assertEqual(self.pupil.get(url).json()["blocks"], [])
        for client, status in ((self.pupil, 403), (self.other, 404), (self.admin, 404)):
            self.act(client, "assign", status, **self.hidden)
        with patch("studio.live.publish") as publish, self.captureOnCommitCallbacks(execute=True):
            self.act(
                self.client, "assign", **self.hidden, priority=True, due="2031-02-12", adaptive=CONFIG
            )
            self.act(self.client, "assign", 409, **self.hidden)
            self.act(self.client, "assign", 400, version=1)
            self.act(self.client, "reveal", 400, visible=False)
        publish.assert_called_once_with(f"room.{self.lesson.pk}", "changed")
        (block,) = self.pupil.get(url).json()["blocks"]
        self.assertTrue(block["homework"] and block["visible"] and block["priority"])
        self.assertEqual((block["id"], block["version"], block["due"]), (self.block.pk, 1, "2031-02-12"))
        self.assertNotIn("accepted", block)
        self.assertNotIn(CONFIG["explanation"], str(block))
        tasks = self.pupil.get("/api/state/").json()["tasks"]
        self.assertEqual([task["id"] for task in tasks], [self.block.pk])
        for client in (self.other, self.admin):
            self.assertEqual(client.get(url).status_code, 404)

    def test_failed_assignment_never_reveals_block_or_publishes_material(self):
        with patch("studio.live.publish") as publish, self.captureOnCommitCallbacks(execute=True):
            for data, status in (
                ({"version": 0}, 400),
                ({"version": 0, "previous_visible": False}, 400),
                ({"version": 0, "reveal_on_assign": True}, 409),
                (self.hidden | {"previous_visible": True}, 409),
                (self.hidden | {"version": 1}, 409),
                (self.hidden | {"reveal_on_assign": "yes"}, 400),
                (self.hidden | {"due": "2031-02-31"}, 400),
                (self.hidden | {"adaptive": {}}, 400),
                (self.hidden | {"priority": True, "previous_priority": 123, "adaptive": CONFIG}, 409),
            ):
                with self.subTest(data=data):
                    self.act(self.client, "assign", status, fresh=True, **data)
                    self.block.refresh_from_db()
                    self.assertFalse(self.block.visible or self.block.homework or self.block.version)
                    self.assertFalse(self.block.snapshots.exists() or hasattr(self.block, "adaptation"))
            self.lesson.material.published = False
            self.lesson.material.save()
            self.act(self.client, "assign", 409, **self.hidden)
        publish.assert_not_called()
        self.lesson.material.refresh_from_db()
        self.block.refresh_from_db()
        self.assertFalse(self.lesson.material.published or self.block.visible or self.block.homework)

    def test_only_exercises_and_current_visibility_are_eligible(self):
        self.block.kind = "text"
        self.block.save()
        self.act(self.client, "assign", 400, **self.hidden)
        self.block.refresh_from_db()
        self.assertFalse(self.block.visible or self.block.homework)
        self.block.kind = "gap"
        self.block.save()
        self.act(self.client, "reveal", visible=True)
        self.act(self.client, "assign", 409, **self.hidden)
        self.act(self.client, "assign", version=0)

    def test_feedback_for_an_incorrect_attempt_cannot_move_to_a_retry(self):
        self.act(self.client, "assign", **self.hidden)
        self.act(self.pupil, "save", value="walk", version=1)
        self.act(self.pupil, "submit", request_id="first", version=2)
        old = {"version": 3, "comment": "Review the tense", "redo": False}
        self.act(self.pupil, "save", value="walked", version=3)
        self.act(self.client, "feedback", 409, **old)
        self.act(self.pupil, "submit", request_id="retry", version=4)
        self.act(self.client, "feedback", 409, **old)
        block = self.pupil.get(f"/api/{self.route}/").json()["blocks"][0]
        self.assertEqual((block["status"], block["comment"]), ("correct", ""))
        self.assertEqual([attempt["comment"] for attempt in block["attempts"]], ["", ""])
