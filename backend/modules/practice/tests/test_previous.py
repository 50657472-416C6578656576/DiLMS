from django.contrib.auth.models import User
from django.test import TestCase
from django.utils import timezone

from modules.content.public import Block, BlockRevision, create_material
from modules.identity.public import Student, Studio, SupportAdmin
from modules.planning.public import Lesson

from ..models import Assignment

URL = "/api/v2/previous-homework/"


class PreviousHomeworkTests(TestCase):
    def setUp(self) -> None:
        self.teacher = User.objects.create_user(username="teacher")
        Studio.objects.create(owner=self.teacher)
        self.pupil = User.objects.create_user(username="pupil")
        student = Student.objects.create(user=self.pupil, name="Sam")
        material = create_material(student.pk, "Topic", published=True)
        self.lesson = Lesson.objects.create(student=student, material=material, start=timezone.now())
        self.block = Block.objects.create(pk=54, material=material, position=1, visible=True)
        old, current = [
            BlockRevision.objects.create(
                pk=pk, block=self.block, number=number, kind="open", prompt="Question", created_at=None
            )
            for number, pk in enumerate([12, 54], 1)
        ]
        self.block.current_revision = current
        self.block.save()
        self.old = Assignment.objects.create(
            pk=71,
            student=student,
            material=material,
            block=self.block,
            block_revision=old,
            mode="homework",
            released=True,
            retired_at=timezone.now(),
            created_at=None,
        )
        self.current = Assignment.objects.create(
            pk=79,
            student=student,
            material=material,
            block=self.block,
            block_revision=current,
            mode="homework",
            released=True,
            predecessor=self.old,
            created_at=None,
        )
        self.target = {"lesson_id": self.lesson.pk, "block_id": self.block.pk}
        self.client.force_login(self.pupil)

    def test_old_and_current_links_only_return_the_room_and_block_for_both_roles(self) -> None:
        for user in (self.pupil, self.teacher):
            self.client.force_login(user)
            for revision in ("12", "54"):
                with self.subTest(user=user.username, revision=revision):
                    self.assertEqual(self.client.get(URL + revision).json(), self.target)
            self.assertEqual(self.client.get(URL + str(self.current.pk)).status_code, 404)

    def test_other_pupil_support_and_visitor_do_not_receive_a_target(self) -> None:
        other = User.objects.create_user(username="other")
        Student.objects.create(user=other, name="Jo")
        self.client.force_login(other)
        for revision in ("12", "54"):
            result = self.client.get(URL + revision)
            self.assertEqual(result.status_code, 404)
            self.assertEqual(result.json(), self.client.get(URL + "999").json())
        support = User.objects.create_user(username="support", is_staff=True, is_superuser=True)
        SupportAdmin.objects.create(user=support)
        self.client.force_login(support)
        self.assertEqual(self.client.get(URL + "12").status_code, 403)
        self.client.logout()
        self.assertEqual(self.client.get(URL + "12").status_code, 401)

    def test_numeric_collision_with_an_unrelated_accessible_assignment(self) -> None:
        block = Block.objects.create(pk=12, material=self.lesson.material, position=2, visible=True)
        revision = BlockRevision.objects.create(
            pk=98, block=block, number=1, kind="open", prompt="Other"
        )
        block.current_revision = revision
        block.save()
        Assignment.objects.create(
            pk=12,
            student=self.lesson.student,
            material=self.lesson.material,
            block=block,
            block_revision=revision,
            mode="homework",
            released=True,
        )
        self.assertEqual(self.client.get(URL + "12").json(), self.target)
        self.current.released = False
        self.current.save()
        self.assertEqual(self.client.get(URL + "12").status_code, 404)

    def test_both_versions_require_access_and_homework_mode(self) -> None:
        self.old.released = False
        self.old.save()
        self.assertEqual(self.client.get(URL + "12").status_code, 404)
        self.assertEqual(self.client.get(URL + "54").json(), self.target)
        self.client.force_login(self.teacher)
        self.assertEqual(self.client.get(URL + "12").json(), self.target)
        self.old.mode = "classwork"
        self.old.save()
        self.assertEqual(self.client.get(URL + "12").status_code, 404)
        self.old.mode = "homework"
        self.old.save()
        self.current.mode = "classwork"
        self.current.save()
        self.assertEqual(self.client.get(URL + "12").status_code, 404)

    def test_hidden_or_retired_work_and_removed_lesson_cannot_be_opened(self) -> None:
        self.block.visible = False
        self.block.save()
        self.assertEqual(self.client.get(URL + "12").status_code, 404)
        self.block.visible = True
        self.block.save()
        self.current.retired_at = timezone.now()
        self.current.save()
        self.assertEqual(self.client.get(URL + "12").status_code, 404)
        self.current.retired_at = None
        self.current.save()
        self.lesson.deleted_at = timezone.now()
        self.lesson.save()
        self.assertEqual(self.client.get(URL + "12").status_code, 404)

    def test_invalid_revision_numbers(self) -> None:
        for revision in ("-1", "0", "9007199254740992", "invalid"):
            with self.subTest(revision=revision):
                self.assertEqual(self.client.get(URL + revision).status_code, 422)
