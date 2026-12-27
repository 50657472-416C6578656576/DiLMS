from datetime import UTC, datetime, timedelta
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.db import IntegrityError
from django.test import Client, TestCase

from studio.models import Lesson, Material, Student, Studio, SupportAdmin


class SeriesTests(TestCase):
    def setUp(self):
        teacher = User.objects.create_user(username="teacher")
        self.zone = "America/New_York"
        Studio.objects.create(owner=teacher, name="Class", teacher="Tutor", timezone=self.zone)
        self.client.force_login(teacher)
        self.pupil, self.other, self.admin = Client(), Client(), Client()
        for name, client in [("anna", self.pupil), ("other", self.other), ("support", self.admin)]:
            user = User.objects.create_user(username=name)
            client.force_login(user)
            if client == self.admin:
                SupportAdmin.objects.create(user=user)
            else:
                Student.objects.create(name=name, user=user, timezone="Asia/Shanghai")
        self.student = Student.objects.get(name="anna")
        self.base = {"student": self.student.pk, "source_timezone": self.zone}
        self.weekly = {
            **self.base,
            "series_action": "create",
            "request_id": str(uuid4()),
            "date": "2032-03-07",
            "count": 3,
            "title": "Speaking",
            "time": "12:00",
            "duration": 60,
        }

    def send(self, data, status=200, client=None, action="lesson"):
        response = (client or self.client).post(f"/api/{action}/", data, content_type="application/json")
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def confirm(self, data):
        return {**data, "confirm": self.send(data)["series_preview"]}

    def create(self, **options):
        return self.send(self.confirm(self.weekly | options))["lessons"]

    def move(self, rows, index=0, **options):
        return {
            **self.base,
            "series_action": "move",
            "id": rows[index]["id"],
            "revisions": {str(row["id"]): row["revision"] for row in rows},
            "date": rows[index]["start"][:10],
            "time": "10:00",
            "duration": 45,
            **options,
        }

    def edit(self, row, **options):
        return self.send(
            {
                **self.base,
                "id": row["id"],
                "revision": row["revision"],
                "title": row["title"],
                "date": row["start"][:10],
                "time": "12:00",
                "duration": row["duration"],
                **options,
            }
        )["lessons"]

    def test_preview_and_creation_across_dst_are_repeat_safe(self):
        data = self.confirm(self.weekly)
        self.assertFalse(Lesson.objects.exists())
        self.assertFalse(Material.objects.exists())
        self.send({**data, "published": True}, 409)
        self.send({**data, "student": Student.objects.get(name="other").pk}, 409)
        rows = self.send(data)["lessons"]
        self.assertEqual(
            [r["start"] for r in rows],
            [
                "2032-03-07T17:00:00+00:00",
                "2032-03-14T16:00:00+00:00",
                "2032-03-21T16:00:00+00:00",
            ],
        )
        self.assertEqual({r["series"] for r in rows}, {data["request_id"]})
        self.assertEqual(len({r["material_id"] for r in rows}), 3)
        self.assertFalse(self.pupil.get("/api/state/").json()["lessons"])
        self.send(data, 409)
        Lesson.objects.update(status="cancelled")
        self.send(data, 409)
        self.assertEqual(Material.objects.count(), 3)

    def test_bad_series_rejected_before_writing(self):
        for invalid in (
            {"count": 1},
            {"count": 53},
            {"duration": 121},
            {"date": "2100-12-31"},
            {"time": "02:30"},
            {"date": "2032-10-31", "time": "01:30"},
            {"date": "2000-02-01"},
            {"request_id": "invalid"},
            {"series_action": "unknown"},
        ):
            with self.subTest(invalid=invalid):
                self.send(self.weekly | invalid, 400)
        self.send(self.weekly | {"source_timezone": "UTC"}, 409)
        self.assertFalse(Material.objects.exists())

    def test_creation_and_archive_notify_billing_in_the_same_transaction(self):
        data = self.confirm(self.weekly)
        with patch("studio.billing.lesson_status_changed", side_effect=[None, IntegrityError()]):
            self.send(data, 409)
        self.assertFalse(Material.objects.exists())
        self.assertFalse(Lesson.objects.exists())
        with patch("studio.billing.lesson_status_changed") as changed:
            rows = self.send(data)["lessons"]
            self.assertEqual(
                [(call.args[0].pk, call.args[1]) for call in changed.call_args_list],
                [(row["id"], None) for row in rows],
            )
            changed.reset_mock()
            self.send(self.confirm(self.move(rows)))
            changed.assert_not_called()
            self.send({"id": self.student.pk, "archived": True}, action="archive")
            self.assertEqual(
                [(call.args[0].status, call.args[1]) for call in changed.call_args_list],
                [("cancelled", "planned")] * len(rows),
            )

    def test_monthly_plan_has_its_own_series_and_moves_only_selected_tail(self):
        plan = {
            **self.base,
            "month": "2032-02",
            "weekdays": [1, 3],
            "time": "12:00",
            "duration": 60,
            "previous_goal": "",
            "goal": "Review",
            "topics": ["First", "Second"],
        }
        rows = self.send(plan, action="plan")["lessons"]
        self.assertEqual(len(rows), 8)
        self.assertTrue(rows[0]["series"])
        self.assertEqual(len({r["series"] for r in rows}), 1)
        self.create()
        change = self.confirm(self.move(rows, 1, date="2032-02-06"))
        with patch("studio.schedule.notify") as notify:
            result = self.send(change)["lessons"]
            self.assertEqual(notify.call_count, 7)
        self.assertEqual(result[0], rows[0])
        self.assertEqual(result[1]["title"], "Second")
        self.assertEqual(result[1]["start"], "2032-02-06T15:00:00+00:00")
        self.assertEqual(result[2]["start"], "2032-02-11T15:00:00+00:00")
        self.assertEqual([r["material_id"] for r in result[:8]], [r["material_id"] for r in rows])
        self.assertTrue(all(r["duration"] == 45 and r["revision"] == 1 for r in result[1:8]))
        self.assertTrue(all(r["duration"] == 60 and r["revision"] == 0 for r in result[8:]))
        self.assertNotEqual(result[8]["series"], rows[0]["series"])
        self.assertEqual(result[1]["changes"][0]["scope"], "series")
        self.assertEqual(result[1]["changes"][0]["start"], rows[1]["start"])
        self.send(change, 409)

    def test_individual_times_can_be_included_but_other_statuses_never_change(self):
        rows = self.create(count=6)
        rows = self.edit(rows[1], time="11:00", duration=90)
        for i, status in enumerate(("completed", "missed", "cancelled"), 2):
            rows = self.edit(rows[i], status=status)
        data = self.confirm(self.move(rows))
        self.assertEqual(
            [r.get("skip") for r in data["confirm"]],
            [None, "individual", "completed", "missed", "cancelled", None],
        )
        result = self.send(data)["lessons"]
        self.assertEqual(result[1:5], rows[1:5])
        self.assertEqual(result[1]["changes"][0]["scope"], "single")
        updated = self.send(self.confirm(self.move(result, time="09:00", include_exceptions=True)))[
            "lessons"
        ]
        self.assertEqual(updated[2:5], rows[2:5])
        self.assertEqual(updated[1]["start"], "2032-03-14T13:00:00+00:00")
        self.assertEqual(updated[1]["duration"], 45)
        self.assertEqual(len(updated[1]["changes"]), 2)
        self.send(self.move(updated, 2), 400)

    def test_stale_tab_or_changed_zone_never_overwrites_a_later_meeting(self):
        rows = self.create()
        data = self.confirm(self.move(rows))
        edited = self.edit(rows[-1], title="New topic")
        self.send(data, 409)
        self.send(self.move(rows), 409)
        self.send(self.move(edited, revisions={}), 409)
        self.send(self.move(edited, source_timezone="UTC"), 409)
        self.send(self.move(edited, time="02:30"), 400)
        self.assertEqual(self.client.get("/api/state/").json()["lessons"], edited)
        self.send(self.move(edited, student=Student.objects.get(name="other").pk), 404)
        self.send({"id": self.student.pk, "archived": True}, action="archive")
        self.send(data, 404)

    def test_shift_can_reuse_vacated_slots_but_not_another_students_time(self):
        rows = self.create()
        data = self.confirm(self.move(rows, date="2032-03-14", time="12:00", duration=60))
        occupied = Lesson.objects.create(
            student=Student.objects.get(name="other"),
            material=Material.objects.create(title="Other"),
            start=datetime(2032, 3, 28, 16, 59, tzinfo=UTC),
            duration=30,
        )
        conflict = self.send(data, 409)
        self.assertIn("28.03.2032 12:00", conflict["error"])
        self.assertEqual(self.client.get("/api/state/").json()["lessons"][:3], rows)
        occupied.start += timedelta(minutes=1)
        occupied.save()
        updated = self.send(data)["lessons"]
        self.assertEqual(updated[0]["start"], rows[1]["start"])
        self.assertEqual(updated[2]["start"], "2032-03-28T16:00:00+00:00")

    def test_overlapping_proposed_slots_and_cancelled_slots(self):
        rows = self.create()
        rows = self.edit(rows[1], date="2032-03-07", time="13:00")
        self.send(self.move(rows, include_exceptions=True), 409)
        self.send(self.move(rows, time="12:30"), 409)
        rows = self.edit(rows[1], time="13:00", status="cancelled")
        self.send(self.confirm(self.move(rows, time="12:30")))

    def test_only_teacher_can_see_series_and_history_or_send_commands(self):
        rows = self.create(published=True)
        lesson = self.edit(rows[0], time="08:00")[0]
        lid = lesson["id"]
        self.assertTrue(lesson["changes"])
        self.assertEqual(
            self.client.get(f"/api/room/{lid}/").json()["lesson"]["series"], lesson["series"]
        )
        for row in (
            self.pupil.get("/api/state/").json()["lessons"][0],
            self.pupil.get(f"/api/room/{lid}/").json()["lesson"],
            self.client.get(f"/api/preview/{lid}/").json()["lesson"],
        ):
            self.assertNotIn("series", row)
            self.assertNotIn("changes", row)
        for client in (self.other, self.admin):
            self.assertFalse(client.get("/api/state/").json()["lessons"])
            self.assertEqual(client.get(f"/api/room/{lid}/").status_code, 404)
        for client in (self.other, self.admin, self.pupil):
            self.send(self.weekly, 403, client)
            self.send(self.move(rows), 403, client)
