from datetime import timedelta
from typing import Any, cast
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.utils import timezone
from shared.types import Actor, UserId

from modules.content.public import Block, create_material
from modules.identity.public import Student, Studio, SupportAdmin
from modules.planning.public import Lesson
from modules.practice.public import Assignment

from .. import lexicon
from ..domain import Word, build_questions, next_interval
from ..models import (
    ExerciseBatch,
    ExerciseBatchItem,
    PhraseRequest,
    ReviewAttempt,
    ReviewSchedule,
    VocabularyEntry,
)
from ..selectors import visible_reviews

ROOT = "/api/v2"
REVIEWS = "/vocabulary/review-attempts"
PREVIEW = "/vocabulary/exercise-previews"
PUBLISH = "/vocabulary/exercise-batches"


class VocabularyTests(TestCase):
    def setUp(self) -> None:
        self.teacher = User.objects.create_user(username="teacher")
        self.client.force_login(self.teacher)
        Studio.objects.create(owner=self.teacher)
        self.pupil, self.other, self.admin = Client(), Client(), Client()
        for name, client in [("pupil", self.pupil), ("other", self.other), ("support", self.admin)]:
            user = User.objects.create_user(username=name)
            client.force_login(user)
            if name == "support":
                SupportAdmin.objects.create(user=user)
            else:
                Student.objects.create(name=name, user=user, timezone="Asia/Shanghai")
        self.student = Student.objects.get(name="pupil")
        self.path = f"/students/{self.student.pk}/vocabulary"
        self.material = create_material(self.student.pk, "Topic", published=True)
        self.lesson = Lesson.objects.create(
            student=self.student, material=self.material, start=timezone.now() + timedelta(days=2)
        )

    def send(
        self,
        client: Client,
        path: str,
        data: dict[str, Any],
        status: int = 201,
        method: str = "post",
        key: str | None = None,
    ) -> dict[str, Any]:
        response = getattr(client, method)(
            ROOT + path,
            data,
            content_type="application/json",
            headers={"Idempotency-Key": key or str(uuid4())},
        )
        self.assertEqual(response.status_code, status, response.content)
        return cast(dict[str, Any], response.json())

    def word(self, term: str, translation: str, **fields: object) -> dict[str, Any]:
        return self.send(self.client, self.path, {"term": term, "translation": translation, **fields})

    def batch(self, word: dict[str, Any]) -> dict[str, Any]:
        return {
            "student_id": self.student.pk,
            "material_id": self.material.pk,
            "lesson_id": self.lesson.pk,
            "expected_version": 0,
            "lesson_version": 0,
            "source": "translation",
            "target": "homework",
            "words": [{"id": word["id"], "version": word["version"]}],
        }

    def test_examples_are_shared_private_versions_stay_hidden_after_publication(self) -> None:
        word = self.word("coffee", "кофе", lesson_id=self.lesson.pk, lesson_version=0)
        path = f"/vocabulary/entries/{word['id']}"
        examples = ["Need coffee.", "Two coffees."]
        self.send(self.pupil, path, {"expected_version": 0, "translation": "X"}, 403, "patch")
        self.send(self.pupil, path, {"expected_version": 0, "examples": examples}, 200, "patch")
        self.assertEqual(self.client.get(ROOT + self.path).json()["items"][0]["examples"], examples)
        self.send(self.pupil, path, {"expected_version": 1, "examples": []}, 200, "patch")
        self.assertEqual(len(self.pupil.get(ROOT + path + "/history").json()["items"]), 2)
        self.material.published = False
        self.material.save()
        self.assertEqual(self.pupil.get(ROOT + self.path).json()["items"], [])
        self.assertEqual(self.pupil.get(ROOT + path + "/history").status_code, 404)
        self.send(
            self.client, path, {"expected_version": 2, "examples": ["private draft"]}, 200, "patch"
        )
        self.send(self.client, path, {"expected_version": 3, "examples": ["new"]}, 200, "patch")
        self.material.published = True
        self.material.save()
        self.assertNotIn("private draft", self.pupil.get(ROOT + path + "/history").content.decode())
        self.assertIn("private draft", self.client.get(ROOT + path + "/history").content.decode())
        self.assertEqual(self.other.get(ROOT + self.path).status_code, 404)
        self.assertEqual(self.admin.get(ROOT + self.path).status_code, 403)

    def test_duplicate_scope_archive_and_aliases(self) -> None:
        self.material.published = False
        self.material.save()
        self.word("book", "книга", lesson_id=self.lesson.pk, lesson_version=0)
        data = {"term": "  Book ", "translation": "книга"}
        own = self.send(self.pupil, self.path, data)
        self.send(self.pupil, self.path, data, 409)
        self.send(self.pupil, self.path, data | {"term": "talk", "aliases": ["we’ll", "WE'LL"]}, 422)
        self.send(self.pupil, self.path, data | {"translation": "забронировать"})
        path = f"/vocabulary/entries/{own['id']}"
        self.send(self.pupil, path, {"archived": True, "expected_version": 0}, 200, "patch")
        self.assertEqual(self.pupil.get(ROOT + path + "/history").status_code, 404)
        self.send(self.pupil, self.path, data)
        self.send(self.pupil, path, {"archived": False, "expected_version": 1}, 200, "patch")
        self.assertEqual(len(self.pupil.get(ROOT + self.path).json()["items"]), 3)

    def test_phrase_conflict_does_not_close_or_replace_existing_translation(self) -> None:
        entry = self.word("run", "бегать", examples=["I run."])
        self.word("race", "гонка")
        data = {"student_id": self.student.pk, "phrase": "бегать"}
        self.send(self.client, "/phrase-requests", data, 403)
        asked = self.send(self.pupil, "/phrase-requests", data)
        home = ROOT + "/home"
        self.assertEqual(self.client.get(home).json()["word_questions"], {str(self.student.pk): 1})
        self.assertEqual(self.pupil.get(home).json()["word_questions"], {})
        self.assertEqual(self.other.get(home).json()["word_questions"], {})
        route = f"/phrase-requests/{asked['id']}/resolutions"
        decision = {"expected_version": 0, "action": "answer", "term": "race"}
        self.send(self.client, route, decision, 409)
        self.assertIsNone(PhraseRequest.objects.get().closed_at)
        result = self.send(self.client, route, decision | {"term": "run"}, 200)
        self.assertEqual(result["entry_id"], entry["id"])
        self.assertEqual(ReviewSchedule.objects.count(), 2)
        self.assertEqual(VocabularyEntry.objects.get(term="run").examples.count(), 1)
        self.assertFalse(self.pupil.get(ROOT + self.path).json()["questions"])
        self.assertEqual(self.client.get(home).json()["word_questions"], {})

    def test_capture_a_term_now_and_start_reviews_only_after_adding_its_translation(self) -> None:
        word = self.send(self.pupil, self.path, {"term": "bridge"})
        self.assertEqual(word["translation"], "")
        self.assertIsNone(word["review"])
        queue = ROOT + f"/students/{self.student.pk}/reviews"
        self.assertEqual(self.pupil.get(queue).json()["items"], [])
        self.send(
            self.pupil,
            REVIEWS,
            {
                "entry_id": word["id"],
                "expected_version": 0,
                "meaning_version": 0,
                "mode": "cards",
                "direction": "en",
                "answer": "yes",
            },
            422,
        )
        self.send(
            self.pupil,
            f"/vocabulary/entries/{word['id']}",
            {"expected_version": 0, "translation": "мост"},
            200,
            "patch",
        )
        (card,) = self.pupil.get(queue).json()["items"]
        self.assertEqual((card["term"], card["translation"]), ("bridge", "мост"))

    def test_new_words_are_due_today_and_become_reviews_after_any_attempt(self) -> None:
        word = self.word("bridge", "мост")
        queue = ROOT + f"/students/{self.student.pk}/reviews"
        schedule = ReviewSchedule.objects.get(entry_id=word["id"])
        for client in (self.client, self.pupil):
            (item,) = client.get(queue).json()["items"]
            self.assertTrue(item["fresh"])
            self.assertIsNotNone(item["due_on"])
        ReviewAttempt.objects.create(
            review_schedule=schedule,
            reviewed_on=timezone.localdate() - timedelta(days=2),
            mode="cards",
            direction="en",
            answer="no",
            correct=False,
            assisted=False,
        )
        for client in (self.client, self.pupil):
            self.assertFalse(client.get(queue).json()["items"][0]["fresh"])
        self.send(
            self.client,
            f"/vocabulary/entries/{word['id']}",
            {"expected_version": 0, "translation": "мостик"},
            200,
            "patch",
        )
        self.assertTrue(self.pupil.get(queue).json()["items"][0]["fresh"])

    def test_word_statistics_show_only_scheduled_results_for_the_current_meaning(self) -> None:
        word = self.word("coffee", "кофе")
        schedule = ReviewSchedule.objects.get(entry_id=word["id"])
        today = timezone.localdate().replace(day=15)
        schedule.due_on = today + timedelta(days=2)
        schedule.save()
        for index in range(8):
            ReviewAttempt.objects.create(
                review_schedule=schedule,
                reviewed_on=today - timedelta(days=7 - index),
                mode="cards" if index == 6 else "choice" if index < 2 else "write",
                direction="en",
                answer="private attempt",
                correct=index not in (2, 4),
                assisted=index == 5,
                alternative=index == 7,
            )
        for client in (self.client, self.pupil):
            response = client.get(ROOT + self.path)
            self.assertNotIn("private attempt", response.content.decode())
            progress = client.get(
                ROOT + f"/students/{self.student.pk}/progress", {"month": today.strftime("%Y-%m")}
            ).json()
            self.assertEqual(
                [
                    progress["vocabulary_" + key]
                    for key in ("attempts", "correct", "choices", "recognized", "written", "produced")
                ],
                [6, 3, 2, 2, 4, 1],
            )
            self.assertEqual(
                response.json()["items"][0]["review"],
                {
                    "due_on": schedule.due_on.isoformat(),
                    "choices": 2,
                    "recognized": 2,
                    "written": 4,
                    "produced": 1,
                    "assisted": 1,
                    "recent": ["correct", "wrong", "correct", "wrong", "assisted"],
                },
            )
        for client in (self.other, self.admin):
            self.assertIn(client.get(ROOT + self.path).status_code, [403, 404])
        self.send(
            self.client,
            f"/vocabulary/entries/{word['id']}",
            {"expected_version": 0, "translation": "напиток"},
            200,
            "patch",
        )
        self.assertEqual(self.pupil.get(ROOT + self.path).json()["items"][0]["review"]["recent"], [])

    def test_first_daily_review_retry_and_meaning_version(self) -> None:
        word = self.word("coffee", "кофе", aliases=["java"])
        command = {
            "entry_id": word["id"],
            "expected_version": 0,
            "meaning_version": 0,
            "mode": "write",
            "direction": "en",
            "answer": "  Java ",
        }
        self.send(self.client, REVIEWS, command, 403)
        self.send(self.other, REVIEWS, command, 404)
        token = str(uuid4())
        answer = self.send(self.pupil, REVIEWS, command, key=token)
        self.assertEqual(answer, self.send(self.pupil, REVIEWS, command, key=token))
        self.assertEqual((answer["stage"], answer["correct"], answer["alternative"]), (1, True, False))
        self.send(self.pupil, REVIEWS, command, 409)
        self.assertEqual(ReviewAttempt.objects.count(), 1)
        queue = f"/students/{self.student.pk}/reviews"
        self.assertEqual(self.pupil.get(ROOT + queue).json()["items"], [])
        actor = Actor(UserId(self.teacher.pk), "teacher")
        self.assertEqual(visible_reviews(actor, self.student.pk).count(), 1)
        path = f"/vocabulary/entries/{word['id']}"
        self.send(self.client, path, {"expected_version": 0, "definition": "A drink."}, 200, "patch")
        self.assertEqual(ReviewSchedule.objects.count(), 1)
        updated = self.send(
            self.client, path, {"expected_version": 1, "translation": "напиток"}, 200, "patch"
        )
        self.assertEqual(updated["meaning_version"], 1)
        self.assertEqual(ReviewSchedule.objects.count(), 2)
        self.assertEqual(visible_reviews(actor, self.student.pk).count(), 0)
        self.assertEqual(self.pupil.get(ROOT + queue).json()["items"][0]["stage"], 0)

    def test_alternative_from_secondary_context_and_cards_are_not_scored(self) -> None:
        run = self.word("run", "бегать", examples=["I run daily."])
        jog = self.word("jog", "бежать", examples=["We jog.", "I jog daily."])
        data = {
            "entry_id": run["id"],
            "expected_version": 0,
            "meaning_version": 0,
            "mode": "context",
            "example_index": 0,
            "direction": "en",
            "answer": "jog",
        }
        result = self.send(self.pupil, REVIEWS, data)
        self.assertEqual((result["correct"], result["alternative"], result["stage"]), (True, True, 0))
        data.pop("example_index")
        self.send(self.pupil, REVIEWS, data | {"entry_id": jog["id"], "mode": "cards", "answer": "yes"})
        self.assertFalse(
            visible_reviews(Actor(UserId(self.teacher.pk), "teacher"), self.student.pk).exists()
        )
        self.assertEqual(next_interval(4, "choice", True, False, False), (4, 1))
        self.assertEqual(next_interval(4, "write", True, True, False), (0, 1))
        self.assertEqual(next_interval(4, "definition", True, False, False), (5, 30))

    def test_batch_checks_competitor_assigns_and_replays_once(self) -> None:
        word = self.word("coffee", "кофе")
        data = self.batch(word)
        self.send(self.pupil, PREVIEW, data, 403)
        preview = self.send(self.client, PREVIEW, data, 200)["preview"]
        self.assertEqual(preview[0]["accepted"], ["coffee"])
        self.word("java", "КОФЕ")
        self.send(self.client, PUBLISH, data | {"confirmed": preview}, 409)
        self.assertFalse(Block.objects.exists())
        self.assertFalse(ExerciseBatch.objects.exists())
        preview = self.send(self.client, PREVIEW, data, 200)["preview"]
        self.assertEqual(preview[0]["accepted"], ["coffee", "java"])
        token = str(uuid4())
        data["confirmed"] = preview
        result = self.send(self.client, PUBLISH, data, key=token)
        self.assertEqual(result, self.send(self.client, PUBLISH, data, key=token))
        self.assertEqual(ExerciseBatchItem.objects.count(), 1)
        self.assertEqual(Assignment.objects.get().mode, "homework")
        self.assertEqual(Assignment.objects.get().block_revision.answer_key, ["coffee", "java"])

    def test_batch_repeat_after_swap_and_deletions_tracks_current_material(self) -> None:
        self.material.published = False
        self.material.save()
        extra = Lesson.objects.create(
            student=self.student, material=self.material, start=self.lesson.start + timedelta(days=2)
        )
        swap = Lesson.objects.create(
            student=self.student,
            material=create_material(self.student.pk, "Other"),
            start=self.lesson.start + timedelta(days=1),
        )
        data = self.batch(self.word("coffee", "кофе")) | {"target": "warmup"}
        data["confirmed"] = self.send(self.client, PREVIEW, data, 200)["preview"]
        token = str(uuid4())
        initial = self.send(self.client, PUBLISH, data, key=token)
        self.assertEqual(initial["lesson_id"], self.lesson.pk)
        self.assertFalse(Block.objects.get().visible)
        self.assertFalse(Assignment.objects.exists())
        self.send(
            self.client,
            "/lesson-swaps",
            {"first_id": self.lesson.pk, "first_version": 0, "second_id": swap.pk, "second_version": 0},
            200,
        )
        self.assertEqual(self.send(self.client, PUBLISH, data, key=token)["lesson_id"], swap.pk)
        for row, version, expected in [(self.lesson, 1, swap.pk), (swap, 1, extra.pk), (extra, 0, None)]:
            path = f"/lessons/{row.pk}?expected_version={version}"
            self.assertEqual(self.client.delete(ROOT + path).status_code, 204)
            self.assertEqual(self.send(self.client, PUBLISH, data, key=token)["lesson_id"], expected)
        self.assertEqual(ExerciseBatch.objects.count(), 1)
        self.assertEqual(Block.objects.count(), 1)

    def test_context_matching_reassigns_duplicate_chain(self) -> None:
        entries = [
            Word(1, "quick", "1", (), ("It is quick.", "A quick reply helps."), ""),
            Word(2, "rapid", "2", (), ("A rapid reply helps.", "It was rapid."), ""),
            Word(3, "fast", "3", (), ("IT IS fast.",), ""),
            Word(4, "swift", "4", (), ("It is swift.",), ""),
        ]
        result = build_questions(entries, entries, "context")
        self.assertEqual([q.prompt for q in result], ["A ___ reply helps.", "It was ___.", "IT IS ___."])
        self.assertEqual(result[2].entry_ids, (3, 4))
        self.assertEqual(result[2].accepted, ("fast", "quick", "swift"))

    def test_batch_reads_clues_once_and_rejects_empty_or_ambiguous_prompts(self) -> None:
        from ..domain import clues

        entries = [Word(i, f"word{i}", str(i), (), (f"Sample {i} word{i}.",), "") for i in range(25)]
        with patch("modules.vocabulary.domain.clues", wraps=clues) as compute:
            self.assertEqual(len(build_questions(entries[:20], entries, "context")), 20)
            self.assertEqual(compute.call_count, len(entries))
        for translation in ("", "value ___ here"):
            item = Word(101, "abc", translation, (), (), "")
            with self.assertRaises(ValueError):
                build_questions([item], [item], "translation")

    def test_local_lookup_never_calls_external_and_external_only_receives_term(self) -> None:
        with patch.object(lexicon, "external", return_value=[]) as provider:
            local = self.send(self.pupil, "/lexicon/lookups", {"term": "apple"}, 200)
            self.assertEqual(local["items"][0]["translation"], "яблоко")
            self.assertIn("apple juice", local["items"][0]["collocations"])
            provider.assert_not_called()
            self.send(self.admin, "/lexicon/lookups", {"term": "apple", "external": True}, 403)
            self.send(self.pupil, "/lexicon/lookups", {"term": "apple", "external": True}, 200)
            provider.assert_called_once_with("apple")
