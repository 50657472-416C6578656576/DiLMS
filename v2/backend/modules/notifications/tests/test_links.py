from datetime import date, timedelta
from typing import Any

from django.test import Client, TestCase
from django.utils import timezone
from tests.base import StudioFixture, key

from modules.content.public import Block, Material, add_block
from modules.identity.public import Student
from modules.planning.public import Lesson
from modules.practice.public import Assignment, issue_homework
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
