import tempfile
from datetime import UTC, datetime, timedelta

from django.contrib.auth.models import User
from django.core.cache import cache
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import Client, TestCase, override_settings

from studio.models import Attempt, Block, Lesson, Material, Student, Studio


def post(client, route, **data):
    return client.post("/api/" + route + "/", data, content_type="application/json")


@override_settings(SETUP_TOKEN="example-setup-token-for-tests-only")
class Registration(TestCase):
    def setUp(self):
        cache.clear()

    def test_setup_invite_archive(self):
        creds = {
            "username": "teacher",
            "password": "test-only-pass",
            "name": "Instructor",
            "studio": "Tea",
            "timezone": "UTC",
        }
        self.assertEqual(post(self.client, "setup", **creds, token="bad").status_code, 403)
        self.assertFalse(Studio.objects.exists())
        self.assertTrue(
            post(self.client, "setup", **creds, token="example-setup-token-for-tests-only").json()["me"][
                "teacher"
            ]
        )
        self.assertEqual(
            post(Client(), "setup", **creds, token="example-setup-token-for-tests-only").status_code, 403
        )
        student = post(self.client, "student", name="Anna", timezone="UTC", notes="secret").json()[
            "students"
        ][0]
        pk = student["id"]
        old = post(self.client, "invite", student=pk).json()["token"]
        new = post(self.client, "invite", student=pk).json()["token"]
        pupil = Client()
        join = {"username": "anna", "password": "test-student-pass", "timezone": "Europe/Moscow"}
        self.assertEqual(post(pupil, "join", **join, token=old).status_code, 403)
        response = post(pupil, "join", **join, token=new)
        self.assertFalse(response.json()["me"]["teacher"])
        self.assertNotContains(response, "secret")
        self.assertEqual(post(Client(), "join", **join, token=new).status_code, 403)
        self.assertEqual(post(pupil, "student", name="any").status_code, 403)
        self.assertEqual(post(self.client, "student", **{**student, "archived": True}).status_code, 200)
        self.assertIsNone(pupil.get("/api/state/").json()["me"])
        self.assertEqual(post(pupil, "login", **join).status_code, 401)
        post(self.client, "student", **student)
        self.assertIsNone(pupil.get("/api/state/").json()["me"])
        self.assertEqual(post(pupil, "login", **join).status_code, 200)

    def test_csrf_required(self):
        client = Client(enforce_csrf_checks=True)
        client.get("/api/state/")
        self.assertIn("csrftoken", client.cookies)
        self.assertEqual(post(client, "setup").status_code, 403)


