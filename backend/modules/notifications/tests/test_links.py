from datetime import UTC, date, datetime, timedelta
from typing import Any
from unittest.mock import patch

from django.test import Client, TestCase
from django.utils import timezone
from tests.base import StudioFixture, key

from modules.content.public import Block, Material, add_block
from modules.identity.public import Student
from modules.planning.public import Lesson
from modules.practice.public import Adaptation, Assignment, Feedback, issue_homework
from modules.progress.public import MonthlyReport

ROOT = "/api/v2"


class NoticeLinks(StudioFixture, TestCase):
    def notices(self, actor: Client, kind: str) -> list[dict[str, Any]]:
        items = actor.get(ROOT + "/notifications").json()["items"]
        summary = actor.get(ROOT + "/home").json()["notifications"]
        self.assertEqual(summary, items)
        return [item for item in items if item["kind"] == kind]

    def work(self) -> Assignment:
        block = add_block(self.lesson.material, None, kind="open", prompt="Private exercise")
        return issue_homework(self.lesson.pk, block)

    def test_switching_language_changes_only_labels_on_both_pages(self) -> None:
        title = "Домашняя работа · Скоро занятие"
        self.lesson.material.title = title
        self.lesson.material.save(update_fields=["title"])
        self.work()
        (teacher,) = self.notices(self.owner, "upcoming")
        (pupil,) = self.notices(self.pupil, "homework")
        self.owner.defaults["HTTP_X_DILMS_LANGUAGE"] = "en"
        self.assertEqual(
            self.notices(self.owner, "upcoming"), [teacher | {"title": f"Upcoming lesson · {title}"}]
        )
        self.assertEqual(teacher["student_name"], "Мария")
        self.assertEqual(self.owner.get(ROOT + "/home").json()["lessons"][0]["title"], title)
        self.assertEqual(self.notices(self.pupil, "homework"), [pupil])
        self.pupil.defaults["HTTP_X_DILMS_LANGUAGE"] = "en"
        self.assertEqual(
            self.notices(self.pupil, "homework"), [pupil | {"title": f"Homework · {title}"}]
        )
        read = self.pupil.post(ROOT + "/notifications/read", {"keys": [pupil["key"]]}, **key())
        self.assertEqual(read.status_code, 200)
        self.pupil.defaults["HTTP_X_DILMS_LANGUAGE"] = "ru"
        self.assertEqual(self.notices(self.pupil, "homework"), [pupil | {"read": True}])
        self.other.defaults["HTTP_X_DILMS_LANGUAGE"] = "en"
        self.assertEqual(self.notices(self.other, "homework"), [])
        self.support.defaults["HTTP_X_DILMS_LANGUAGE"] = "en"
        self.assertEqual(self.support.get(ROOT + "/home").status_code, 403)

    def test_english_balance_is_still_private_to_the_teacher(self) -> None:
        self.owner.defaults["HTTP_X_DILMS_LANGUAGE"] = self.pupil.defaults["HTTP_X_DILMS_LANGUAGE"] = (
            "en"
        )
        with patch(
            "modules.notifications.application.low_balances", return_value=[(self.student.pk, 2, 1)]
        ):
            (balance,) = self.notices(self.owner, "balance")
            self.assertEqual(balance["title"], "Lessons remaining · 2")
            self.assertEqual(balance["student_name"], self.student.name)
            self.assertEqual(self.notices(self.pupil, "balance"), [])

    def test_only_the_pupil_sees_their_next_visible_call_destination(self) -> None:
        url = ROOT + "/home"
        self.assertIsNone(self.pupil.get(url).json()["next_call_url"])
        self.student.call_url = "https://example.test/regular"
        self.student.save()
        self.assertEqual(self.pupil.get(url).json()["next_call_url"], self.student.call_url)
        self.lesson.call_url = "https://example.test/override"
        self.lesson.save()
        response = self.pupil.get(url)
        self.assertEqual(response.json()["next_call_url"], self.lesson.call_url)
        self.assertNotIn(self.student.call_url, response.content.decode())
        self.assertIsNone(self.other.get(url).json()["next_call_url"])
        self.assertIsNone(self.owner.get(url).json()["next_call_url"])
        self.assertEqual(self.support.get(url).status_code, 403)
        self.lesson.material.published = False
        self.lesson.material.save()
        self.assertIsNone(self.pupil.get(url).json()["next_call_url"])

    def test_home_includes_actual_duration_until_meeting_ends(self) -> None:
        self.lesson.duration = 37
        self.lesson.save()
        with patch("django.utils.timezone.now", return_value=self.lesson.start + timedelta(minutes=36)):
            for actor in (self.owner, self.pupil):
                (meeting,) = actor.get(ROOT + "/home").json()["lessons"]
                self.assertEqual(meeting["duration"], 37)
                self.assertEqual(meeting["student_id"], self.student.pk)
            self.assertEqual(self.other.get(ROOT + "/home").json()["lessons"], [])
        with patch("django.utils.timezone.now", return_value=self.lesson.ends_at):
            self.assertEqual(self.owner.get(ROOT + "/home").json()["lessons"], [])

    def test_timing_and_identity_follow_the_recipient(self) -> None:
        (teacher,) = self.notices(self.owner, "upcoming")
        (pupil,) = self.notices(self.pupil, "upcoming")
        self.assertEqual(teacher["student_name"], self.student.name)
        self.assertEqual(teacher["student_id"], self.student.pk)
        self.assertIsNone(pupil["student_name"])
        self.assertIsNone(pupil["student_id"])
        self.assertTrue(pupil["starts_at"])
        self.assertEqual(teacher["starts_at"], pupil["starts_at"])
        self.assertEqual(self.notices(self.other, "upcoming"), [])
        work = self.work()
        Assignment.objects.filter(pk=work.pk).update(due=date(2032, 1, 25))
        (item,) = self.notices(self.pupil, "homework")
        self.assertEqual(item["due"], "2032-01-25")
        self.assertIsNone(item["student_name"])
        self.assertEqual(self.notices(self.other, "homework"), [])

    def test_read_reminder_changes_at_fifteen_minutes_and_lasts_until_end(self) -> None:
        (early,) = self.notices(self.pupil, "upcoming")
        self.pupil.post(ROOT + "/notifications/read", {"keys": [early["key"]]}, **key())
        work = self.work()
        self.assertEqual(
            self.pupil.get(ROOT + "/home").json()["notifications"][0]["block_id"], work.block_id
        )
        with patch(
            "modules.notifications.application.current_time",
            return_value=self.lesson.start - timedelta(minutes=15),
        ):
            (near,) = self.notices(self.pupil, "soon")
            self.assertFalse(near["read"])
            self.assertNotEqual(early["key"], near["key"])
            self.pupil.post(ROOT + "/notifications/read", {"keys": [near["key"]]}, **key())
        with patch(
            "modules.notifications.application.current_time",
            return_value=self.lesson.start + timedelta(minutes=1),
        ):
            self.assertEqual(self.notices(self.pupil, "soon"), [near | {"read": True}])
        with patch("modules.notifications.application.current_time", return_value=self.lesson.ends_at):
            self.assertEqual(self.notices(self.pupil, "soon"), [])

    def test_due_day_uses_pupil_zone_and_remains_read_after_midnight(self) -> None:
        self.pupil.defaults["HTTP_X_DILMS_LANGUAGE"] = "en"
        work = self.work()
        Student.objects.filter(pk=self.student.pk).update(timezone="Asia/Shanghai")
        Assignment.objects.filter(pk=work.pk).update(due=date(2031, 3, 2))
        boundary = datetime(2031, 3, 1, 16, tzinfo=UTC)
        with patch(
            "modules.notifications.application.current_time",
            return_value=boundary - timedelta(minutes=1),
        ):
            (task,) = self.notices(self.pupil, "homework")
            self.pupil.post(ROOT + "/notifications/read", {"keys": [task["key"]]}, **key())
        with patch("modules.notifications.application.current_time", return_value=boundary):
            (due,) = self.notices(self.pupil, "due")
            self.assertEqual(due["title"], "Due today · Test room")
            self.assertFalse(due["read"])
            self.assertNotEqual(due["key"], task["key"])
            self.pupil.post(ROOT + "/notifications/read", {"keys": [due["key"]]}, **key())
        with patch(
            "modules.notifications.application.current_time", return_value=boundary + timedelta(days=1)
        ):
            (late,) = self.notices(self.pupil, "due")
            self.assertEqual(late["title"], "Overdue · Test room")
            self.assertTrue(late["read"])
            self.assertEqual(late["key"], due["key"])

    def test_comment_changes_and_unfinished_reinforcement_are_separate_private_events(self) -> None:
        work = self.work()
        posted = self.pupil.post(
            f"{ROOT}/assignments/{work.pk}/attempts",
            {"expected_version": 0, "answer": {"type": "text", "value": "Not in notice"}},
            **key(),
        )
        comment = Feedback.objects.create(
            attempt_id=posted.json()["id"], kind="comment", body="Private comment"
        )
        (notice,) = self.notices(self.pupil, "comment")
        self.assertNotIn("Private comment", str(notice))
        self.pupil.post(ROOT + "/notifications/read", {"keys": [notice["key"]]}, **key())
        Feedback.objects.filter(pk=comment.pk).update(version=1, body="Different comment")
        (edited,) = self.notices(self.pupil, "comment")
        self.assertFalse(edited["read"])
        self.assertNotEqual(notice["key"], edited["key"])
        Assignment.objects.filter(pk=work.pk).update(status="correct")
        branch = Adaptation.objects.create(
            assignment=work, steps=[{}, {}], explanation="Private", released=1
        )
        (reinforce,) = self.notices(self.pupil, "reinforce")
        self.assertEqual(reinforce["block_id"], work.block_id)
        self.assertEqual(self.notices(self.other, "reinforce"), [])
        self.assertEqual(self.notices(self.other, "comment"), [])
        Adaptation.objects.filter(pk=branch.pk).update(completed=1)
        self.assertEqual(self.notices(self.pupil, "reinforce"), [])

    def test_returned_work_has_exact_block_and_preserves_read_state(self) -> None:
        self.work()
        work = self.work()
        submitted = self.pupil.post(
            f"{ROOT}/assignments/{work.pk}/attempts",
            {"expected_version": 0, "answer": {"type": "text", "value": "Private answer"}},
            **key(),
        )
        self.assertEqual(submitted.status_code, 201, submitted.content)
        (teacher_notice,) = self.notices(self.owner, "submitted")
        self.assertEqual(teacher_notice["block_id"], work.block_id)
        reviewed = self.owner.post(
            f"{ROOT}/attempts/{submitted.json()['id']}/feedback",
            {"kind": "returned", "body": "Private feedback", "expected_version": 1},
            **key(),
        )
        self.assertEqual(reviewed.status_code, 201, reviewed.content)
        (item,) = self.notices(self.pupil, "returned")
        self.assertEqual(
            item,
            {
                "key": item["key"],
                "kind": "returned",
                "read": False,
                "title": "Нужна доработка · Test room",
                "lesson_id": self.lesson.pk,
                "block_id": work.block_id,
                "report_month": None,
                "student_id": None,
                "student_name": None,
                "starts_at": None,
                "due": None,
            },
        )
        read = {"keys": [item["key"]]}
        self.assertEqual(self.pupil.post(ROOT + "/notifications/read", read, **key()).status_code, 200)
        self.assertEqual(self.notices(self.pupil, "returned"), [item | {"read": True}])
        self.assertEqual(self.notices(self.other, "returned"), [])
        self.assertEqual(self.other.post(ROOT + "/notifications/read", read, **key()).status_code, 404)
        for path in ("/home", "/notifications"):
            self.assertEqual(self.support.get(ROOT + path).status_code, 403)
        Block.objects.filter(pk=work.block_id).update(visible=False)
        self.assertEqual(self.notices(self.pupil, "returned"), [])
        self.assertEqual(self.pupil.post(ROOT + "/notifications/read", read, **key()).status_code, 404)

    def test_exact_lesson_and_material_fallback_do_not_cross_profiles(self) -> None:
        earlier = Lesson.objects.create(
            student=self.student,
            material=self.lesson.material,
            start=self.lesson.start - timedelta(days=1),
        )
        linked, imported, invalid = self.work(), self.work(), self.work()
        Assignment.objects.filter(pk=imported.pk).update(lesson=None)
        other = Student.objects.exclude(pk=self.student.pk).get()
        foreign = Lesson.objects.create(
            student=other,
            material=Material.objects.create(student=other, title="Other", published=True),
            start=earlier.start - timedelta(days=1),
        )
        Assignment.objects.filter(pk=invalid.pk).update(lesson=foreign)
        homework = self.notices(self.pupil, "homework")
        self.assertEqual(
            [(item["lesson_id"], item["block_id"]) for item in homework],
            [(earlier.pk, imported.block_id), (self.lesson.pk, linked.block_id)],
        )
        (meeting,) = self.notices(self.pupil, "upcoming")
        self.assertIsNone(meeting["block_id"])
        self.assertIsNone(meeting["report_month"])
        Lesson.objects.filter(pk__in=[self.lesson.pk, foreign.pk]).update(deleted_at=timezone.now())
        self.assertEqual(
            self.notices(self.pupil, "homework"),
            [homework[0], homework[1] | {"lesson_id": earlier.pk}],
        )
        self.assertEqual(self.pupil.get(f"{ROOT}/assignments/{invalid.pk}").status_code, 404)
        refused = self.pupil.post(
            f"{ROOT}/assignments/{invalid.pk}/attempts",
            {"expected_version": 0, "answer": {"type": "text", "value": "Answer"}},
            **key(),
        )
        self.assertEqual(refused.status_code, 404)
        # Restore the simulated legacy mismatch before PostgreSQL checks the composite FK.
        Assignment.objects.filter(pk=invalid.pk).update(lesson=self.lesson)
        self.lesson.material.published = False
        self.lesson.material.save(update_fields=["published"])
        self.assertEqual(self.notices(self.pupil, "homework"), [])

    def test_submission_via_shared_material_after_trash_and_restore(self) -> None:
        work = self.work()
        backup = Lesson.objects.create(
            student=self.student,
            material=self.lesson.material,
            start=self.lesson.start - timedelta(days=1),
        )
        (notice,) = self.notices(self.pupil, "homework")
        self.assertEqual(notice["lesson_id"], self.lesson.pk)
        deleted = self.owner.delete(f"{self.base}?expected_version=0")
        self.assertEqual(deleted.status_code, 204, deleted.content)
        self.assertEqual(self.notices(self.pupil, "homework"), [notice | {"lesson_id": backup.pk}])
        room = self.pupil.get(f"{ROOT}/lessons/{backup.pk}/room").json()
        assignment = room["blocks"][0]["assignment"]
        self.assertEqual((assignment["id"], assignment["lesson_id"]), (work.pk, backup.pk))
        submitted = self.pupil.post(
            f"{ROOT}/assignments/{work.pk}/attempts",
            {"expected_version": assignment["version"], "answer": {"type": "text", "value": "Answer"}},
            **key(),
        )
        self.assertEqual(submitted.status_code, 201, submitted.content)
        (item,) = self.owner.get(ROOT + "/review-queue").json()["items"]
        self.assertEqual(
            (item["id"], item["lesson_id"], item["block_id"]), (work.pk, backup.pk, work.block_id)
        )
        self.assertEqual(item["lesson_title"], room["lesson"]["title"])
        (teacher_notice,) = self.notices(self.owner, "submitted")
        self.assertEqual(teacher_notice["lesson_id"], backup.pk)
        self.assertEqual(teacher_notice["block_id"], work.block_id)
        self.assertEqual(self.notices(self.other, "homework"), [])
        restored = self.owner.post(f"{self.base}/restore", {"expected_version": 1}, **key())
        self.assertEqual(restored.status_code, 200, restored.content)
        self.assertEqual(
            self.notices(self.owner, "submitted"), [teacher_notice | {"lesson_id": self.lesson.pk}]
        )
        self.assertEqual(
            self.owner.get(ROOT + "/review-queue").json()["items"],
            [item | {"lesson_id": self.lesson.pk}],
        )

    def test_only_the_recipient_sees_the_published_month_without_report_text(self) -> None:
        report = MonthlyReport.objects.create(
            student=self.student,
            month=date(2031, 4, 1),
            published={"text": "Public snapshot"},
            draft={"text": "Private changes"},
            published_at=timezone.now(),
        )
        (item,) = self.notices(self.pupil, "report")
        self.assertEqual(item["title"], "Опубликован отчёт · 2031-04")
        self.pupil.defaults["HTTP_X_DILMS_LANGUAGE"] = "en"
        self.assertEqual(
            self.notices(self.pupil, "report"), [item | {"title": "Report published · 2031-04"}]
        )
        self.assertEqual(item["report_month"], "2031-04")
        self.assertIsNone(item["lesson_id"])
        self.assertIsNone(item["block_id"])
        self.assertNotIn("Public snapshot", str(item))
        self.assertNotIn("Private changes", str(item))
        for actor in (self.other, self.owner):
            self.assertEqual(self.notices(actor, "report"), [])
        report.published = None
        report.save(update_fields=["published"])
        self.assertEqual(self.notices(self.pupil, "report"), [])
