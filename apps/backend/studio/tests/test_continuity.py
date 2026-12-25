from django.contrib.auth.models import User
from django.test import Client, TestCase

from studio.models import Block, Student, Studio, VocabularyEntry

from .test_vocabulary import lesson


class LessonContinuity(TestCase):
    def setUp(self):
        tutor = User.objects.create_user(username="teacher")
        pupil = User.objects.create_user(username="reader")
        Studio.objects.create(owner=tutor, name="Test", teacher="Teacher", timezone="UTC")
        self.student = Student.objects.create(user=pupil, name="Student", timezone="UTC")
        self.teacher = Client()
        self.teacher.force_login(tutor)
        self.client.force_login(pupil)
        self.lesson = lesson(self.student)
        self.material = self.lesson.material

    def test_quick_session_needs_an_eligible_word_the_pupil_can_access(self):
        def available():
            return self.client.get("/api/state/").json()["can_review_words"]

        self.assertNotIn("can_review_words", self.teacher.get("/api/state/").json())
        self.assertFalse(available())
        word = VocabularyEntry.objects.create(
            student=self.student,
            author=self.student.user,
            lesson=self.lesson,
            term="walk",
            definition="Walk slowly",
            examples=["He runs."],
        )
        self.assertFalse(available())
        word.examples = ["We walk every day."]
        word.save()
        self.assertTrue(available())
        word.archived = True
        word.save()
        self.assertFalse(available())
        word.translation, word.archived = "идти", False
        word.save()
        self.material.published = False
        self.material.save()
        self.assertFalse(available())

    def test_estimates_and_old_links_use_current_visible_assignments(self):
        def add(minutes, **fields):
            return Block.objects.create(
                material=self.material, position=0, minutes=minutes, kind="gap", prompt="Try", **fields
            )

        add(25, visible=True)
        add(9, visible=False)
        add(0)
        live = add(10, visible=True, homework=True)
        old = add(20, visible=True, homework=True, archived=True, superseded_by=live)
        hidden = add(50, visible=False, homework=True, archived=True, superseded_by=live)
        data = self.teacher.get("/api/state/").json()
        row = data["lessons"][0]
        self.assertEqual((row["planned_minutes"], row["unestimated"]), (34, 1))
        self.assertCountEqual(data["tasks"][0]["previous_ids"], [old.pk, hidden.pk])
        route = f"/api/room/{self.lesson.pk}/"
        self.assertEqual(self.teacher.get(route).json()["lesson"]["planned_minutes"], 34)
        pupil = self.client.get("/api/state/").json()
        self.assertEqual(pupil["tasks"][0]["previous_ids"], [old.pk])
        for item in (pupil["lessons"][0], self.client.get(route).json()["lesson"]):
            self.assertNotIn("planned_minutes", item)
            self.assertNotIn("unestimated", item)
        live.visible = False
        live.save()
        self.assertEqual(self.client.get("/api/state/").json()["tasks"], [])
