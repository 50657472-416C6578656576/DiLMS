from datetime import date, timedelta

from django.contrib.auth.models import User
from django.test import TestCase
from django.utils import timezone

from modules.content.public import add_block, create_material
from modules.identity.public import Student, Studio
from modules.planning.public import Lesson

from ..issuance import issue
from ..models import Assignment

QUEUE = "/api/v2/review-queue"


class QueueViewTests(TestCase):
    def setUp(self) -> None:
        self.teacher = User.objects.create_user(username="teacher")
        Studio.objects.create(owner=self.teacher)
        self.client.force_login(self.teacher)
        self.next_start = timezone.now()

    def work(
        self, pupil: Student, status: str, *, priority: bool = False, mode: str = "homework"
    ) -> Assignment:
        self.next_start += timedelta(days=1)
        material = create_material(pupil.pk, "Travel", published=True)
        lesson = Lesson.objects.create(student=pupil, material=material, start=self.next_start)
        block = add_block(material, self.teacher.pk, kind="open", prompt="Where?", visible=True)
        work = issue(lesson.pk, block, mode)
        work.status = status
        work.priority = priority
        work.carried_assistance = priority
        work.save()
        return work

    def test_active_priority_before_dated_work_in_both_views_and_student_scopes(self) -> None:
        pupil = Student.objects.create(name="Sam")
        dated = self.work(pupil, "draft")
        dated.due = date(2031, 7, 1)
        dated.save()
        completed = self.work(pupil, "accepted", priority=True)
        draft = self.work(pupil, "draft", priority=True)
        returned = self.work(pupil, "returned", priority=True)
        classwork = self.work(pupil, "correct", mode="classwork")
        other = self.work(Student.objects.create(name="Jo"), "draft")

        for view in ("homework", "all"):
            expected = [draft.pk, returned.pk, dated.pk, completed.pk]
            if view == "all":
                expected.append(classwork.pk)
            with self.subTest(view=view):
                overview = self.client.get(QUEUE, {"view": view}).json()
                self.assertEqual([row["id"] for row in overview["items"]], [*expected, other.pk])
                selected = {"view": view, "student_id": pupil.pk, "limit": 3}
                first = self.client.get(QUEUE, selected).json()
                self.assertEqual(first["total"], len(expected))
                self.assertEqual([row["id"] for row in first["items"]], expected[:3])
                self.assertTrue(first["next_cursor"])
                self.assertTrue(first["items"][0]["assisted"])
                self.assertEqual(first["items"][0]["lesson_title"], "Travel")
                second = self.client.get(QUEUE, selected | {"cursor": first["next_cursor"]}).json()
                self.assertEqual(first["items"] + second["items"], overview["items"][:-1])
                self.assertIsNone(second["next_cursor"])
