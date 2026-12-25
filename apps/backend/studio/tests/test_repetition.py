from datetime import UTC, date, datetime, timedelta
from unittest.mock import patch

from django.contrib.auth.models import User
from django.test import Client, TestCase

from studio.models import Student, Studio, SupportAdmin, VocabularyEntry

from .test_vocabulary import identity, lesson, link


def grade(entry, remembered=True):
    return identity(entry) | {
        "review_revision": entry.get("review", {}).get("revision", 0),
        "remembered": remembered,
    }


class Repetition(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher, pupil, other, cls.admin = [
            User.objects.create_user(username=name) for name in ("teacher", "sam", "lee", "support")
        ]
        Studio.objects.create(owner=cls.teacher, name="Studio", teacher="Tutor", timezone="UTC")
        SupportAdmin.objects.create(user=cls.admin)
        cls.student = Student.objects.create(user=pupil, name="Sam", timezone="Asia/Shanghai")
        cls.other = Student.objects.create(user=other, name="Lee", timezone="UTC")
        cls.url = f"/api/vocabulary/{cls.student.pk}/"

    def setUp(self):
        self.client.force_login(self.student.user)
        self.tutor = Client()
        self.tutor.force_login(self.teacher)
        pair = {"term": "train", "translation": "поезд"}
        self.word = self.post("add", pair, client=self.tutor)["entry"]

    def post(self, action, data, status=200, *, client=None):
        response = (client or self.client).post(
            self.url + action + "/", data, content_type="application/json"
        )
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def current(self):
        return self.client.get(self.url).json()["entries"][0]

    @patch("django.utils.timezone.now")
    def test_intervals_cap_and_restart_at_the_pupils_local_midnight(self, now):
        # Shanghai is already on leap day while the teacher is still on February 28.
        now.return_value = datetime(2024, 2, 28, 16, tzinfo=UTC)
        today = date(2024, 2, 29)
        self.assertNotIn("review", self.current())
        word = self.word
        steps = [(1, 1), (2, 3), (3, 7), (4, 14), (5, 30), (6, 60), (6, 60), (0, 1), (1, 1)]
        for count, (stage, days) in enumerate(steps, 1):
            with self.subTest(count=count):
                word = self.post("review", grade(word, remembered=stage != 0))["entry"]
                self.assertEqual(word["revision"], self.word["revision"])
                today += timedelta(days=days)
                self.assertEqual(
                    word["review"],
                    {"revision": count, "stage": stage, "due_on": today.isoformat(), "due": False},
                )
                now.return_value += timedelta(days=days, seconds=-1)
                self.assertEqual(self.current(), word)
                self.post("review", grade(word), 409)
                now.return_value += timedelta(seconds=1)
                self.assertEqual(self.current()["review"], word["review"] | {"due": True})
                self.post("review", grade(word) | {"review_revision": count - 1}, 409)
        now.return_value += timedelta(days=5)
        self.assertTrue(self.current()["review"]["due"])
        later = self.post("review", grade(word))["entry"]
        self.assertEqual(later["review"]["due_on"], (today + timedelta(days=5 + 3)).isoformat())

    def test_rejects_stale_words_invalid_grades_and_missing_translations(self):
        data = grade(self.word)
        for value in (1, 0, "true", "false", None, []):
            with self.subTest(value=value):
                self.post("review", data | {"remembered": value}, 400)
        self.post("review", data | {"revision": self.word["revision"] + 1}, 409)
        self.post("review", data | {"review_revision": 1}, 409)
        self.assertEqual(self.current(), self.word)
        incomplete = self.post("add", {"term": "ticket"})["entry"]
        self.post("review", grade(incomplete), 400)
        self.assertNotIn("review", self.current())

    def test_only_the_active_pupil_can_grade_visible_words(self):
        data = grade(self.word)
        self.post("review", data, 401, client=Client())
        for user, status in ((self.teacher, 403), (self.admin, 403), (self.other.user, 404)):
            browser = Client()
            browser.force_login(user)
            self.post("review", data, status, client=browser)
        foreign = VocabularyEntry.objects.create(
            student=self.other, author=self.teacher, term="city", term_key="city", translation="город"
        )
        self.post("review", data | {"id": foreign.pk}, 404)
        hidden = self.post(
            "add",
            {"term": "station", "translation": "станция", **link(lesson(self.student, published=False))},
            client=self.tutor,
        )["entry"]
        self.post("review", grade(hidden), 404)
        self.student.archived = True
        self.student.save()
        self.post("review", data, 404)
        self.assertFalse(VocabularyEntry.objects.exclude(review_count=0).exists())

    def test_topic_examples_and_matching_answer_preserve_progress_but_changed_pair_resets_it(self):
        word = self.post("review", grade(self.word))["entry"]
        review = word["review"]
        pair = {"term": word["term"], "translation": word["translation"], "topic": "Travel"}
        word = self.post("edit", identity(word) | pair, client=self.tutor)["entry"]
        self.assertEqual(word["review"], review)
        word = self.post("examples", identity(word) | {"examples": ["We took a train."]})["entry"]
        self.assertEqual(word["review"], review)
        definition = "A series of carriages pulled by an engine."
        word = self.post("definition", identity(word) | {"definition": definition}, client=self.tutor)[
            "entry"
        ]
        self.assertEqual(word["definition"], definition)
        self.assertEqual(word["examples"], ["We took a train."])
        self.assertEqual(word["review"], review)
        question = self.post("ask", {"phrase": word["translation"]})["request"]
        self.post(
            "resolve",
            {"id": question["id"], "term": word["term"], "definition": ""},
            400,
            client=self.tutor,
        )
        answer = self.post("resolve", {"id": question["id"], "term": word["term"]}, client=self.tutor)
        self.assertEqual(answer["entry"], word)
        for field, value in (("term", "express train"), ("translation", "экспресс")):
            pair[field] = value
            previous = word
            word = self.post("edit", identity(word) | pair, client=self.tutor)["entry"]
            self.assertNotIn("review", word)
            row = VocabularyEntry.objects.get(pk=word["id"])
            self.assertEqual((row.review_count, row.review_stage, row.review_due), (0, 0, None))
            self.post("review", grade(previous) | {"review_revision": 0}, 409)
            word = self.post("review", grade(word))["entry"]
            self.assertEqual(word["review"]["revision"], 1)
