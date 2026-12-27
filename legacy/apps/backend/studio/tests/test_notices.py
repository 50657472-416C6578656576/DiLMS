from datetime import timedelta

from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.utils import timezone

from studio.models import Attempt, Block, ReadNotice, Student, Studio, SupportAdmin

from .test_cycle import post
from .test_vocabulary import lesson


class Inbox(TestCase):
    def setUp(self):
        owner, user, admin, other = (
            User.objects.create_user(username=s) for s in ["teacher", "pupil", "admin", "other"]
        )
        self.client.force_login(owner)
        self.pupil, self.admin, self.other = Client(), Client(), Client()
        self.pupil.force_login(user)
        self.admin.force_login(admin)
        self.other.force_login(other)
        Studio.objects.create(owner=owner, name="Teacher", teacher="Coach", timezone="UTC")
        SupportAdmin.objects.create(user=admin)
        self.student = Student.objects.create(name="Learner", timezone="Asia/Shanghai", user=user)
        Student.objects.create(name="Other", timezone="UTC", user=other)
        self.lesson = lesson(self.student)
        self.lesson.start = timezone.now() + timedelta(hours=1)
        self.lesson.save()
        self.task = Block.objects.create(
            material=self.lesson.material,
            position=1,
            prompt="Tell a story",
            visible=True,
            homework=True,
            kind="voice",
        )

    def state(self, client):
        return client.get("/api/state/").json()

    def test_only_the_published_report_generates_a_pupil_notice(self):
        def notices():
            return [r for r in self.state(self.pupil)["notices"] if r["kind"] == "report"]

        def update(action, revision):
            payload = {"revision": revision}
            if action != "withdraw":
                payload["draft"] = {
                    "achievements": f"Report edition {revision}",
                    "recommendations": "Read every day",
                    "goals": "One book",
                }
            response = post(self.client, f"reports/{self.student.pk}/2030-07/{action}", **payload)
            self.assertEqual(response.status_code, 200)

        update("save", 0)
        self.assertEqual(notices(), [])
        update("publish", 1)
        notice = notices()[0]
        self.assertEqual(notice["month"], "2030-07")
        self.assertNotIn("Report edition", str(notice))
        self.assertNotIn(notice, self.state(self.other)["notices"])
        post(self.pupil, "read-notices", keys=[notice["key"]])
        update("save", 2)
        self.assertTrue(notices()[0]["read"])
        update("publish", 3)
        self.assertFalse(notices()[0]["read"])
        update("withdraw", 4)
        self.assertEqual(notices(), [])

    def test_support_never_has_learner_access_even_with_an_overlapping_role(self):
        SupportAdmin.objects.all().delete()
        SupportAdmin.objects.create(user=self.student.user)
        for route in ["reports/{}/2030-07", "progress/{}/2030-07", "independent/{}"]:
            self.assertEqual(
                self.pupil.get("/api/" + route.format(self.student.pk) + "/").status_code, 404
            )

    def test_scoped_profile_and_inbox(self):
        for field in ("profession", "preferences", "interests"):
            value = "private-" + field
            data = {"id": self.student.pk, "field": field, "previous": "", "value": value}
            state = post(self.client, "student-field", **data)
            self.assertContains(state, value)
            self.assertEqual(
                post(self.client, "student-field", **(data | {"value": "overwrite"})).status_code, 409
            )
            for role in (self.pupil, self.admin, self.other):
                self.assertNotContains(role.get("/api/state/"), value)
                self.assertEqual(post(role, "student-field", **data).status_code, 403)
        pupil = self.state(self.pupil)
        self.assertNotIn("billing_reminders", pupil)
        self.assertNotIn("changes", pupil["lessons"][0])
        self.assertNotIn("notices", self.state(self.admin))
        self.assertEqual(self.state(self.other)["notices"], [])
        rows = pupil["notices"]
        self.assertEqual({row["kind"] for row in rows}, {"lesson", "assigned"})
        keys = [row["key"] for row in rows]
        self.assertEqual(post(self.admin, "read-notices", keys=keys).status_code, 403)
        post(self.other, "read-notices", keys=keys)
        self.assertFalse(ReadNotice.objects.exists())
        for _ in range(2):
            marked = post(self.pupil, "read-notices", keys=keys).json()["notices"]
            self.assertTrue(all(i["read"] for i in marked))
        self.assertEqual(ReadNotice.objects.count(), 2)
        self.assertFalse(self.state(self.client)["notices"][0]["read"])
        self.lesson.start = timezone.now() + timedelta(minutes=10)
        self.lesson.save()
        self.assertEqual(self.state(self.pupil)["notices"][0]["kind"], "soon")
        self.lesson.material.published = False
        self.lesson.material.save()
        self.assertEqual(self.state(self.pupil)["notices"], [])
        self.student.archived = True
        self.student.save()
        self.assertEqual(self.state(self.client)["notices"], [])

    def test_answer_review_and_return_refresh_the_notice_without_exposing_text(self):
        self.task.value = "Unsubmitted test"
        self.task.save()
        self.assertNotIn("submitted", [n["kind"] for n in self.state(self.client)["notices"]])
        self.task.status = "submitted"
        self.task.save()
        Attempt.objects.create(
            block=self.task, homework=True, request_id="voice", value="Voice answer", assisted=False
        )
        teacher = self.state(self.client)["notices"]
        self.assertIn("submitted", [n["kind"] for n in teacher])
        self.assertNotIn("Voice answer", str(teacher))
        for redo, kind in [(True, "redo"), (False, "checked")]:
            self.task.status = "submitted"
            self.task.save()
            result = post(
                self.client,
                f"room/{self.lesson.pk}/feedback",
                id=self.task.pk,
                version=self.task.version,
                comment="Teacher comment",
                redo=redo,
            )
            self.assertEqual(result.status_code, 200)
            self.task.refresh_from_db()
            rows = self.state(self.pupil)["notices"]
            self.assertIn(kind, [n["kind"] for n in rows])
            self.assertNotIn("Teacher comment", str(rows))
