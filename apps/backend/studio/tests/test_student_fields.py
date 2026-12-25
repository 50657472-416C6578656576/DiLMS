from datetime import timedelta
from importlib import import_module
from types import SimpleNamespace

from django.apps import apps
from django.contrib.auth.models import User
from django.db import connection
from django.test import Client, TestCase
from django.utils import timezone

from studio.models import Lesson, Material, Student, Studio, SupportAdmin


class StudentFields(TestCase):
    def setUp(self):
        teacher, pupil, support = (User.objects.create_user(username=s) for s in ("t", "p", "a"))
        Studio.objects.create(owner=teacher, name="Class", teacher="Teacher", timezone="UTC")
        SupportAdmin.objects.create(user=support)
        self.client.force_login(teacher)
        self.pupil, self.admin = Client(), Client()
        self.pupil.force_login(pupil)
        self.admin.force_login(support)
        self.student = Student.objects.create(user=pupil, name="Sam", timezone="UTC")

    def edit(self, field, value, previous="", client=None, **extra):
        return (client or self.client).post(
            "/api/student-field/",
            dict(id=self.student.pk, field=field, value=value, previous=previous, **extra),
            content_type="application/json",
        )

    def lesson(self, days=0, **notes):
        return Lesson.objects.create(
            student=self.student,
            start=timezone.now() + timedelta(days=days),
            duration=60,
            material=Material.objects.create(title="Travel", **notes),
        )

    def save_lesson(self, lesson, snapshot, **fields):
        return self.client.post(
            f"/api/room/{lesson.pk}/notes/",
            {
                "material_id": lesson.material_id,
                "note_version": snapshot["note_version"],
                "previous_progress": snapshot["profile_progress"],
                **fields,
            },
            content_type="application/json",
        )

    def test_edit_before_first_lesson_and_keep_private_fields_out_of_student_views(self):
        values = {
            "notes": "Personal\nsecond line",
            "continuation": "Hotel check-in",
            "revision": "Modal verbs",
            "goal": "Travel independently",
        }
        for field, value in values.items():
            response = self.edit(field, value)
            self.assertEqual(response.status_code, 200)
            self.assertEqual(response.json()["students"][0][field], value)
        self.assertFalse(Lesson.objects.exists())
        lesson = self.lesson()
        pupil_state = self.pupil.get("/api/state/")
        self.assertContains(pupil_state, values["goal"])
        for view in (
            pupil_state,
            self.pupil.get(f"/api/room/{lesson.pk}/"),
            self.client.get(f"/api/preview/{lesson.pk}/"),
            self.admin.get("/api/state/"),
        ):
            for name in ("Personal", values["continuation"], values["revision"], "profile_progress"):
                self.assertNotContains(view, name)
        for client, status in ((self.admin, 403), (self.pupil, 403), (Client(), 401)):
            self.assertEqual(self.edit("notes", "Write", values["notes"], client).status_code, status)
        self.assertEqual(self.edit("notes", "", values["notes"]).json()["students"][0]["notes"], "")

    def test_strict_partial_writes_detect_lost_updates_and_preserve_unrelated_edits(self):
        self.assertEqual(self.edit("notes", "first").status_code, 200)
        self.assertEqual(self.edit("notes", "first").status_code, 200)
        self.assertEqual(self.edit("notes", "stale").status_code, 409)
        self.assertEqual(self.edit("goal", "practice").status_code, 200)
        self.assertEqual(self.edit("notes", "new", "first").status_code, 200)
        stale_form = {"id": self.student.pk, "name": "Sam", "timezone": "UTC", "profile_version": 0}
        self.assertEqual(
            self.client.post("/api/student/", stale_form, content_type="application/json").status_code,
            409,
        )
        for field, value in (("archived", True), ("goal", None), ("notes", "x" * 12001), ([], "")):
            self.assertEqual(self.edit(field, value).status_code, 400)
        self.assertEqual(self.edit("goal", "x", "practice", notes="oops").status_code, 400)
        self.student.refresh_from_db()
        self.assertEqual((self.student.notes, self.student.goal), ("new", "practice"))
        self.assertEqual(self.student.profile_version, 3)

    def test_lesson_owns_its_history_and_only_changed_fields_update_card(self):
        lesson = self.lesson()
        before = self.client.get(f"/api/room/{lesson.pk}/").json()
        after = self.save_lesson(lesson, before, continuation="Unit 2", revision="Past simple").json()
        self.assertEqual(after["profile_progress"]["continuation"], "Unit 2")
        self.edit("continuation", "Unit 3", "Unit 2")
        after = self.save_lesson(
            lesson, after, continuation="Unit 2", revision="Prepositions", summary="New summary"
        ).json()
        self.assertEqual(
            after["profile_progress"], {"continuation": "Unit 3", "revision": "Prepositions"}
        )
        self.assertEqual(after["continuation"], "Unit 2")
        self.edit("revision", "", "Prepositions")
        self.assertEqual(self.client.get("/api/state/").json()["students"][0]["revision"], "")
        lesson.material.refresh_from_db()
        self.assertEqual(lesson.material.revision, "Prepositions")

    def test_stale_lesson_change_does_not_overwrite_card_or_partially_save(self):
        lesson = self.lesson()
        old = self.client.get(f"/api/room/{lesson.pk}/").json()
        self.edit("revision", "Fresh")
        result = self.save_lesson(lesson, old, revision="Stale", continuation="X", summary="Test")
        self.assertEqual(result.status_code, 409)
        current = self.client.get(f"/api/room/{lesson.pk}/").json()
        self.assertEqual(current["note_version"], 0)
        self.assertEqual(current["summary"], "")
        self.assertEqual(current["profile_progress"], {"revision": "Fresh", "continuation": ""})
        self.assertEqual(self.save_lesson(lesson, current, revision="Confirmed").status_code, 200)

    def test_migration_and_later_edits_of_older_lessons(self):
        old = self.lesson(-3, continuation="Unit 1", revision="Old")
        self.lesson(-2, continuation="Unit 2", revision="Latest")
        self.lesson(-1)
        migration = import_module("studio.migrations.0007_student_progress")
        migration.copy_visible_progress(apps, SimpleNamespace(connection=connection))
        room = self.client.get(f"/api/room/{old.pk}/").json()
        self.assertEqual(room["profile_progress"], {"continuation": "Unit 2", "revision": "Latest"})
        result = self.save_lesson(old, room, continuation="Historical edit", revision="")
        self.assertEqual(result.json()["profile_progress"], room["profile_progress"])
        self.assertEqual(result.json()["continuation"], "Historical edit")

    def test_clearing_latest_progress_survives_corrections_to_an_older_lesson(self):
        first = self.lesson(-2, continuation="Old record")
        latest = self.lesson(-1)
        self.lesson(4)  # A scheduled lesson with no notes should not block the current one.
        original = self.client.get(f"/api/room/{latest.pk}/").json()
        written = self.save_lesson(latest, original, continuation="Current").json()
        self.assertEqual(written["profile_progress"]["continuation"], "Current")
        cleared = self.save_lesson(latest, written, continuation="").json()
        self.assertEqual(cleared["profile_progress"]["continuation"], "")
        old = self.client.get(f"/api/room/{first.pk}/").json()
        correction = self.save_lesson(first, old, continuation="Typo corrected").json()
        self.assertEqual(correction["profile_progress"]["continuation"], "")
