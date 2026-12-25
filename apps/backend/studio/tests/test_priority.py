from django.contrib.auth.models import User
from django.test import Client, TestCase

from studio.models import Attempt, Block, Student, Studio, SupportAdmin

from .test_cycle import post
from .test_vocabulary import lesson


class Priorities(TestCase):
    def setUp(self):
        teacher, student, support, outsider = (
            User.objects.create_user(username=role)
            for role in ["teacher", "student", "support", "outsider"]
        )
        self.client.force_login(teacher)
        Studio.objects.create(owner=teacher, name="Test", teacher="T", timezone="UTC")
        SupportAdmin.objects.create(user=support)
        self.student, self.admin, self.other = Client(), Client(), Client()
        for client, user in zip(
            [self.student, self.admin, self.other], [student, support, outsider], strict=True
        ):
            client.force_login(user)
        self.lesson = lesson(Student.objects.create(user=student, name="A", timezone="UTC"))
        self.route = f"room/{self.lesson.pk}"
        self.first, self.second = [
            Block.objects.create(
                material=self.lesson.material,
                kind="gap",
                prompt=p,
                position=i,
                visible=True,
                skill="Sentences",
                accepted=["give"],
            )
            for i, p in enumerate(["Please ___", "I ___"])
        ]

    def assign(self, block, **data):
        return post(self.client, self.route + "/assign", id=block.pk, version=block.version, **data)

    def test_priority_changes_are_scoped_and_do_not_overwrite_student_drafts(self):
        self.assertEqual(self.assign(self.first, priority=True).status_code, 200)
        self.assertEqual(self.assign(self.second, priority=True).status_code, 409)
        self.assertEqual(self.assign(self.second).status_code, 200)
        route = self.route + "/priority"
        target = {"id": self.second.pk, "priority": True, "previous_priority": self.first.pk}
        for client in (self.student, self.other, self.admin):
            self.assertIn(post(client, route, **target).status_code, [403, 404])
        self.assertEqual(
            post(
                self.student,
                self.route + "/save",
                id=self.second.pk,
                version=1,
                value="not-submitted-123",
            ).status_code,
            200,
        )
        for _ in range(2):
            updated = post(self.client, route, **target)
            self.assertEqual(updated.status_code, 200)
            self.assertNotContains(updated, "not-submitted-123")
        self.assertEqual(
            post(
                self.client, route, id=self.first.pk, priority=True, previous_priority=None
            ).status_code,
            409,
        )
        self.second.refresh_from_db()
        self.assertEqual(self.second.value, "not-submitted-123")
        self.assertEqual(self.second.version, 2)
        tasks = self.student.get("/api/state/").json()["tasks"]
        self.assertEqual([task["id"] for task in tasks if task["priority"]], [self.second.pk])
        self.assertNotIn("not-submitted-123", str(tasks))
        self.lesson.material.published = False
        self.lesson.material.save()
        self.assertFalse(self.student.get("/api/state/").json()["tasks"])

    def test_comments_per_attempt_and_historical_skill(self):
        def answer(value):
            self.first.refresh_from_db()
            self.assertEqual(
                post(
                    self.student,
                    self.route + "/save",
                    id=self.first.pk,
                    version=self.first.version,
                    value=value,
                ).status_code,
                200,
            )
            self.assertEqual(
                post(
                    self.student,
                    self.route + "/submit",
                    id=self.first.pk,
                    version=self.first.version + 1,
                    request_id=value,
                ).status_code,
                200,
            )
            self.first.refresh_from_db()
            return Attempt.objects.latest("pk")

        spoken = answer("take")
        self.assertEqual(self.assign(self.first, skill="Communication", fresh=True).status_code, 200)
        written = answer("give")
        self.assertEqual([spoken.skill, written.skill], ["Sentences", "Communication"])
        route = self.route + "/comment"
        data = {"attempt_id": spoken.pk, "previous_comment": "", "comment": "Look again"}
        self.assertEqual(post(self.student, route, id=self.first.pk, **data).status_code, 403)
        self.assertEqual(post(self.client, route, id=self.second.pk, **data).status_code, 404)
        for _ in range(2):
            self.assertEqual(post(self.client, route, id=self.first.pk, **data).status_code, 200)
        self.assertEqual(
            post(self.client, route, id=self.first.pk, **(data | {"comment": "stale"})).status_code, 409
        )
        state = self.student.get(f"/api/{self.route}/").json()["blocks"][0]
        self.assertEqual([a["comment"] for a in state["attempts"]], ["Look again", ""])
        self.assertEqual((state["comment"], state["status"]), ("", "correct"))
