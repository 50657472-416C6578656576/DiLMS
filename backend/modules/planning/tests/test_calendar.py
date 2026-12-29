from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from typing import Any, cast
from uuid import uuid4
from zoneinfo import ZoneInfo

from django.contrib.auth.models import User
from django.db import close_old_connections, connections
from django.test import Client, TestCase, TransactionTestCase, skipUnlessDBFeature

from modules.content.public import Block, Material, add_block, create_material
from modules.identity.public import Student, Studio, SupportAdmin
from modules.practice.public import issue

from ..models import Lesson, LessonChange, LessonSeries, StudyPlan

ROOT = "/api/v2"
SLOT = "2032-02-01T10:00:00+03:00"


class CalendarTests(TestCase):
    def setUp(self) -> None:
        self.user = User.objects.create_user(username="teacher")
        self.studio = Studio.objects.create(owner=self.user, timezone="Europe/Moscow")
        self.client.force_login(self.user)
        self.student, self.other, self.support = Client(), Client(), Client()
        for client, name in [(self.student, "one"), (self.other, "two"), (self.support, "tech")]:
            user = User.objects.create_user(username=name)
            client.force_login(user)
            if name == "tech":
                SupportAdmin.objects.create(user=user)
            else:
                Student.objects.create(user=user, name=name, timezone="Asia/Almaty")
        self.one = Student.objects.get(name="one")
        self.two = Student.objects.get(name="two")

    def send(
        self,
        path: str,
        data: dict[str, Any],
        status: int = 201,
        method: str = "post",
        key: str | None = None,
    ) -> dict[str, Any]:
        response = getattr(self.client, method)(
            ROOT + path,
            data,
            content_type="application/json",
            headers={"Idempotency-Key": key or str(uuid4())},
        )
        self.assertEqual(response.status_code, status, response.content)
        return cast(dict[str, Any], response.json())

    def meeting(self, start: str = SLOT, **values: object) -> dict[str, Any]:
        return self.send(
            "/lessons",
            {"student_id": self.one.pk, "title": "First", "start": start, "duration": 60, **values},
        )

    def series(self) -> dict[str, Any]:
        dates = [
            {"start": f"2027-02-{day:02d}T10:00:00+03:00", "duration": 60, "title": str(day)}
            for day in (2, 4, 9, 11, 16, 18, 23, 25)
        ]
        command = {"student_id": self.one.pk, "timezone": self.studio.timezone, "dates": dates}
        preview = self.send("/lesson-series/previews", command, 200)
        self.assertFalse(Lesson.objects.exists())
        key = str(uuid4())
        command["confirmed"] = preview["confirmed"]
        result = self.send("/lesson-series", command, key=key)
        self.assertEqual(result, self.send("/lesson-series", command, key=key))
        return result

    def test_pilot_eight_dates_one_move_and_series_exceptions(self) -> None:
        series = self.series()
        rows = series["items"]
        self.assertEqual(len(rows), 8)
        original = list(Lesson.objects.order_by("start").values_list("start", flat=True))
        self.assertEqual(original[2].astimezone(ZoneInfo("Asia/Almaty")).hour, 12)
        self.assertEqual(original[2].astimezone(ZoneInfo("Europe/Moscow")).hour, 10)
        path = f"/lessons/{rows[2]['id']}"
        moved = self.send(
            path,
            {"expected_version": 0, "start": "2027-02-09T14:00:00+03:00", "duration": 120},
            200,
            "patch",
        )
        self.assertTrue(moved["individual_time"])
        self.assertEqual(Lesson.objects.filter(start__in=original).count(), 7)
        self.assertEqual(moved["series_version"], 1)
        self.send(path, {"expected_version": 0, "status": "missed"}, 409, "patch")
        demand = {
            "expected_version": 1,
            "timezone": self.studio.timezone,
            "include_individual": False,
            "dates": [
                {
                    "lesson_id": rows[2]["id"],
                    "expected_version": 1,
                    "start": "2027-02-10T12:00:00+03:00",
                },
                {
                    "lesson_id": rows[3]["id"],
                    "expected_version": 0,
                    "start": "2027-02-12T12:00:00+03:00",
                },
            ],
        }
        route = f"/lesson-series/{series['series_id']}/moves"
        result = self.send(route, demand, 200)
        self.assertEqual(result["items"][2]["start"], moved["start"])
        self.assertEqual(LessonChange.objects.count(), 10)
        self.send(route, demand, 409)
        self.assertEqual(LessonChange.objects.count(), 10)

    def test_dst_rejects_nonexistent_and_ambiguous_wall_times(self) -> None:
        self.studio.timezone = "America/New_York"
        self.studio.save()
        good = {"start": "2032-03-07T12:00:00-05:00", "duration": 45}
        second = {"start": "2032-03-14T12:00:00-04:00", "duration": 45}
        base: dict[str, Any] = {
            "student_id": self.one.pk,
            "timezone": self.studio.timezone,
            "dates": [good, second],
        }
        preview = self.send("/lesson-series/previews", base, 200)
        for start in ["2032-03-14T02:30:00-05:00", "2032-11-07T01:30:00-04:00", "2032-03-07T12:00:00"]:
            self.send(
                "/lesson-series/previews",
                base | {"dates": [good, {"start": start, "duration": 45}]},
                422,
            )
        self.send(
            "/lesson-series", base | {"confirmed": preview["confirmed"], "dates": [second, good]}, 409
        )
        self.assertFalse(LessonSeries.objects.exists())
        self.send("/lesson-series", base | {"confirmed": preview["confirmed"]})
        self.assertEqual([row.start.hour for row in Lesson.objects.order_by("start")], [17, 16])

    def test_slot_conflict_in_restore_and_adjacent_times(self) -> None:
        first = self.meeting()
        path = f"/lessons/{first['id']}"
        self.assertEqual(self.client.delete(ROOT + path + "?expected_version=0").status_code, 204)
        self.assertEqual(self.client.get(ROOT + path).status_code, 404)
        self.assertEqual(len(self.client.get(ROOT + "/lessons/trash").json()["items"]), 1)
        second = self.meeting(student_id=self.two.pk)
        self.meeting("2032-02-01T11:00:00+03:00")
        self.send(path + "/restore", {"expected_version": 1}, 409)
        self.assertEqual(LessonChange.objects.filter(lesson_id=first["id"]).count(), 2)
        self.send(
            f"/lessons/{second['id']}", {"expected_version": 0, "status": "cancelled"}, 200, "patch"
        )
        key = str(uuid4())
        restored = self.send(path + "/restore", {"expected_version": 1}, 200, key=key)
        self.assertEqual(restored["version"], 2)
        self.send(path + "/restore", {"expected_version": 1}, 200, key=key)
        self.assertEqual(len(self.client.get(ROOT + path + "/history").json()["items"]), 3)

    def test_reusing_topic_checks_publication_and_shares_visibility(self) -> None:
        material = create_material(self.one.pk, "Shared", published=True)
        path = f"/students/{self.one.pk}/plans/2032-02"
        result = self.send(
            path,
            {
                "expected_version": None,
                "goal": "C1",
                "items": [{"material_id": material.pk, "title": material.title}],
            },
            200,
            "put",
        )
        self.assertIs(result["items"][0]["published"], True)
        command = {"student_id": self.one.pk, "start": SLOT, "duration": 60, "material_id": material.pk}
        self.send("/lessons", {**command, "expected_published": False}, 409)
        self.assertFalse(Lesson.objects.exists())
        first = self.send("/lessons", {**command, "expected_published": True})
        self.send(
            "/lessons", {**command, "start": "2032-02-02T10:00:00+03:00", "expected_published": True}
        )
        self.assertEqual(len(self.student.get(ROOT + "/lessons").json()["items"]), 2)
        self.assertEqual(self.other.get(ROOT + "/lessons").json()["items"], [])
        Lesson.objects.update(class_until=Lesson.objects.get(pk=first["id"]).start)
        self.send(
            f"/materials/{material.pk}/publications",
            {
                "lesson_id": first["id"],
                "lesson_version": first["version"],
                "expected_version": material.version,
                "published": False,
                "visible_blocks": [],
            },
            200,
        )
        self.assertEqual(self.student.get(ROOT + "/lessons").json()["items"], [])
        self.assertFalse(Lesson.objects.exclude(class_until=None).exists())
        self.send(
            "/lessons",
            {**command, "start": "2032-02-03T10:00:00+03:00", "expected_published": True},
            409,
        )
        self.assertEqual(Lesson.objects.count(), 2)

    def test_calendar_visibility_filters_and_unpublished_plan(self) -> None:
        first = self.meeting(call_url="https://example.test/private")
        published = create_material(self.one.pk, "Visible", published=True)
        second = self.meeting("2032-02-02T10:00:00+03:00", material_id=published.pk, title="Visible")
        self.assertEqual(self.student.get(ROOT + f"/lessons/{first['id']}").status_code, 404)
        self.assertEqual(self.other.get(ROOT + f"/lessons/{second['id']}").status_code, 404)
        self.assertEqual(self.support.get(ROOT + "/lessons").status_code, 403)
        self.assertEqual(self.student.get(ROOT + "/lessons/trash").status_code, 403)
        self.assertEqual(self.student.get(ROOT + f"/lessons/{second['id']}/history").status_code, 403)
        own = self.student.get(ROOT + "/lessons").json()["items"]
        self.assertEqual(len(own), 1)
        self.assertNotIn("series_id", own[0])
        self.assertNotIn("call_url", own[0])
        selection = self.client.get(
            ROOT + "/lessons", {"from": "2032-02-02T07:00:00Z", "to": "2032-02-02T07:01:00Z"}
        )
        self.assertEqual([row["id"] for row in selection.json()["items"]], [second["id"]])
        self.send(
            "/lessons",
            {
                "student_id": self.two.pk,
                "start": "2032-02-05T07:00:00Z",
                "duration": 45,
                "material_id": published.pk,
            },
            404,
        )
        plan = f"/students/{self.one.pk}/plans/2032-02"
        command = {"expected_version": None, "goal": "C1", "items": [{"title": "private"}]}
        self.send(plan, command, 200, "put")
        self.send(plan, command, 409, "put")
        goal = self.student.get(ROOT + f"/students/{self.one.pk}/plans").json()["items"][0]
        self.assertEqual(goal["goal"], "C1")
        self.assertNotIn("items", goal)
        self.assertEqual(self.other.get(ROOT + f"/students/{self.one.pk}/plans").status_code, 404)

    def test_topic_swap_rolls_back_for_stale_tabs_and_classwork(self) -> None:
        first = self.meeting()
        second = self.meeting("2032-02-02T10:00:00+03:00", title="Next")
        command = {
            "first_id": first["id"],
            "first_version": 0,
            "second_id": second["id"],
            "second_version": 0,
        }
        swapped = self.send("/lesson-swaps", command, 200)
        self.assertEqual(swapped["first"]["title"], "Next")
        self.assertEqual(swapped["second"]["material_id"], first["material_id"])
        self.send("/lesson-swaps", command, 409)
        material = Material.objects.get(pk=first["material_id"])
        block = add_block(material, self.user.pk, kind="open", prompt="Try")
        issue(second["id"], block, "classwork")
        self.send("/lesson-swaps", command | {"first_version": 1, "second_version": 1}, 409)
        self.assertEqual(LessonChange.objects.count(), 4)

    def test_copy_only_selected_blocks_without_call_or_overwriting_goal(self) -> None:
        source = self.meeting(call_url="https://example.test/hidden")
        material = Material.objects.get(pk=source["material_id"])
        selected = add_block(material, self.user.pk, kind="text", prompt="Selected", visible=True)
        add_block(material, self.user.pk, kind="text", prompt="Skip")
        target = f"/students/{self.two.pk}/plans/2032-02"
        self.send(target, {"expected_version": None, "goal": "Existing"}, 200, "put")
        data = {
            "source_student_id": self.one.pk,
            "student_id": self.two.pk,
            "timezone": self.studio.timezone,
            "dates": [
                {
                    "lesson_id": source["id"],
                    "start": "2032-02-04T10:00:00+03:00",
                    "duration": 45,
                    "block_ids": [selected.pk],
                }
            ],
        }
        preview = self.send("/program-copy/previews", data, 200)
        add_block(material, self.user.pk, kind="text", prompt="Updated")
        self.send("/program-copies", data | {"confirmed": preview["confirmed"]}, 409)
        self.assertEqual(Lesson.objects.count(), 1)
        preview = self.send("/program-copy/previews", data, 200)
        copied = self.send("/program-copies", data | {"confirmed": preview["confirmed"]})["items"][0]
        self.assertFalse(copied["published"])
        self.assertEqual(copied["call_url"], "")
        self.assertNotEqual(copied["material_id"], material.pk)
        blocks = Block.objects.filter(material_id=copied["material_id"])
        self.assertEqual(
            list(blocks.values_list("current_revision__prompt", "visible")), [("Selected", False)]
        )
        self.assertEqual(StudyPlan.objects.get(student=self.two).goal, "Existing")

    def copy_with_source_goal(self) -> dict[str, Any]:
        source = self.meeting()
        self.send(
            f"/students/{self.one.pk}/plans/2032-02",
            {"expected_version": None, "goal": "Only for the first pupil"},
            200,
            "put",
        )
        return {
            "source_student_id": self.one.pk,
            "student_id": self.two.pk,
            "timezone": self.studio.timezone,
            "dates": [{"lesson_id": source["id"], "start": "2032-03-04T10:00:00+03:00", "duration": 45}],
        }

    def test_only_teacher_can_adapt_a_copy_without_changing_the_original(self) -> None:
        data = self.copy_with_source_goal()
        row = data["dates"][0]
        lesson = Lesson.objects.get(pk=row["lesson_id"])
        material = lesson.material
        material.outline = ["goals — original"]
        material.published = True
        material.save()
        url = ROOT + f"/lessons/{lesson.pk}/outline"
        for client in (self.student, self.other, self.support):
            response = client.get(url)
            self.assertEqual(response.status_code, 403)
            self.assertNotIn("original", response.content.decode())
        original = self.client.get(url).json()
        self.assertEqual(original["outline"], material.outline)
        row.update(
            title="Another theme",
            material_id=original["material_id"],
            outline_version=original["version"],
            outline=["goals — for second pupil"],
        )
        self.send("/program-copy/previews", data, 422)
        row["include_outline"] = True
        preview = self.send("/program-copy/previews", data, 200)
        self.assertEqual(preview["items"][0]["title"], row["title"])
        command = data | {"confirmed": preview["confirmed"]}
        row["outline"] = []
        self.send("/program-copies", command, 409)
        row["outline"] = ["goals — for second pupil"]
        row["outline_version"] += 1
        self.send("/program-copy/previews", data, 409)
        row["outline_version"] -= 1
        copied = self.send("/program-copies", command)["items"][0]
        target = Material.objects.get(pk=copied["material_id"])
        self.assertEqual(target.outline, row["outline"])
        self.assertEqual(target.title, "Another theme")
        self.assertFalse(target.published)
        self.assertEqual(self.client.get(url).json(), original)

    def test_program_copy_without_an_explicit_goal_never_shares_the_source_goal(self) -> None:
        data = self.copy_with_source_goal()
        preview = self.send("/program-copy/previews", data, 200)
        self.assertIsNone(preview["goal"])
        command = data | {"confirmed": preview["confirmed"]}
        goal = {"source_version": 0, "text": "Not reviewed"}
        self.send("/program-copies", command | {"copy_goal": goal}, 409)
        self.send("/program-copies", command)
        viewed = self.other.get(ROOT + f"/students/{self.two.pk}/plans").json()
        self.assertEqual(viewed["items"][0]["goal"], "")
        self.assertNotIn("Only for the first pupil", str(viewed))

    def test_program_goal_requires_review_and_is_visible_only_to_the_recipient(self) -> None:
        data = self.copy_with_source_goal()
        goal = {"source_version": 0, "text": "Edited for the second pupil"}
        data["copy_goal"] = goal
        target = f"/students/{self.two.pk}/plans/2032-03"
        self.send(target, {"expected_version": None, "goal": ""}, 200, "put")
        preview = self.send("/program-copy/previews", data, 200)
        self.assertEqual(preview["goal"], goal["text"])
        self.assertEqual(StudyPlan.objects.get(student=self.two).goal, "")
        command = data | {"confirmed": preview["confirmed"]}
        self.send("/program-copies", command | {"copy_goal": goal | {"text": "Changed"}}, 409)
        self.send("/program-copies", command | {"copy_goal": None}, 409)
        for client in (self.student, self.other, self.support):
            for path, body in (("/program-copy/previews", data), ("/program-copies", command)):
                response = client.post(
                    ROOT + path,
                    body,
                    content_type="application/json",
                    headers={"Idempotency-Key": str(uuid4())},
                )
                self.assertEqual(response.status_code, 403)
        key = str(uuid4())
        copied = self.send("/program-copies", command, key=key)
        self.assertEqual(copied, self.send("/program-copies", command, key=key))
        viewed = self.other.get(ROOT + f"/students/{self.two.pk}/plans").json()
        self.assertEqual(viewed["items"][0]["goal"], goal["text"])
        self.assertEqual(StudyPlan.objects.get(student=self.one).goal, "Only for the first pupil")
        self.assertEqual(Lesson.objects.filter(student=self.two).count(), 1)

    def test_program_goal_checks_source_and_protects_a_concurrent_destination_goal(self) -> None:
        data = self.copy_with_source_goal()
        goal = {"source_version": 0, "text": "Reviewed"}
        for text in ("", "  ", "x" * 4001):
            self.send("/program-copy/previews", data | {"copy_goal": goal | {"text": text}}, 422)
        self.send("/program-copy/previews", data | {"copy_goal": goal | {"source_version": 1}}, 409)
        data["copy_goal"] = goal
        preview = self.send("/program-copy/previews", data, 200)
        self.send(
            f"/students/{self.two.pk}/plans/2032-03",
            {"expected_version": None, "goal": "Preserve this goal"},
            200,
            "put",
        )
        self.send("/program-copies", data | {"confirmed": preview["confirmed"]}, 409)
        self.send("/program-copy/previews", data, 409)
        self.assertEqual(StudyPlan.objects.get(student=self.two).goal, "Preserve this goal")
        self.assertFalse(Lesson.objects.filter(student=self.two).exists())


class BookingConcurrencyTests(TransactionTestCase):
    @skipUnlessDBFeature("has_select_for_update")
    def test_two_pupils_book_one_slot(self) -> None:
        owner = User.objects.create_user(username="teacher")
        Studio.objects.create(owner=owner)
        profiles = [Student.objects.create(name=name) for name in ("One", "Two")]
        gate = Barrier(2)

        def book(student: Student) -> int:
            close_old_connections()
            try:
                client = Client()
                client.force_login(owner)
                gate.wait(timeout=10)
                data = {"student_id": student.pk, "start": SLOT, "duration": 60}
                return client.post(
                    ROOT + "/lessons",
                    data,
                    content_type="application/json",
                    headers={"Idempotency-Key": str(uuid4())},
                ).status_code
            finally:
                connections.close_all()

        with ThreadPoolExecutor(max_workers=2) as pool:
            self.assertEqual(sorted(pool.map(book, profiles)), [201, 409])
        self.assertEqual(Lesson.objects.count(), 1)
        self.assertEqual(Material.objects.count(), 1)
        self.assertEqual(LessonChange.objects.count(), 1)
