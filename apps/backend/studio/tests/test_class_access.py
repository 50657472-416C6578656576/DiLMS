from datetime import timedelta

from django.contrib.auth.models import User
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from studio.class_access import rtc_config
from studio.models import Student, Studio, SupportAdmin

from .test_cycle import post
from .test_vocabulary import lesson


class ClassAccessTests(TestCase):
    def setUp(self):
        owner, student, other, support = [
            User.objects.create_user(username=name)
            for name in ("teacher", "learner", "other", "support")
        ]
        Studio.objects.create(owner=owner, name="Test", teacher="Teacher", timezone="UTC")
        self.student = Student.objects.create(user=student, name="Learner", timezone="UTC")
        Student.objects.create(user=other, name="Other", timezone="UTC")
        SupportAdmin.objects.create(user=support)
        self.client.force_login(owner)
        self.pupil, self.other, self.admin = Client(), Client(), Client()
        for client, user in [(self.pupil, student), (self.other, other), (self.admin, support)]:
            client.force_login(user)
        self.lesson = lesson(self.student)
        self.route = f"room/{self.lesson.pk}"
        self.open = {"open": True, "epoch": 0, "revision": 0}

    def change(self, client, status=200, **actions):
        response = post(client, self.route + "/class", **(self.open | actions))
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def test_only_teacher_can_open_a_published_class_and_replay_cannot_reopen(self):
        self.change(self.pupil, 403)
        self.change(self.admin, 404)
        self.change(self.other, 404)
        self.change(Client(), 401)
        self.lesson.material.published = False
        self.lesson.material.save()
        self.change(self.client, 404)
        self.lesson.material.published = True
        self.lesson.material.save()
        self.change(self.client, 409, revision=1)
        opened = self.change(self.client)
        self.assertTrue(opened["open"])
        self.assertEqual(opened["epoch"], 1)
        self.change(self.client, 409)
        self.assertEqual(self.pupil.get("/api/" + self.route + "/").json()["classroom"], opened)
        self.assertNotIn("classroom", self.client.get(f"/api/preview/{self.lesson.pk}/").json())
        self.assertNotIn("iceServers", str(opened))
        self.change(self.client, 409, open=False)
        self.assertFalse(self.change(self.client, open=False, epoch=1)["open"])
        self.change(self.client, 409)
        self.assertEqual(self.change(self.client, epoch=2)["epoch"], 3)
        self.change(self.client, 409, open=False, epoch=1)

    def test_expiry_and_reschedule_invalidate_previous_epoch(self):
        self.change(self.client)
        self.lesson.refresh_from_db()
        self.lesson.class_until = timezone.now() - timedelta(seconds=1)
        self.lesson.save()
        self.assertEqual(post(self.pupil, self.route + "/call/join", epoch=1).status_code, 409)
        self.change(self.client, epoch=1)
        self.assertEqual(post(self.pupil, self.route + "/call/join", epoch=1).status_code, 409)
        result = post(
            self.client,
            "lesson",
            id=self.lesson.pk,
            revision=0,
            student=self.student.pk,
            source_timezone="UTC",
            date="2035-09-10",
            time="09:00",
            title="Rescheduled",
            duration=45,
            published=True,
        )
        self.assertEqual(result.status_code, 200)
        self.lesson.refresh_from_db()
        self.assertIsNone(self.lesson.class_until)
        self.assertEqual(self.lesson.class_epoch, 3)
        self.assertEqual(post(self.pupil, self.route + "/call/join", epoch=2).status_code, 409)
        self.change(self.client, 409, epoch=3)
        self.change(self.client, epoch=3, revision=1)

    @override_settings(
        RTC_RELAY_ONLY=True,
        RTC_TURN_SECRET="example-test-only" * 3,
        RTC_TURN_URLS=["turn:relay.example.test:3478?transport=udp"],
    )
    def test_only_an_active_participant_receives_short_lived_credentials(self):
        self.change(self.client)
        for viewer in (self.other, self.admin):
            response = post(viewer, self.route + "/call/join", epoch=1)
            self.assertEqual(response.status_code, 404)
            self.assertNotIn("credential", str(response.json()))
        joined = post(self.pupil, self.route + "/call/join", epoch=1).json()
        config = joined["config"]
        self.assertEqual(config["iceTransportPolicy"], "relay")
        self.assertNotIn("example-test-only", str(config))
        server = config["iceServers"][0]
        self.assertNotEqual(server["credential"], rtc_config()["iceServers"][0]["credential"])
        lifetime = int(server["username"].split(":")[0]) - timezone.now().timestamp()
        self.assertTrue(8100 < lifetime <= 10800)
