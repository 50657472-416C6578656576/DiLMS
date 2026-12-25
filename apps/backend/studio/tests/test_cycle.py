import tempfile
from datetime import UTC, datetime, timedelta
from unittest.mock import patch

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
            "username": "Ｔｅａｃｈｅｒ",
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
        self.assertEqual(post(Client(), "login", **creds).status_code, 200)
        created = post(self.client, "student", name="Anna", timezone="UTC", notes="secret").json()
        student = created["students"][0]
        self.assertEqual(created["created_id"], student["id"])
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
        self.assertEqual(post(self.client, "archive", id=pk, archived=True).status_code, 200)
        self.assertIsNone(pupil.get("/api/state/").json()["me"])
        self.assertEqual(post(pupil, "login", **join).status_code, 401)
        post(self.client, "archive", id=pk, archived=False)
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

    def test_only_teacher_sees_current_and_lesson_time_differences_across_clock_change(self):
        Studio.objects.update(timezone="Europe/London")
        Student.objects.filter(pk=self.student.pk).update(timezone="Asia/Kathmandu")
        Student.objects.exclude(pk=self.student.pk).update(timezone="America/New_York")
        # London moves from GMT to BST at 01:00 UTC. Kathmandu stays at UTC+05:45.
        before = datetime(2026, 3, 29, 0, tzinfo=UTC)
        Lesson.objects.filter(pk=self.lesson.pk).update(start=before)
        Lesson.objects.create(
            student=self.student,
            start=before + timedelta(hours=1),
            duration=60,
            material=Material.objects.create(title="Summer time"),
        )
        with patch("studio.queries.timezone.now", return_value=datetime(2024, 1, 1, tzinfo=UTC)):
            state = self.client.get("/api/state/").json()
        self.assertEqual(
            {s["name"]: s["time_difference"] for s in state["students"]}, {"anna": 345, "other": -300}
        )
        self.assertEqual([row["time_difference"] for row in state["lessons"]], [345, 285])
        self.assertNotContains(self.pupil.get("/api/state/"), "time_difference")
        self.assertNotIn("time_difference", self.get_room(self.client).json()["lesson"])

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

    def test_homework_summary_starts_with_first_submission_at_home(self):
        self.show()
        self.send(self.pupil, "save", value="opens", version=0)
        self.send(self.pupil, "submit", request_id="class", version=1)
        self.send(self.pupil, "save", value="open", version=2)
        self.send(self.pupil, "submit", request_id="class-with-help", version=3)
        self.send(self.client, "assign", fresh=True, version=4)

        def summary():
            task = self.client.get("/api/state/").json()["tasks"][0]
            return task["first_answer"], task["assisted"]

        self.assertEqual(summary(), ("", False))
        self.send(self.pupil, "save", value="opening", version=5)
        self.assertEqual(summary(), ("", False))
        self.send(self.pupil, "submit", request_id="home", version=6)
        self.assertEqual(summary(), ("opening", False))
        self.send(self.pupil, "save", value="open", version=7)
        self.send(self.pupil, "submit", request_id="home-with-help", version=8)
        self.assertEqual(summary(), ("opening", True))
        self.assertEqual(Attempt.objects.count(), 4)

    def test_edit_retires_old_answer_target_and_keeps_order(self):
        self.show()
        Block.objects.create(material=self.lesson.material, position=1, kind="text", prompt="Next")
        result = self.send(
            self.client,
            "block",
            kind="gap",
            prompt="They ___",
            accepted=["go"],
            visible=True,
            previous_visible=True,
        )
        current, following = result.json()["blocks"]
        self.assertNotEqual(current["id"], self.bid)
        self.assertEqual(following["prompt"], "Next")
        self.assertEqual(self.send(self.pupil, "save", value="opens", version=0).status_code, 404)
        self.assertEqual(self.get_room(self.pupil).json()["blocks"][0]["value"], "")

    def test_unsubmitted_retry_cannot_be_graded(self):
        self.show()
        self.send(self.client, "assign", version=0)
        self.send(self.pupil, "save", value="opens", version=1)
        self.send(self.pupil, "submit", version=2, request_id="initial")
        self.send(self.pupil, "save", value="Private retry", version=3)
        block = self.get_room(self.client).json()["blocks"][0]
        self.assertEqual(block["status"], "draft")
        self.assertEqual(block["value"], "opens")
        self.assertEqual(
            self.send(self.client, "feedback", version=4, comment="Wait", redo=False).status_code, 400
        )
        self.send(self.pupil, "submit", version=4, request_id="retry")
        self.send(self.client, "feedback", version=5, comment="Try again", redo=True)
        self.send(self.pupil, "save", value="open", version=6)
        result = self.send(self.pupil, "submit", version=7, request_id="final").json()["blocks"][0]
        self.assertEqual(result["status"], "correct")
        self.assertEqual(result["comment"], "")
        self.assertEqual(result["attempts"][1]["comment"], "Try again")

    def test_notes_and_files(self):
        self.send(
            self.client,
            "notes",
            summary="Class summary",
            private_note="Teacher only",
            note_version=0,
            material_id=self.lesson.material_id,
        )
        self.assertEqual(
            self.send(
                self.client,
                "notes",
                summary="stale",
                note_version=0,
                material_id=self.lesson.material_id,
            ).status_code,
            409,
        )
        self.assertContains(self.get_room(self.pupil), "Class summary")
        self.assertNotContains(self.get_room(self.pupil), "Teacher only")
        with tempfile.TemporaryDirectory() as tmp, override_settings(MEDIA_ROOT=tmp):
            response = self.client.post(
                f"/api/{self.path}/block/",
                {
                    "kind": "file",
                    "material_id": self.lesson.material_id,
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
            post(self.client, self.path + "/reveal", id=b.pk, visible=False)
            stale = post(
                self.client,
                self.path + "/block",
                id=b.pk,
                kind="file",
                visible=True,
                previous_visible=True,
            )
            self.assertEqual(stale.status_code, 409)
            self.assertEqual(self.pupil.get(route).status_code, 404)
            edit = post(
                self.client,
                self.path + "/block",
                id=b.pk,
                kind="file",
                visible=True,
                previous_visible=False,
            )
            self.assertEqual(edit.status_code, 200)
            new_url = edit.json()["blocks"][-1]["file"]
            self.assertNotEqual(new_url, route)
            self.assertEqual(self.pupil.get(new_url).status_code, 200)
            self.assertEqual(self.other.get(new_url).status_code, 404)

    def test_schedule(self):
        data = {
            "student": self.student.pk,
            "month": "2027-02",
            "source_timezone": "Asia/Almaty",
            "previous_goal": "",
            "goal": "Updates",
            "weekdays": [1, 3],
            "time": "12:00",
            "duration": 60,
        }
        self.assertEqual(post(self.client, "plan", **data).status_code, 200)
        data["previous_goal"] = data["goal"]
        self.assertEqual(post(self.client, "plan", **data).status_code, 409)
        monthly = Lesson.objects.filter(start__year=2027).order_by("start")
        self.assertEqual(monthly.count(), 8)
        self.assertEqual(monthly[2].start, datetime(2027, 2, 9, 7, tzinfo=UTC))
        self.assertEqual(len(self.pupil.get("/api/state/").json()["lessons"]), 1)
        change = {
            "student": self.student.pk,
            "id": monthly[2].pk,
            "source_timezone": "Asia/Almaty",
            "revision": 0,
            "title": "Updates",
            "date": "2027-02-10",
            "time": "12:00",
            "duration": 120,
            "published": True,
        }
        delta = post(self.client, "lesson", **change)
        self.assertEqual(delta.status_code, 200)
        change["revision"] = 1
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
        swap = {"first": self.lesson.pk, "second": later.pk, "first_revision": 0, "second_revision": 0}
        self.assertEqual(post(self.client, "swap", **swap).status_code, 400)
        Material.objects.filter(pk__in=[self.lesson.material_id, later.material_id]).update(
            published=False
        )
        self.assertEqual(post(self.client, "swap", **swap).status_code, 200)
        self.assertEqual(post(self.client, "swap", **swap).status_code, 409)
        previous = self.lesson.material_id
        self.assertEqual(
            post(
                self.client,
                self.path + "/notes",
                material_id=previous,
                note_version=0,
                private_note="Wrong assignment",
            ).status_code,
            409,
        )
        self.assertEqual(
            post(
                self.client,
                self.path + "/block",
                material_id=previous,
                kind="text",
                prompt="Wrong assignment",
            ).status_code,
            409,
        )
        self.assertFalse(later.material.blocks.exists())
        later.material.refresh_from_db()
        self.assertEqual(later.material.private_note, "")
        self.lesson.refresh_from_db()
        self.assertEqual(self.lesson.material.title, "Dialog")

    def test_schedule_edit_from_another_tab_cannot_republish(self):
        data = {
            "id": self.lesson.pk,
            "source_timezone": "Asia/Almaty",
            "student": self.student.pk,
            "title": "Private",
            "date": "2031-02-11",
            "time": "12:00",
            "duration": 60,
            "published": False,
            "revision": 0,
        }
        changed = post(self.client, "lesson", **data)
        self.assertEqual(changed.status_code, 200)
        self.assertEqual(changed.json()["lessons"][0]["revision"], 1)
        stale = {**data, "title": "Original", "duration": 30, "published": True}
        self.assertEqual(post(self.client, "lesson", **stale).status_code, 409)
        self.assertEqual(self.get_room(self.pupil).status_code, 404)
        self.assertEqual(self.get_room(self.client).json()["lesson"]["title"], "Private")

    def test_archive_releases_time_without_overwriting_student_or_history(self):
        pk = self.student.pk
        data = {"id": pk, "name": "Anna", "timezone": "UTC", "notes": "Latest", "profile_version": 0}
        self.assertEqual(post(self.client, "student", **data).status_code, 200)
        self.assertEqual(post(self.client, "student", **{**data, "notes": "Old"}).status_code, 409)
        past = Lesson.objects.create(
            student=self.student,
            material=Material.objects.create(title="Past"),
            start=datetime(2020, 1, 1, tzinfo=UTC),
            duration=60,
            status="completed",
        )
        self.assertEqual(post(self.pupil, "archive", id=pk, archived=True).status_code, 403)
        self.assertEqual(post(self.client, "archive", id=pk, archived=True).status_code, 200)
        self.student.refresh_from_db()
        self.lesson.refresh_from_db()
        past.refresh_from_db()
        self.assertEqual(self.student.notes, "Latest")
        self.assertEqual(self.lesson.status, "cancelled")
        self.assertEqual(self.lesson.changes[-1]["status"], "planned")
        self.assertEqual(past.status, "completed")
        other = Student.objects.exclude(pk=pk).get()
        new = post(
            self.client,
            "lesson",
            student=other.pk,
            source_timezone="Asia/Almaty",
            title="Replacement",
            date="2031-01-01",
            time="05:00",
            duration=60,
        )
        self.assertEqual(new.status_code, 200)
        self.assertEqual(new.json()["created_id"], Lesson.objects.get(student=other).pk)
        self.assertEqual(post(self.client, "archive", id=pk, archived=False).status_code, 200)
        self.lesson.refresh_from_db()
        self.assertEqual(self.lesson.status, "cancelled")

    def test_deadline_is_independent_of_an_in_progress_answer(self):
        self.show()
        self.send(self.client, "assign", version=0)
        self.send(self.pupil, "save", value="Private homework", version=1)
        data = {"previous_due": "", "due": "2031-02-10"}
        self.assertEqual(self.send(self.pupil, "deadline", **data).status_code, 403)
        updated = self.send(self.client, "deadline", **data)
        self.assertEqual(updated.status_code, 200)
        self.assertNotContains(updated, "Private homework")
        self.assertEqual(self.send(self.client, "deadline", **data).status_code, 409)
        self.assertEqual(self.get_room(self.pupil).json()["blocks"][0]["due"], data["due"])
        self.assertEqual(
            self.send(self.pupil, "submit", version=2, request_id="submitted").status_code, 200
        )
        self.assertEqual(
            self.send(self.client, "deadline", previous_due=data["due"], due="").status_code, 200
        )
        self.assertEqual(Attempt.objects.get().value, "Private homework")

    def test_outdated_settings_and_calendar_context(self):
        state = self.pupil.get("/api/state/").json()
        pk = self.student.pk
        post(self.client, "student", id=pk, name="New name", timezone="UTC", profile_version=0)
        stale = post(
            self.pupil,
            "settings",
            name="Anna",
            timezone="Asia/Tokyo",
            settings_version=state["me"]["settings_version"],
        )
        self.assertEqual(stale.status_code, 409)
        self.student.refresh_from_db()
        self.assertEqual(self.student.name, "New name")
        plan = {
            "student": pk,
            "month": "2031-02",
            "goal": "Speaking",
            "previous_goal": "",
            "source_timezone": "Asia/Almaty",
            "weekdays": [],
        }
        self.assertEqual(post(self.client, "plan", **plan).status_code, 200)
        self.assertEqual(post(self.client, "plan", **{**plan, "goal": ""}).status_code, 409)
        settings = {
            "studio": "English",
            "name": "Tutor",
            "timezone": "UTC",
            "duration": 60,
            "mascot": True,
            "settings_version": 0,
        }
        self.assertEqual(post(self.client, "settings", **settings).status_code, 200)
        self.assertEqual(post(self.client, "settings", **settings).status_code, 409)
        self.assertEqual(
            post(self.client, "plan", **{**plan, "previous_goal": "Speaking"}).status_code, 409
        )
        move = post(
            self.client,
            "lesson",
            student=pk,
            id=self.lesson.pk,
            revision=0,
            date="2031-01-02",
            time="12:00",
            duration=60,
            title="Changed",
            source_timezone="Asia/Almaty",
        )
        self.assertEqual(move.status_code, 409)
        self.assertEqual(Lesson.objects.get(pk=self.lesson.pk).start, self.lesson.start)