class Cycle(TestCase):
    def setUp(self):
        owner = User.objects.create_user(username="owner")
        Studio.objects.create(owner=owner, name="Class", teacher="Tutor", timezone="Asia/Almaty")
        self.client.force_login(owner)
        self.pupil, self.other = Client(), Client()
        for name, client in [("anna", self.pupil), ("other", self.other)]:
            user = User.objects.create_user(username=name)
            client.force_login(user)
            Student.objects.create(
                name=name, timezone="Europe/Moscow", user=user, link="https://example.com/call"
            )
        self.student = Student.objects.get(name="anna")
        self.lesson = Lesson.objects.create(
            student=self.student,
            start=datetime(2031, 1, 1, tzinfo=UTC),
            duration=60,
            material=Material.objects.create(title="Updates", private_note="confidential"),
        )
        self.path = f"room/{self.lesson.pk}"
        self.block = Block.objects.create(
            kind="gap",
            prompt="The app does not ___",
            accepted=["open", "launch"],
            hint="Use infinitive",
            material=self.lesson.material,
            position=0,
        )
        self.bid = self.block.pk

    def send(self, client, action, **data):
        return post(client, self.path + "/" + action, id=self.bid, **data)

    def show(self):
        self.assertEqual(self.send(self.client, "reveal", visible=True).status_code, 200)

    def get_room(self, client):
        return client.get(f"/api/{self.path}/")

    def test_privacy_version_and_retries(self):
        self.assertEqual(self.get_room(self.other).status_code, 404)
        self.assertEqual(self.get_room(self.pupil).json()["blocks"], [])
        self.assertEqual(self.send(self.pupil, "save", value="open", version=0).status_code, 404)
        self.show()
        room = self.get_room(self.pupil)
        self.assertNotContains(room, "confidential")
        self.assertNotContains(room, "launch")
        self.assertNotContains(room, "infinitive")
        self.assertEqual(self.send(self.pupil, "reveal", visible=False).status_code, 403)
        self.assertEqual(self.send(self.pupil, "save", value="opens", version=0).status_code, 200)
        self.assertEqual(self.send(self.pupil, "save", value="stale", version=0).status_code, 409)
        self.assertEqual(self.get_room(self.client).json()["blocks"][0]["value"], "opens")
        for _ in range(2):
            r = self.send(self.pupil, "submit", request_id="retry", version=1)
            self.assertEqual(r.json()["blocks"][0]["status"], "incorrect")
        self.assertEqual(Attempt.objects.count(), 1)
        self.send(self.pupil, "save", value="  OPEN ", version=2)
        r = self.send(self.pupil, "submit", request_id="correct", version=3)
        self.assertEqual(r.json()["blocks"][0]["status"], "correct")
        self.assertEqual(list(Attempt.objects.values_list("assisted", flat=True)), [False, True])
        self.assertEqual(self.send(self.client, "delete").status_code, 400)

    def test_homework_and_feedback(self):
        self.block.kind = "open"
        self.block.save()
        self.show()
        self.send(self.pupil, "save", value="start", version=0)
        self.assertEqual(self.send(self.client, "assign", fresh=True, version=0).status_code, 409)
        self.send(self.client, "assign", fresh=False, version=1, due="2031-02-11")
        self.assertEqual(self.get_room(self.pupil).json()["blocks"][0]["value"], "start")
        self.send(self.pupil, "save", value="My private draft", version=2)
        self.assertNotContains(self.get_room(self.client), "My private draft")
        self.assertNotContains(self.client.get(f"/api/preview/{self.lesson.pk}/"), "My private draft")
        self.send(self.pupil, "submit", version=3, request_id="one")
        self.assertEqual(self.get_room(self.client).json()["blocks"][0]["value"], "My private draft")
        self.send(self.client, "feedback", redo=True, version=4, comment="Elaborate")
        self.send(self.pupil, "save", version=5, value="Updated")
        self.send(self.pupil, "submit", version=6, request_id="two")
        self.assertEqual(
            self.send(self.client, "feedback", version=4, redo=False, comment="stale").status_code, 409
        )
        self.send(self.client, "feedback", version=7, redo=False, comment="Great!")
        self.assertEqual(
            list(Attempt.objects.values_list("comment", flat=True)), ["Elaborate", "Great!"]
        )
        self.send(self.client, "review", review=True)
        self.assertTrue(self.client.get("/api/state/").json()["tasks"][0]["review"])
        self.assertFalse(self.pupil.get("/api/state/").json()["tasks"][0]["review"])

    def test_new_attempt(self):
        self.show()
        self.send(self.pupil, "save", version=0, value="started in class")
        self.send(self.client, "assign", fresh=True, version=1)
        b = self.get_room(self.pupil).json()["blocks"][0]
        self.assertEqual((b["value"], b["class_answer"]), ("", "started in class"))

    def test_notes_and_files(self):
        self.send(
            self.client, "notes", summary="Class summary", private_note="Teacher only", note_version=0
        )
        self.assertEqual(
            self.send(self.client, "notes", summary="stale", note_version=0).status_code, 409
        )
        self.assertContains(self.get_room(self.pupil), "Class summary")
        self.assertNotContains(self.get_room(self.pupil), "Teacher only")
        with tempfile.TemporaryDirectory() as tmp, override_settings(MEDIA_ROOT=tmp):
            response = self.client.post(
                f"/api/{self.path}/block/",
                {
                    "kind": "file",
                    "visible": "false",
                    "prompt": "PDF",
                    "file": SimpleUploadedFile("guide.pdf", b"%PDF-1.4 example"),
                },
            )
            self.assertEqual(response.status_code, 200)
            b = Block.objects.get(kind="file")
            route = f"/api/file/{b.pk}/"
            self.assertEqual(self.pupil.get(route).status_code, 404)
            post(self.client, self.path + "/reveal", id=b.pk, visible=True)
            self.assertEqual(self.other.get(route).status_code, 404)
            self.assertIn("attachment", self.pupil.get(route)["Content-Disposition"])

    def test_schedule(self):
        data = {
            "student": self.student.pk,
            "month": "2027-02",
            "goal": "Updates",
            "weekdays": [1, 3],
            "time": "12:00",
            "duration": 60,
        }
        self.assertEqual(post(self.client, "plan", **data).status_code, 200)
        self.assertEqual(post(self.client, "plan", **data).status_code, 409)
        monthly = Lesson.objects.filter(start__year=2027).order_by("start")
        self.assertEqual(monthly.count(), 8)
        self.assertEqual(monthly[2].start, datetime(2027, 2, 9, 7, tzinfo=UTC))
        self.assertEqual(len(self.pupil.get("/api/state/").json()["lessons"]), 1)
        change = {
            "student": self.student.pk,
            "id": monthly[2].pk,
            "title": "Updates",
            "date": "2027-02-10",
            "time": "12:00",
            "duration": 120,
            "published": True,
        }
        delta = post(self.client, "lesson", **change)
        self.assertEqual(delta.status_code, 200)
        self.assertEqual(monthly.filter(duration=60).count(), 7)
        self.assertEqual(
            post(self.client, "lesson", **{**change, "date": "2027-02-11"}).status_code, 409
        )
        self.assertEqual(post(self.client, "lesson", **{**change, "duration": 121}).status_code, 400)
        self.assertEqual(monthly[2].start, datetime(2027, 2, 10, 7, tzinfo=UTC))
        self.assertEqual(monthly[2].duration, 120)
        later = Lesson.objects.create(
            student=self.student,
            start=self.lesson.start + timedelta(days=2),
            duration=60,
            material=Material.objects.create(title="Dialog"),
        )
        self.assertEqual(
            post(self.client, "swap", first=self.lesson.pk, second=later.pk).status_code, 200
        )
        self.lesson.refresh_from_db()
        self.assertEqual(self.lesson.material.title, "Dialog")
