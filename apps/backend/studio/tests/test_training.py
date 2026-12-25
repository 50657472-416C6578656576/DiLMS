from datetime import UTC, date, datetime, timedelta
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.db import IntegrityError
from django.test import Client, TestCase

from studio.models import Student, Studio, SupportAdmin, VocabularyAttempt, VocabularyEntry
from studio.training import prompt_for, statistics

from .test_repetition import grade
from .test_vocabulary import identity, lesson, link


def submission(word, answer="", **options):
    return {
        **identity(word),
        "review_revision": word.get("review", {}).get("revision", 0),
        "request_id": str(uuid4()),
        "mode": "write",
        "direction": "en",
        "answer": answer,
        "assisted": False,
        **options,
    }


class Training(TestCase):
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

    def post(self, data, status=200, *, action="train", client=None):
        response = (client or self.client).post(
            self.url + action + "/", data, content_type="application/json"
        )
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def add(self, term, translation="", **extra):
        data = {"term": term, "translation": translation, **extra}
        return self.post(data, action="add", client=self.tutor)["entry"]

    def test_aliases_shared_prompts_both_directions_and_hidden_synonyms(self):
        word = self.add("train", "поезд")
        self.add("express", " ПоЕзД ", aliases=["café's shuttle"])
        self.add("secret", "поезд", **link(lesson(self.student, published=False)))
        self.add("train", "тренироваться")
        self.assertTrue(self.post(submission(word, "CaFE\u0301’S  Shuttle"))["correct"])
        other = self.add("TRAIN", "обучать")
        self.assertTrue(self.post(submission(other, "ТРЕНИРОВАТЬСЯ", direction="ru"))["correct"])
        another = self.add("shuttle", "поезд")
        self.assertFalse(self.post(submission(another, "secret"))["correct"])
        quick = self.add("quick", "быстрый")
        rapid = self.add("rapid", "стремительный", aliases=["Quick"])
        reverse = self.post(submission(quick, "стремительный", direction="ru"))
        self.assertTrue(reverse["correct"] and reverse["alternative"])
        self.assertIsNone(reverse["stat"])
        self.assertFalse(self.post(submission(rapid, "быстрый", direction="ru"))["correct"])

    def test_single_quotes_do_not_reveal_answers_or_split_contractions(self):
        word = VocabularyEntry(
            term="go",
            definition="The verb ‘go’ describes movement.",
            examples=["We go now. Say 'go'!", "Say ‘go’ now."],
        )
        self.assertEqual(prompt_for(word, "definition"), "")
        self.assertEqual(prompt_for(word, "context"), "Say '___' now.")
        for term, text in [("can", "I can't"), ("run", "Run's car"), ("run", "We re-run it")]:
            self.assertEqual(prompt_for(VocabularyEntry(term=term, examples=[text]), "context"), "")

    def test_context_accepts_secondary_examples_without_leaking_other_clues(self):
        run = self.add("run", examples=["I run daily."])
        jog = self.add("jog", examples=["We jog every morning.", "I jog daily."])
        result = self.post(submission(run, "jog", mode="context"))
        self.assertTrue(result["alternative"] and result["correct"])
        self.assertIsNone(result["stat"])
        legacy = submission(jog, "run", mode="context")
        first = self.post(legacy)
        self.assertFalse(first["correct"])
        self.assertEqual(self.post(legacy), first)
        self.post(legacy | {"example": 1}, 409)
        hidden = self.add("sprint", examples=["I sprint daily."])
        self.post(identity(hidden), action="remove", client=self.tutor)
        walk = self.add("walk", examples=["I walk daily."])
        self.assertFalse(self.post(submission(walk, "sprint", mode="context"))["correct"])

    def test_selected_context_controls_alternatives_and_retry_identity(self):
        quick = self.add("quick", examples=["It is quick.", "A quick reply helps."])
        fast = self.add("fast", examples=["It is fast."])
        attempt = submission(quick, "fast", mode="context", example=1)
        result = self.post(attempt)
        self.assertFalse(result["correct"])
        self.assertEqual(result["stat"]["written"], 1)
        self.assertEqual(self.post(attempt), result)
        self.post(attempt | {"example": 0}, 409)
        self.post({k: v for k, v in attempt.items() if k != "example"}, 409)
        self.assertEqual(VocabularyAttempt.objects.count(), 1)
        shared = self.post(submission(fast, "quick", mode="context", example=0))
        self.assertTrue(shared["correct"] and shared["alternative"])
        self.assertIsNone(shared["stat"])

    def test_selected_context_uses_original_index_and_accepts_matching_secondary_clues(self):
        word = self.add(
            "quick",
            aliases=["rapid"],
            examples=["It is quick.", "Quick, rapid!", "Quick, quick!", "A quick reply helps."],
        )
        other = self.add("swift", examples=["Be swift.", "A swift reply helps."])
        attempt = submission(word, "swift", mode="context", example=3)
        for example in (-1, 1, 2, 4, True, 0.5, "3", None, []):
            with self.subTest(example=example):
                self.post(attempt | {"example": example}, 400)
        self.assertFalse(VocabularyAttempt.objects.exists())
        result = self.post(attempt)
        self.assertTrue(result["alternative"] and result["correct"])
        self.post(identity(other), action="remove", client=self.tutor)
        self.assertEqual(self.post(attempt), result)
        self.assertEqual(VocabularyAttempt.objects.count(), 1)

    def test_pasted_hyphens_and_invisible_formatting_match_whole_words_only(self):
        word = self.add("check-in", "регистрация")
        self.assertTrue(self.post(submission(word, "check\u2011in"))["correct"])
        phrase = self.add("catch\u200b up", "наверстать")
        self.assertTrue(self.post(submission(phrase, "catch up"))["correct"])
        fragment = self.add("check", examples=["Please re\u2011check it."])
        self.post(submission(fragment, "check", mode="context"), 400)
        self.post({"term": "\u200b"}, 400, action="add")
        self.post({"term": "check-in", "aliases": ["check\u2011in"]}, 400, action="add")

    def test_replay_survives_withdrawn_distractor_but_never_returns_its_text(self):
        meeting = lesson(self.student)
        word = self.add("cloud", "облако")
        distractor = self.add("rain", "дождь", **link(meeting))
        data = submission(word, distractor["term"], mode="choice")
        result = self.post(data)
        meeting.material.published = False
        meeting.material.save()
        self.assertEqual(self.post(data), result)
        self.assertNotIn("rain", str(result))
        self.assertEqual(VocabularyAttempt.objects.count(), 1)
        self.post(identity(word), action="remove", client=self.tutor)
        self.post(data, 404)

    def test_definition_and_example_without_translation_do_not_reveal_answers(self):
        word = self.add(
            "check in",
            aliases=["register"],
            examples=[
                "Check in, check in!",
                "Re-check in.",
                "Check in and register first.",
                "Check in ___ please.",
                "Check in!",
                "Please CHECK  IN here.",
            ],
            definition="To report your arrival.",
        )
        row = VocabularyEntry.objects.get(pk=word["id"])
        self.assertEqual(prompt_for(row, "context"), "Please ___ here.")
        self.assertEqual(prompt_for(row, "definition"), "To report your arrival.")
        for mode in ("choice", "cards", "write"):
            extra = {"remembered": True} if mode == "cards" else {}
            self.post(submission(word, mode=mode, **extra), 400)
        self.post(submission(word, mode="context", direction="ru"), 400)
        alias = self.post(submission(word, "REGISTER", mode="context"))
        self.assertTrue(alias["correct"])
        self.assertFalse(alias["alternative"])
        self.assertEqual(alias["stat"]["produced"], 1)
        second = self.add("sign in", definition="to report your arrival.")
        self.assertTrue(self.post(submission(second, "check in", mode="definition"))["alternative"])
        third = self.add("enter", examples=["Please enter here."])
        self.assertTrue(self.post(submission(third, "register", mode="context"))["alternative"])
        bad = self.add(
            "fly", aliases=["soar"], definition="To soar above the trees.", examples=["Butterfly."]
        )
        for mode in ("definition", "context"):
            self.post(submission(bad, "fly", mode=mode), 400)

    @patch("studio.vocabulary._today")
    def test_alternative_does_not_grade_either_word_or_extend_the_interval(self, today):
        today.return_value = date(2026, 2, 1)
        word = self.add("trip", "поездка", aliases=["voyage"])
        other = self.add("journey", "поездка")
        known = self.post(submission(word, "voyage"))
        self.assertFalse(known["alternative"])
        today.return_value += timedelta(days=1)
        attempt = submission(known["entry"], "Journey")
        result = self.post(attempt)
        self.assertTrue(result["alternative"] and result["correct"])
        self.assertFalse(result["typo"])
        self.assertEqual(result["stat"], known["stat"])
        self.assertEqual(
            result["entry"]["review"],
            {"revision": 2, "stage": 1, "due_on": "2026-02-03", "due": False},
        )
        self.post(attempt | {"mode": "choice"}, 409)
        self.post(attempt | {"mode": "alt_write"}, 400)
        self.post(submission(result["entry"], "trip"), 409)
        # A replay returns the same verdict even if the other meaning has gone.
        self.post(identity(other), action="remove", client=self.tutor)
        self.assertEqual(self.post(attempt), result)
        self.assertEqual(self.client.get(self.url).json()["stats"], [known["stat"]])
        self.assertEqual(VocabularyAttempt.objects.count(), 2)

    @patch("django.utils.timezone.now")
    def test_first_attempt_per_pupil_day_retries_and_legacy_review(self, clock):
        clock.return_value = datetime(2026, 1, 1, 15, 59, tzinfo=UTC)
        word = self.add("light", "свет")
        data = submission(word, "light")
        first = self.post(data)
        self.assertEqual(first["entry"]["review"]["due_on"], "2026-01-02")
        self.assertEqual(self.post(data), first)
        self.post(data | {"answer": "other"}, 409)
        self.post(submission(word, "light"), 409)
        self.post(submission(first["entry"], "light"), 409)
        self.post(grade(first["entry"]), 409, action="review")
        self.assertEqual(VocabularyAttempt.objects.count(), 1)
        clock.return_value += timedelta(minutes=1)
        # Replaying a lost response after midnight must not consume the next day.
        self.assertTrue(self.post(data)["entry"]["review"]["due"])
        today = self.post(submission(first["entry"], "light"))
        self.assertEqual(today["entry"]["review"]["due_on"], "2026-01-05")
        self.assertEqual(today["stat"]["written"], 2)
        clock.return_value += timedelta(days=3)
        reviewed = self.post(grade(today["entry"]), action="review")["entry"]
        self.post(submission(reviewed, "light"), 409)
        self.assertEqual(self.client.get(self.url).json()["stats"], [today["stat"]])

    @patch("django.utils.timezone.now")
    def test_choice_self_rating_and_assistance_are_distinct_from_production(self, clock):
        clock.return_value = datetime(2026, 2, 1, tzinfo=UTC)
        word = self.add("book", "книга")
        self.add("movie", "фильм")
        day = date(2026, 2, 1)
        steps = [
            ("cards", "", False, 1),
            ("choice", "book", False, 1),
            ("choice", "book", False, 1),
            ("write", "book", False, 3),
            ("choice", "book", False, 1),
            ("write", "book", True, 1),
            ("write", "", True, 1),
            ("write", "other", False, 1),
        ]
        for mode, answer, assisted, days in steps:
            clock.return_value = datetime(day.year, day.month, day.day, tzinfo=UTC)
            extra = {"remembered": True} if mode == "cards" else {}
            result = self.post(submission(word, answer, mode=mode, assisted=assisted, **extra))
            if mode == "cards":
                self.assertIsNone(result["stat"])
            if assisted:
                self.assertEqual(result["correct"], bool(answer))
                self.assertEqual(result["stat"]["last"], "assisted" if answer else "wrong")
            word = result["entry"]
            day += timedelta(days=days)
            self.assertEqual(word["review"]["due_on"], day.isoformat())
        expected = {
            "id": word["id"],
            "choices": 3,
            "recognized": 3,
            "written": 4,
            "produced": 1,
            "assisted": 2,
            "last": "wrong",
            "recent": [True, True, False, False, False],
        }
        self.assertEqual(result["stat"], expected)
        for browser in self.tutor, self.client:
            self.assertEqual(browser.get(self.url).json()["stats"], [expected])

    def test_typos_are_feedback_only(self):
        for i, (term, answer, typo) in enumerate(
            (
                ("travel", "trvel", True),
                ("drive", "drives", True),
                ("booking", "bookong", True),
                ("world", "wrold", True),
                ("cold", "clod", False),
                ("something", "simethung", False),
            )
        ):
            with self.subTest(term=term):
                result = self.post(submission(self.add(term, f"value {i}"), answer))
                self.assertEqual(result["typo"], typo)
                self.assertFalse(result["correct"])
                self.assertEqual(result["entry"]["review"]["stage"], 0)
        choice = self.add("journey", "путешествие")
        self.add("journay", "ошибка")
        self.assertFalse(self.post(submission(choice, "journay", mode="choice"))["typo"])

    def test_changed_pairs_retire_scores_but_example_edits_preserve_them(self):
        word = self.add("visit", "посетить")
        first = submission(word, "visit")
        result = self.post(first)
        updated = self.post(identity(word) | {"examples": ["We visit."]}, action="examples")["entry"]
        self.assertEqual(self.client.get(self.url).json()["stats"], [result["stat"]])
        self.post(first, 409)
        for translation in ("навестить", "посетить"):
            updated = self.post(
                identity(updated) | {"term": "visit", "translation": translation, "topic": ""},
                action="edit",
                client=self.tutor,
            )["entry"]
            self.assertNotIn("review", updated)
            self.assertEqual(self.client.get(self.url).json()["stats"], [])
        self.post(first | identity(updated), 409)
        self.assertEqual(self.post(submission(updated, "visit"))["stat"]["produced"], 1)
        self.assertEqual(VocabularyAttempt.objects.count(), 2)
        cleared = self.post(identity(updated) | {"examples": []}, action="examples")["entry"]
        self.post(identity(cleared), action="remove", client=self.tutor)
        self.assertEqual(VocabularyAttempt.objects.count(), 2)
        self.assertEqual(self.client.get(self.url).json()["stats"], [])
        restored = self.post(
            {"id": cleared["id"], "revision": cleared["revision"] + 1},
            action="restore",
            client=self.tutor,
        )
        self.assertEqual(restored["entry"]["review"], cleared["review"])
        self.assertEqual(restored["stat"]["produced"], 1)
        self.assertEqual(self.client.get(self.url).json()["stats"], [restored["stat"]])

    def test_scoring_and_schedule_are_atomic_and_old_polls_never_mix_meanings(self):
        word = self.add("board", "сесть в поезд")
        attempt = submission(word, "board")
        with patch.object(VocabularyAttempt, "save", side_effect=IntegrityError):
            self.post(attempt, 409)
        self.assertNotIn("review", self.client.get(self.url).json()["entries"][0])
        self.assertFalse(VocabularyAttempt.objects.exists())
        self.post(attempt)
        snapshot = VocabularyEntry.objects.get(pk=word["id"])
        renamed = self.post(
            identity(word) | {"term": "board", "translation": "доска", "topic": ""},
            action="edit",
            client=self.tutor,
        )["entry"]
        self.post(submission(renamed, "mistake"))
        self.assertEqual(statistics([snapshot]), [])
        self.assertEqual(self.client.get(self.url).json()["stats"][0]["recent"], [False])

    def test_visibility_ownership_archive_and_authentication_also_guard_retries(self):
        meeting = lesson(self.student)
        word = self.add("ship", "корабль", **link(meeting))
        data = submission(word, "ship")
        self.post(data, 401, client=Client())
        for user, status in ((self.teacher, 403), (self.admin, 403), (self.other.user, 404)):
            browser = Client()
            browser.force_login(user)
            self.post(data, status, client=browser)
        other = VocabularyEntry.objects.create(
            student=self.other, author=self.teacher, term="car", term_key="car", translation="авто"
        )
        self.post(data | {"id": other.pk}, 404)
        self.post(data)
        meeting.material.published = False
        meeting.material.save()
        self.post(data, 404)
        self.assertEqual(self.client.get(self.url).json()["stats"], [])
        self.assertEqual(len(self.tutor.get(self.url).json()["stats"]), 1)
        self.student.archived = True
        self.student.save()
        self.post(data, 404)

    def test_rejects_malformed_attempts_before_scheduling(self):
        word = self.add("flight", "рейс")
        data = submission(word, "flight")
        for changed in (
            {"request_id": None},
            {"request_id": "bad"},
            {"direction": []},
            {"direction": "de"},
            {"mode": "custom"},
            {"mode": {}},
            {"assisted": 0},
            {"example": 0},
            {"correct": True},
            {"answer": None},
            {"answer": "a" * 501},
            {"answer": "bad\x00"},
            {"remembered": False},
            {"mode": "cards", "remembered": False},
            {"mode": "cards", "answer": "", "remembered": 1},
        ):
            with self.subTest(changed=changed):
                self.post(data | changed, 400)
        self.assertNotIn("review", self.client.get(self.url).json()["entries"][0])
        self.assertFalse(VocabularyAttempt.objects.exists())
