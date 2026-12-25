from uuid import uuid4

from django.contrib.auth.models import User
from django.test import Client, TestCase

from studio.models import Block, Student, Studio, SupportAdmin, VocabularyBatch, VocabularyEntry
from studio.schedule import swap

from .test_vocabulary import lesson


class VocabularyExercises(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher, pupil, support = [
            User.objects.create_user(username=s) for s in ("teacher", "pupil", "admin")
        ]
        Studio.objects.create(owner=cls.teacher, name="Studio", teacher="Teacher", timezone="UTC")
        SupportAdmin.objects.create(user=support)
        cls.support = support
        cls.student = Student.objects.create(user=pupil, name="Sam", timezone="UTC")
        cls.other = Student.objects.create(name="Alex", timezone="UTC")
        cls.meeting = lesson(cls.student)
        cls.other_meeting = lesson(cls.other)
        cls.draft = lesson(cls.student, published=False)
        cls.words = [
            VocabularyEntry.objects.create(
                student=cls.student,
                author=cls.teacher,
                term="catch up",
                term_key="catch up",
                translation="наверстать",
                examples=["I need to catch up with my class."],
                aliases=["make up for lost time"],
                definition="To reach the same level as others.",
            ),
            VocabularyEntry.objects.create(
                student=cls.student, author=pupil, term="coffee", term_key="coffee", translation="кофе"
            ),
        ]
        cls.hidden = VocabularyEntry.objects.create(
            student=cls.student,
            author=cls.teacher,
            lesson=cls.draft,
            term="secret",
            term_key="secret",
            translation="кофе",
        )
        cls.foreign = VocabularyEntry.objects.create(
            student=cls.other, author=cls.teacher, term="other", term_key="other", translation="кофе"
        )
        cls.url = f"/api/vocabulary/{cls.student.pk}/exercises/"
        cls.room = f"/api/room/{cls.meeting.pk}/"

    def setUp(self):
        self.client.force_login(self.teacher)
        self.pupil = Client()
        self.pupil.force_login(self.student.user)
        self.data = self.payload(self.meeting, self.words)

    def payload(self, lsn, words):
        return {
            "request_id": str(uuid4()),
            "confirmed": None,
            "lesson_id": lsn.pk,
            "lesson_revision": lsn.revision,
            "material_id": lsn.material_id,
            "target": "homework",
            "source": "translation",
            "words": [{"id": word.pk, "revision": word.revision} for word in words],
            "due": "2028-04-03",
        }

    def publish(self, changes=None, status=200, client=None):
        response = (client or self.client).post(
            self.url, self.data | (changes or {}), content_type="application/json"
        )
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def test_retry_after_a_swap_returns_the_lesson_that_still_has_the_warmup(self):
        other = lesson(self.student, published=False, days=2)
        self.data = self.payload(self.draft, self.words) | {"target": "warmup", "due": ""}
        self.data["confirmed"] = self.publish()["preview"]
        self.assertEqual(self.publish()["lesson_id"], self.draft.pk)
        swap({"first": self.draft.pk, "second": other.pk, "first_revision": 0, "second_revision": 0})
        self.assertEqual(self.publish()["lesson_id"], other.pk)
        self.assertEqual(Block.objects.count(), 2)

    def test_published_set_is_a_snapshot_in_the_pupils_normal_homework(self):
        self.data["confirmed"] = self.publish()["preview"]
        self.assertFalse(Block.objects.exists())
        result = self.publish()
        self.assertEqual(result, {"created": 2, "lesson_id": self.meeting.pk})
        self.assertEqual(self.publish(), result)
        self.publish({"due": "2028-04-04"}, 409)
        self.assertEqual(Block.objects.count(), 2)
        self.assertEqual(VocabularyBatch.objects.count(), 1)
        self.assertEqual(Block.objects.last().accepted, ["coffee"])
        self.assertIn("make up for lost time", Block.objects.first().accepted)
        item = self.pupil.get(self.room).json()["blocks"][0]
        self.assertTrue(item["homework"])
        self.assertNotIn("accepted", item)
        self.assertEqual(item["due"], "2028-04-03")
        self.assertEqual(len(self.pupil.get("/api/state/").json()["tasks"]), 2)
        VocabularyEntry.objects.filter(pk=self.words[0].pk).update(term="other")
        for action, value in (
            ("save", {"value": "  mAKE  up for lost time "}),
            ("submit", {"request_id": "attempt-1"}),
        ):
            result = self.pupil.post(
                self.room + action + "/",
                {"id": item["id"], "version": item["version"], **value},
                content_type="application/json",
            )
            self.assertEqual(result.status_code, 200, result.content)
            item = result.json()["blocks"][0]
        self.assertEqual(item["status"], "correct")
        self.words[0].refresh_from_db()
        self.assertEqual(self.words[0].review_count, 0)

    def test_preview_includes_other_valid_answers_and_must_match_publication(self):
        preview = self.publish()["preview"]
        synonym = VocabularyEntry.objects.create(
            student=self.student, author=self.teacher, term="java", term_key="java", translation="КОФЕ"
        )
        self.publish({"confirmed": preview}, 409)
        self.assertFalse(Block.objects.exists())
        self.data = self.payload(self.meeting, [synonym, *self.words])
        preview = self.publish()["preview"]
        self.assertEqual(len(preview), 2)
        self.assertEqual(preview[0]["accepted"], ["java", "coffee"])
        self.assertEqual(self.publish({"confirmed": preview})["created"], 2)
        self.assertEqual(Block.objects.first().prompt, preview[0]["prompt"])

    def test_context_and_definition_are_separate_and_warmup_is_private(self):
        self.data = self.payload(self.meeting, self.words[:1])
        warm = {"target": "warmup", "due": "", "source": "context"}
        self.publish(warm | {"confirmed": self.publish(warm)["preview"]})
        self.assertEqual(self.pupil.get(self.room).json()["blocks"], [])
        warmup = Block.objects.get()
        self.assertTrue(warmup.review)
        self.assertFalse(warmup.homework)
        self.assertEqual(warmup.prompt, "I need to ___ with my class.")
        define = {"request_id": str(uuid4()), "source": "definition"}
        self.publish(define | {"confirmed": self.publish(define)["preview"]})
        self.assertIn(self.words[0].definition, Block.objects.last().prompt)
        self.assertNotIn(self.words[0].term, Block.objects.last().prompt)
        self.assertEqual(list(Block.objects.values_list("position", flat=True)), [0, 1])

    def context_word(self, term, *examples):
        return VocabularyEntry.objects.create(
            student=self.student,
            author=self.teacher,
            term=term,
            term_key=term,
            examples=list(examples),
        )

    def test_distinct_contexts_in_either_selection_order(self):
        quick = self.context_word("quick", "It is quick.", "A quick reply helps.")
        fast = self.context_word("fast", "It is fast.")
        reply = {"prompt": "A ___ reply helps.", "accepted": ["quick"]}
        shared = {"prompt": "It is ___.", "accepted": ["fast", "quick"]}
        for words, expected in (([quick, fast], [reply, shared]), ([fast, quick], [shared, reply])):
            with self.subTest(first=words[0].term):
                self.data = self.payload(self.meeting, words) | {"source": "context"}
                self.assertEqual(self.publish()["preview"], expected)
        self.assertFalse(Block.objects.exists())
        self.assertEqual(self.publish({"confirmed": [shared, reply]})["created"], 2)
        self.assertEqual(list(Block.objects.values("prompt", "accepted")), [shared, reply])

    def test_reassigns_a_chain_of_contexts_and_merges_only_unavoidable_duplicates(self):
        quick = self.context_word("quick", "It is quick.", "A quick reply helps.")
        rapid = self.context_word("rapid", "A rapid reply helps.", "It was rapid.")
        fast = self.context_word("fast", "IT IS fast.")
        swift = self.context_word("swift", "It is swift.")
        self.data = self.payload(self.meeting, [quick, rapid, fast, swift]) | {"source": "context"}
        preview = self.publish()["preview"]
        self.assertEqual(
            preview,
            [
                {"prompt": "A ___ reply helps.", "accepted": ["quick", "rapid"]},
                {"prompt": "It was ___.", "accepted": ["rapid"]},
                {"prompt": "IT IS ___.", "accepted": ["fast", "quick", "swift"]},
            ],
        )
        self.context_word("prompt", "A prompt reply helps.")
        self.publish({"confirmed": preview}, 409)
        self.assertFalse(Block.objects.exists())
        self.assertEqual(self.publish()["preview"][0]["accepted"], ["quick", "rapid", "prompt"])

    def test_context_includes_secondary_example_and_rechecks_after_archive(self):
        run = self.context_word("run", "I run daily.")
        jog = self.context_word("jog", "We jog every morning.", "I jog daily.")
        self.data = self.payload(self.meeting, [run]) | {"source": "context"}
        preview = self.publish()["preview"]
        self.assertEqual(preview, [{"prompt": "I ___ daily.", "accepted": ["run", "jog"]}])
        jog.archived = True
        jog.save()
        self.publish({"confirmed": preview}, 409)
        self.assertEqual(self.publish()["preview"][0]["accepted"], ["run"])
        self.publish(self.payload(self.meeting, [jog]), 409)
        jog.archived = False
        jog.save()
        self.publish({"confirmed": preview})
        self.assertEqual(Block.objects.get().accepted, ["run", "jog"])

    def test_role_visibility_revisions_and_atomic_validation(self):
        self.publish(status=401, client=Client())
        self.publish(status=403, client=self.pupil)
        admin = Client()
        admin.force_login(self.support)
        self.publish(status=403, client=admin)
        for word in (self.foreign, self.hidden):
            self.publish(self.payload(self.meeting, [*self.words, word]), 409)
        self.publish(self.payload(self.draft, self.words), 409)
        self.publish(self.payload(self.other_meeting, self.words), 404)
        self.publish({"lesson_revision": 9}, 409)
        self.publish({"material_id": self.draft.material_id}, 409)
        self.publish({"source": "context"}, 400)
        self.publish({"words": []}, 400)
        self.publish({"words": self.data["words"] * 2}, 400)
        self.publish({"words": self.data["words"] * 11}, 400)
        self.publish({"due": "2028-02-31"}, 400)
        self.publish({"target": "warmup"}, 400)
        self.publish({"accepted": ["bad"]}, 400)
        self.words[1].revision += 1
        self.words[1].save()
        self.publish(status=409)
        self.student.archived = True
        self.student.save()
        self.publish(status=403)
        self.assertFalse(Block.objects.exists())
        self.assertFalse(VocabularyBatch.objects.exists())
