from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.db import IntegrityError
from django.test import Client, TestCase
from django.utils import timezone

from studio.billing_models import BillingAccount, BillingEntry
from studio.mcp_tools import read_materials
from studio.models import (
    Attempt,
    Block,
    Lesson,
    Material,
    Plan,
    Student,
    Studio,
    SupportAdmin,
    VocabularyEntry,
)


class ProgramTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher, pupil, other, cls.admin = [
            User.objects.create_user(username=name) for name in ("teacher", "sam", "lee", "support")
        ]
        cls.zone = "Asia/Shanghai"
        Studio.objects.create(owner=cls.teacher, name="Class", teacher="Tutor", timezone=cls.zone)
        SupportAdmin.objects.create(user=cls.admin)
        cls.source, cls.target = [
            Student.objects.create(user=user, name=user.username, timezone="UTC")
            for user in (pupil, other)
        ]
        cls.goal = Plan.objects.create(student=cls.source, month="2038-05", goal="Travel")
        cls.first, cls.second = [
            Lesson.objects.create(
                student=cls.source,
                material=Material.objects.create(title=title, private_note="Secret", summary="Summary"),
                # May 1 at 00:30 in Shanghai, still April in UTC.
                start=datetime(2038, 4, 30, 16, 30, tzinfo=UTC) + timedelta(days=index),
                duration=duration,
                link="https://example.org/call",
                series=uuid4(),
            )
            for index, (title, duration) in enumerate([("Hotels", 90), ("Flights", 45)])
        ]
        cls.outline = {
            "goals": "Book a hotel",
            "grammar": "Modals",
            "vocabulary": "Room type",
            "skills": "Speaking",
            "materials": "Map",
            "outcome": "Confirm a booking",
            "homework": "Email the host",
        }

    def setUp(self):
        self.client.force_login(self.teacher)
        self.edit = {
            **self.topic(self.first),
            "student": self.source.pk,
            "source_timezone": self.zone,
            "outline": self.outline,
        }
        self.rows = [
            self.topic(lesson)
            | {"date": "2038-06-01", "time": clock, "title": lesson.material.title, "outline": {}}
            for lesson, clock in [(self.first, "01:00"), (self.second, "02:30")]
        ]
        self.copy = {
            "request_id": str(uuid4()),
            "source_student": self.source.pk,
            "source_month": "2038-05",
            "source_timezone": self.zone,
            "student": self.target.pk,
            "month": "2038-06",
            "items": self.rows,
        }
        self.with_goal = self.copy | {"copy_goal": True, "source_goal": "Travel", "goal": "Your trip"}

    @staticmethod
    def topic(lesson):
        return {
            "id": lesson.pk,
            "revision": 0,
            "source_title": lesson.material.title,
            "material_id": lesson.material_id,
            "outline_version": 0,
        }

    def post(self, action, data, status=200, client=None):
        response = (client or self.client).post(f"/api/{action}/", data, content_type="application/json")
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def confirm(self, data):
        return data | {"confirm": self.post("copy-program", data)["program_preview"]["confirm"]}

    def test_only_teacher_can_read_and_write_the_outline_even_when_published(self):
        row = self.post("program", self.edit)["lessons"][0]
        self.assertEqual(row["outline"], self.outline)
        self.assertEqual(row["outline_version"], 1)
        self.assertEqual(row["revision"], 0)
        room = f"/api/room/{self.first.pk}/"
        self.assertEqual(self.client.get(room).json()["lesson"]["outline"], self.outline)
        self.assertNotIn("outline", str(self.client.get(f"/api/preview/{self.first.pk}/").json()))
        self.assertNotIn(
            "outline", str(read_materials("get_lesson", {"lesson_id": self.first.pk}, None))
        )
        for user in (self.source.user, self.target.user, self.admin, None):
            client = Client()
            if user:
                client.force_login(user)
            for action, data in [("program", self.edit), ("copy-program", self.copy)]:
                self.post(action, data, 403 if user else 401, client)
            self.assertNotIn("outline", str(client.get("/api/state/").json()))
            response = client.get(room)
            self.assertEqual(
                response.status_code, 200 if user == self.source.user else 404 if user else 401
            )
            self.assertNotIn("outline", str(response.json()))

    def test_outline_retries_validation_and_conflict_with_reordering(self):
        for outline in ({"private_note": "x"}, {"goals": None}, {"goals": "x" * 2001}, []):
            self.post("program", self.edit | {"outline": outline}, 400)
        self.post("program", self.edit | {"student": self.target.pk}, 404)
        self.post("program", self.edit | {"material_id": self.second.material_id}, 409)
        self.post("program", self.edit)
        self.assertEqual(self.post("program", self.edit)["lessons"][0]["outline_version"], 1)
        self.post("program", self.edit | {"outline": {}}, 409)
        Material.objects.update(published=False)
        rows = self.post(
            "swap",
            {
                "first": self.first.pk,
                "second": self.second.pk,
                "first_revision": 0,
                "second_revision": 0,
            },
        )["lessons"]
        self.assertEqual(rows[1]["outline"], self.outline)
        self.assertEqual(rows[0]["outline"], {})
        self.post("program", self.edit, 409)
        cleared = self.post(
            "program",
            self.edit
            | {
                "id": self.second.pk,
                "revision": 1,
                "outline_version": 1,
                "outline": {"goals": " "},
            },
        )
        self.assertEqual(cleared["lessons"][1]["outline"], {})

    def test_preview_adapt_copy_no_links_answers_private_records_or_billing(self):
        self.post("program", self.edit)
        self.rows[0].update(
            outline_version=1, outline=self.outline | {"skills": "Listening"}, title="City"
        )
        Lesson.objects.filter(pk=self.first.pk).update(status="completed", class_epoch=3)
        block = Block.objects.create(material=self.first.material, kind="gap", position=1, homework=True)
        Attempt.objects.create(block=block, value="Private answer", assisted=False, request_id="answer")
        VocabularyEntry.objects.create(
            student=self.source, lesson=self.first, author=self.teacher, term="taxi", term_key="taxi"
        )
        BillingAccount.objects.create(student=self.target, price=15, currency="USD")
        result = self.post("copy-program", self.with_goal)
        preview = result["program_preview"]
        self.assertEqual(preview["items"][0]["start"], "2038-05-31T17:00:00+00:00")
        self.assertEqual(preview["items"][0]["outline"]["skills"], "Listening")
        self.assertEqual(len(result["lessons"]), 2)
        self.assertEqual(len(result["plans"]), 1)
        data = self.with_goal | {"confirm": preview["confirm"]}
        for change in (
            {"goal": "wrong"},
            {"student": self.source.pk},
            {"items": self.rows[:1]},
            {"items": [self.rows[0] | {"title": "wrong"}, self.rows[1]]},
        ):
            self.post("copy-program", data | change, 409)
        self.post("copy-program", data)
        first, second = self.target.lessons.order_by("start")
        self.assertEqual((first.duration, second.duration), (90, 45))
        self.assertEqual(first.material.title, "City")
        self.assertEqual(first.material.outline, self.rows[0]["outline"])
        self.assertEqual(first.material.outline_version, 0)
        self.assertEqual(first.status, "planned")
        self.assertIsNone(first.series)
        self.assertEqual((first.link, first.class_epoch, first.changes), ("", 0, []))
        self.assertEqual((first.material.private_note, first.material.summary), ("", ""))
        self.assertFalse(first.material.blocks.exists())
        self.assertFalse(VocabularyEntry.objects.filter(student=self.target).exists())
        self.assertFalse(BillingEntry.objects.exists())
        self.assertEqual(Material.objects.get(pk=self.first.material_id).outline, self.outline)
        pupil = Client()
        pupil.force_login(self.target.user)
        state = pupil.get("/api/state/").json()
        self.assertEqual(state["lessons"], [])
        self.assertEqual(state["plans"][0]["goal"], "Your trip")
        self.assertEqual(pupil.get(f"/api/room/{first.pk}/").status_code, 404)
        self.target.lessons.update(deleted_at=timezone.now())
        self.post("copy-program", self.copy, 409)
        self.assertEqual(Material.objects.count(), 4)

    def test_only_selected_lessons_and_never_overwrite_an_existing_goal(self):
        data = self.confirm(self.with_goal)
        Plan.objects.create(student=self.target, month="2038-06", goal="Keep me")
        self.post("copy-program", data, 409)
        self.post("copy-program", self.copy | {"goal": "No consent"}, 400)
        self.post("copy-program", self.confirm(self.copy | {"items": self.rows[1:]}))
        self.assertEqual(Plan.objects.get(student=self.target).goal, "Keep me")
        self.assertEqual(self.target.lessons.get().material.title, "Flights")
        self.post(
            "copy-program",
            self.confirm(
                self.copy
                | {"request_id": str(uuid4()), "student": self.source.pk, "items": self.rows[:1]}
            ),
        )
        self.assertEqual(Plan.objects.filter(student=self.source).count(), 1)

    def test_changed_source_goal_material_or_lesson_cannot_be_copied(self):
        data = self.confirm(self.with_goal)
        Plan.objects.update(goal="Changed")
        self.post("copy-program", data, 409)
        Plan.objects.update(goal="Travel")
        self.post("program", self.edit)
        self.post("copy-program", data, 409)
        self.rows[0]["outline_version"] = 1
        # Updating only the submitted version cannot validate an outdated preview.
        self.post("copy-program", data, 409)
        data = self.confirm(self.copy)
        Lesson.objects.filter(pk=self.first.pk).update(revision=1)
        self.post("copy-program", data, 409)
        self.rows[0]["revision"] = 1
        self.post("copy-program", data, 409)
        self.assertFalse(self.target.lessons.exists())

    def test_archived_deleted_and_cross_student_sources_are_not_silently_skipped(self):
        data = self.confirm(self.copy)
        self.post("copy-program", self.copy | {"source_student": self.target.pk}, 409)
        for student in (self.source, self.target):
            Student.objects.filter(pk=student.pk).update(archived=True)
            self.post("copy-program", data, 404)
            Student.objects.filter(pk=student.pk).update(archived=False)
        Lesson.objects.filter(pk=self.first.pk).update(deleted_at=timezone.now())
        self.post("copy-program", data, 409)
        self.post("program", self.edit, 404)
        self.assertFalse(self.target.lessons.exists())

    def test_invalid_calendar_and_conflicts_are_atomic(self):
        for change in (
            {"items": []},
            {"items": self.rows * 2},
            {"month": "2038-07"},
            {"items": [self.rows[0] | {"published": True}]},
            {"items": [self.rows[0] | {"outline": {"link": "forbidden"}}]},
        ):
            self.post("copy-program", self.copy | change, 400)
        self.post("copy-program", self.copy | {"source_timezone": "UTC"}, 409)
        self.post("copy-program", self.copy | {"source_month": "2038-04"}, 409)
        self.post(
            "copy-program", self.copy | {"items": [self.rows[1] | {"time": "02:29"}, self.rows[0]]}, 409
        )
        data = self.confirm(self.with_goal)
        with patch("studio.program.Lesson.objects.create", side_effect=[None, IntegrityError()]):
            self.post("copy-program", data, 409)
        self.assertEqual(Material.objects.count(), 2)
        existing = Lesson.objects.create(
            student=self.source,
            material=Material.objects.create(title="Occupied"),
            start=datetime(2038, 5, 31, 19, 14, tzinfo=UTC),
            duration=30,
        )
        self.post("copy-program", data, 409)
        self.assertFalse(self.target.lessons.exists())
        self.assertFalse(Plan.objects.filter(student=self.target).exists())
        existing.deleted_at = timezone.now()
        existing.save()
        self.post("copy-program", data)

    def test_dst_transition_rejected_by_studio_wall_clock(self):
        Studio.objects.update(timezone="America/New_York")
        for day, clock in (("2032-03-14", "02:30"), ("2032-11-07", "01:30")):
            self.post(
                "copy-program",
                self.copy
                | {
                    "source_timezone": "America/New_York",
                    "source_month": "2038-04",
                    "month": day[:7],
                    "items": [self.rows[0] | {"date": day, "time": clock}],
                },
                400,
            )
