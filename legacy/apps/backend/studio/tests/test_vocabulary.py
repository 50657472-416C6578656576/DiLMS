from datetime import timedelta
from unittest.mock import call, patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.db import connection
from django.test import Client, TestCase
from django.utils import timezone

from studio.mcp_access import issue_connection
from studio.models import Lesson, Material, PhraseRequestReceipt, Student, Studio, SupportAdmin


def identity(entry):
    return {"id": entry["id"], "revision": entry["revision"]}


def link(meeting):
    return {"lesson_id": meeting.pk, "lesson_revision": meeting.revision}


def reply(question, term):
    data = {"id": question["id"], "term": term}
    if question["lesson_id"] is not None:
        for field in ("lesson_id", "lesson_revision", "visible_to_student"):
            data[field] = question[field]
    return data


def lesson(student, published=True, days=1):
    return Lesson.objects.create(
        student=student,
        start=timezone.now() + timedelta(days=days),
        duration=60,
        material=Material.objects.create(title="Travel", published=published),
    )


class Vocabulary(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher, pupil, other, cls.support = [
            User.objects.create_user(username=name) for name in ("teacher", "sam", "lee", "support")
        ]
        Studio.objects.create(owner=cls.teacher, name="Studio", teacher="Tutor", timezone="UTC")
        SupportAdmin.objects.create(user=cls.support)
        cls.student = Student.objects.create(user=pupil, name="Sam", timezone="UTC")
        cls.other = Student.objects.create(user=other, name="Lee", timezone="UTC")
        cls.url = f"/api/vocabulary/{cls.student.pk}/"

    def setUp(self):
        self.client.force_login(self.teacher)
        self.pupil = Client()
        self.pupil.force_login(self.student.user)

    def post(self, client, action, data, status=200, *, student=None):
        url = f"/api/vocabulary/{student.pk}/" if student else self.url
        response = client.post(url + action + "/", data, content_type="application/json")
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def test_phrase_request_becomes_a_lesson_entry_and_only_the_teacher_sees_counts(self):
        meeting = lesson(self.student)
        first = self.post(self.pupil, "ask", {"phrase": "Извините", "lesson_id": None})["request"]
        with patch("studio.live.publish") as publish, self.captureOnCommitCallbacks(execute=True):
            question = self.post(self.pupil, "ask", {"phrase": "  Я   опоздаю ", **link(meeting)})[
                "request"
            ]
            self.assertEqual(
                question,
                {
                    "id": question["id"],
                    "phrase": "Я опоздаю",
                    **link(meeting),
                    "visible_to_student": True,
                },
            )
            for client in (self.pupil, self.client):
                self.assertEqual(client.get(self.url).json()["requests"], [question, first])
            state = self.client.get("/api/state/").json()
            counts = {row["id"]: row["phrase_requests"] for row in state["students"]}
            self.assertEqual(counts, {self.student.pk: 2, self.other.pk: 0})
            self.assertNotIn(question["phrase"], str(state))
            self.assertNotIn("phrase_requests", self.pupil.get("/api/state/").json()["students"][0])
            room_url = f"/api/room/{meeting.pk}/"
            self.assertEqual(self.client.get(room_url).json()["phrase_requests"], 2)
            self.assertNotIn("phrase_requests", self.pupil.get(room_url).json())
            self.assertNotIn("phrase_requests", self.client.get(f"/api/preview/{meeting.pk}/").json())
            answer = reply(question, "  I'll be late.  ")
            word = self.post(self.client, "resolve", answer)["entry"]
            self.assertEqual(word["term"], "I'll be late.")
            self.assertEqual(word["translation"], question["phrase"])
            self.assertEqual(word["author"], "teacher")
            self.assertEqual(word["lesson_id"], meeting.pk)
            self.assertEqual(word["examples"], [])
            self.post(self.client, "resolve", answer, 404)
            self.post(self.pupil, "withdraw", {"id": question["id"]}, 404)
            self.assertEqual(self.post(self.pupil, "withdraw", {"id": first["id"]}), {"ok": True})
            self.post(self.client, "resolve", {"id": first["id"], "term": "Sorry"}, 404)
        self.assertEqual(publish.call_args_list, [call(f"room.{meeting.pk}", "changed")] * 2)
        for client in (self.pupil, self.client):
            self.assertEqual(
                client.get(self.url).json(), {"stats": [], "entries": [word], "requests": []}
            )
        self.assertTrue(
            all(not row["phrase_requests"] for row in self.client.get("/api/state/").json()["students"])
        )

    def test_answer_arriving_during_dictionary_read_appears_exactly_once(self):
        phrase = "Извините"
        words = []

        def read_with_reply(table, at_select, term):
            question = self.post(self.pupil, "ask", {"phrase": phrase})["request"]
            selects = 0

            def answer_during_read(execute, sql, params, many, context):
                nonlocal selects
                if sql.startswith("SELECT") and f'FROM "{table}"' in sql:
                    selects += 1
                    # Interleave once before fetching words, then on the next
                    # request just before checking for closed questions.
                    if selects == at_select:
                        word = self.post(self.client, "resolve", reply(question, term))["entry"]
                        words.insert(0, word)
                return execute(sql, params, many, context)

            with connection.execute_wrapper(answer_during_read):
                data = self.pupil.get(self.url).json()
            self.assertEqual(words[0]["term"], term)
            self.assertEqual(data, {"stats": [], "entries": words, "requests": []})

        read_with_reply("studio_vocabularyentry", 1, "Sorry")
        read_with_reply("studio_phraserequest", 2, "Excuse me")

    def test_retries_do_not_reopen_answered_or_withdrawn_questions(self):
        data = {"phrase": "Сколько стоит билет?", "request_id": str(uuid4())}
        question = self.post(self.pupil, "ask", data)["request"]
        self.assertNotIn("request_id", question)
        self.assertEqual(self.post(self.pupil, "ask", data), {"ok": True})
        again = data | {"request_id": str(uuid4())}
        self.post(self.pupil, "ask", again, 409)
        answer = self.post(self.client, "resolve", reply(question, "How much is a ticket?"))["entry"]
        self.assertEqual(self.post(self.pupil, "ask", data), {"ok": True})
        # A rejected duplicate must not consume the new submission ID.
        second = self.post(self.pupil, "ask", again)["request"]
        self.assertNotEqual(second["id"], question["id"])
        self.post(self.pupil, "withdraw", {"id": second["id"]})
        self.assertEqual(self.post(self.pupil, "ask", again), {"ok": True})
        self.assertEqual(
            self.client.get(self.url).json(), {"stats": [], "entries": [answer], "requests": []}
        )

    def test_ask_receipts_are_scoped_to_the_pupil_and_cleaned_up(self):
        data = {"phrase": "Поезд", "request_id": str(uuid4())}
        for invalid in ("not-a-uuid", None, 1):
            self.post(self.pupil, "ask", data | {"request_id": invalid}, 400)
        meeting = lesson(self.student)
        linked = data | link(meeting)
        self.post(self.pupil, "ask", linked)
        meeting.material.published = False
        meeting.material.save()
        self.assertEqual(self.post(self.pupil, "ask", linked), {"ok": True})
        self.assertEqual(self.pupil.get(self.url).json()["requests"], [])
        self.post(self.client, "ask", linked, 403)
        self.post(self.pupil, "ask", data, 404, student=self.other)
        other = Client()
        other.force_login(self.other.user)
        self.assertIn("request", self.post(other, "ask", data, student=self.other))
        PhraseRequestReceipt.objects.filter(student=self.other).update(
            created=timezone.now() - timedelta(days=8)
        )
        self.post(self.pupil, "ask", {"phrase": "Вокзал"})
        self.assertEqual(PhraseRequestReceipt.objects.get().student_id, self.student.pk)

    def test_phrase_conflicts_keep_the_question_and_existing_work_intact(self):
        data = {"phrase": "  Дать   знать "}
        question = self.post(self.pupil, "ask", data)["request"]
        self.post(self.pupil, "ask", {"phrase": "дать\u00a0ЗНАТЬ", **link(lesson(self.student))}, 409)
        existing = self.post(
            self.pupil,
            "add",
            {"term": "let me know", "translation": "Дай мне знать", "examples": ["Let me know!"]},
        )["entry"]
        answer = {"id": question["id"], "term": "LET   ME KNOW"}
        self.post(self.client, "resolve", answer, 409)
        self.assertEqual(
            self.pupil.get(self.url).json(), {"stats": [], "entries": [existing], "requests": [question]}
        )
        corrected = self.post(
            self.pupil,
            "edit",
            identity(existing) | {"term": "let me know", "translation": "дать знать", "topic": "Work"},
        )["entry"]
        self.assertEqual(self.post(self.client, "resolve", answer)["entry"], corrected)
        self.assertEqual(
            self.pupil.get(self.url).json(), {"stats": [], "entries": [corrected], "requests": []}
        )
        linked = self.post(self.pupil, "ask", data | link(lesson(self.student)))["request"]
        self.post(self.client, "resolve", reply(linked, answer["term"]), 409)
        self.assertEqual(self.client.get(self.url).json()["requests"], [linked])

    def test_questions_follow_swapped_topics_and_hidden_lessons_stay_private(self):
        first = lesson(self.student)
        second = lesson(self.student, published=False, days=2)
        data = {"phrase": "Сколько стоит билет?"}
        self.post(self.pupil, "ask", data | link(second), 404)
        self.post(self.pupil, "ask", data | {"lesson_id": first.pk}, 409)
        self.post(self.pupil, "ask", data | link(first) | {"lesson_revision": 9}, 409)
        question = self.post(self.pupil, "ask", data | link(first))["request"]
        first.material.published = False
        first.material.save()
        self.assertEqual(self.pupil.get(self.url).json()["requests"], [])
        self.post(self.pupil, "withdraw", {"id": question["id"]}, 404)
        other = self.post(self.pupil, "ask", data)["request"]
        response = self.client.post(
            "/api/swap/",
            {"first": first.pk, "second": second.pk, "first_revision": 0, "second_revision": 0},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        moved = question | {"lesson_id": second.pk, "lesson_revision": 1, "visible_to_student": False}
        self.assertEqual(self.client.get(self.url).json()["requests"], [other, moved])
        payload = reply(moved, "How much is a ticket?")
        self.post(self.client, "resolve", payload | {"lesson_id": first.pk}, 409)
        answer = self.post(self.client, "resolve", payload)["entry"]
        self.assertEqual(answer["lesson_id"], second.pk)
        self.assertFalse(answer["visible_to_student"])
        self.assertEqual(
            self.pupil.get(self.url).json(), {"stats": [], "entries": [], "requests": [other]}
        )
        first.material.published = True
        first.material.save()
        self.assertEqual(
            self.pupil.get(self.url).json()["entries"], [answer | {"visible_to_student": True}]
        )

    def test_answer_requires_confirmation_of_current_lesson_and_visibility(self):
        meeting = lesson(self.student)
        question = self.post(self.pupil, "ask", {"phrase": "Багаж", **link(meeting)})["request"]
        initial = reply(question, "Luggage")
        self.post(self.client, "resolve", {"id": question["id"], "term": "Luggage"}, 409)
        previous = initial
        for revision, published in enumerate((False, True)):
            response = self.client.post(
                "/api/lesson/",
                {
                    "id": meeting.pk,
                    "student": self.student.pk,
                    "date": meeting.start.date().isoformat(),
                    "time": "10:00",
                    "duration": meeting.duration,
                    "source_timezone": "UTC",
                    "title": meeting.material.title,
                    "published": published,
                    "revision": revision,
                },
                content_type="application/json",
            )
            self.assertEqual(response.status_code, 200)
            self.post(self.client, "resolve", previous, 409)
            current = question | {"lesson_revision": revision + 1, "visible_to_student": published}
            self.assertEqual(
                self.client.get(self.url).json(), {"stats": [], "entries": [], "requests": [current]}
            )
            previous = reply(current, "Luggage")
        # Back to the same visibility, but the original form is still stale.
        self.post(self.client, "resolve", initial, 409)
        self.post(self.client, "resolve", previous | {"visible_to_student": False}, 409)
        self.post(self.client, "resolve", previous | {"visible_to_student": 1}, 409)
        self.assertEqual(
            self.pupil.get(self.url).json(), {"stats": [], "entries": [], "requests": [current]}
        )
        word = self.post(self.client, "resolve", previous)["entry"]
        self.assertEqual(
            self.pupil.get(self.url).json(), {"stats": [], "entries": [word], "requests": []}
        )

    def test_requests_check_both_participants_lesson_archive_and_payload(self):
        admin = Client()
        admin.force_login(self.support)
        data = {"phrase": "Понял"}
        self.post(self.client, "ask", data, 403)
        self.post(admin, "ask", data, 403)
        self.post(Client(), "ask", data, 401)
        self.post(self.pupil, "ask", data, 404, student=self.other)
        self.post(self.pupil, "ask", data | link(lesson(self.other)), 404)
        for invalid in ({"phrase": " "}, {"phrase": "я" * 501}, {"phrase": None}, data | {"term": "Hi"}):
            self.post(self.pupil, "ask", invalid, 400)
        question = self.post(self.pupil, "ask", {"phrase": "я" * 500})["request"]
        key = {"id": question["id"]}
        answer = key | {"term": "I see"}
        self.post(self.pupil, "resolve", answer, 403)
        self.post(self.client, "withdraw", key, 403)
        self.post(admin, "resolve", answer, 403)
        self.post(self.client, "resolve", answer, 404, student=self.other)
        for invalid in (key | {"term": " "}, key | {"term": "x" * 161}, answer | {"lesson_id": None}):
            self.post(self.client, "resolve", invalid, 400)
        self.student.archived = True
        self.student.save()
        self.post(self.pupil, "ask", data, 404)
        self.post(self.pupil, "withdraw", key, 404)
        self.post(self.client, "resolve", answer, 403)
        self.assertEqual(self.client.get(self.url).json()["requests"], [question])

    def test_quick_add_and_multiple_pupil_examples_on_a_teacher_entry(self):
        self.assertEqual(self.pupil.get(self.url).json(), {"stats": [], "entries": [], "requests": []})
        first = self.post(self.client, "add", {"term": "  Check   in ", "examples": []})["entry"]
        self.assertEqual(
            first,
            {
                "id": first["id"],
                "revision": 0,
                "author": "teacher",
                "term": "Check in",
                "aliases": [],
                "translation": "",
                "topic": "",
                "lesson_id": None,
                "visible_to_student": True,
                "examples": [],
                "examples_by_teacher": False,
                "has_example_history": False,
                "definition": "",
            },
        )
        second = self.post(
            self.pupil,
            "add",
            {"term": "gate", "examples": [" Gate 15. "], "definition": "  A place to board a plane.  "},
        )["entry"]
        self.assertEqual(second["author"], "student")
        self.assertEqual(second["examples"], ["Gate 15."])
        self.assertEqual(second["definition"], "A place to board a plane.")
        examples = ["When do I check in?", "We checked in late."]
        update = identity(first) | {"examples": examples}
        changed = self.post(self.pupil, "examples", update)["entry"]
        self.assertEqual(changed, first | {"examples": examples, "revision": 1})
        for browser in (self.client, self.pupil):
            self.assertEqual(
                browser.get(self.url).json(), {"stats": [], "entries": [second, changed], "requests": []}
            )

    def test_pupil_can_update_teacher_definition_and_older_clients_preserve_it(self):
        fields = {"term": "flight", "translation": "рейс", "topic": "Travel"}
        word = self.post(self.client, "add", fields | {"definition": "  A trip by air.  "})["entry"]
        self.assertEqual(word["definition"], "A trip by air.")
        update = identity(word) | {"definition": "  A journey by plane.  "}
        defined = self.post(self.pupil, "definition", update)["entry"]
        self.assertEqual(defined, word | {"definition": "A journey by plane.", "revision": 1})
        self.assertEqual(self.client.get(self.url).json()["entries"], [defined])
        self.post(self.pupil, "examples", update | {"examples": [], "definition": ""}, 409)
        self.post(self.client, "edit", identity(defined) | fields | {"definition": ""}, 400)
        edited = self.post(self.client, "edit", identity(defined) | fields | {"topic": "Trips"})["entry"]
        self.assertEqual(edited["definition"], defined["definition"])
        legacy = self.post(self.pupil, "examples", identity(edited) | {"examples": ["My flight."]})[
            "entry"
        ]
        self.assertEqual(legacy["definition"], defined["definition"])
        self.assertEqual(self.client.get(self.url).json()["entries"], [legacy])

    def test_teacher_can_edit_and_clear_pupil_definition_independently_of_examples(self):
        data = {"term": "go", "definition": "To move.", "examples": ["We go by train."]}
        word = self.post(self.pupil, "add", data)["entry"]
        update = identity(word) | {"definition": "To travel to a place."}
        self.post(self.client, "definition", update | {"examples": []}, 400)
        changed = self.post(self.client, "definition", update)["entry"]
        self.assertEqual(changed, word | {"definition": update["definition"], "revision": 1})
        self.post(self.pupil, "definition", update, 409)
        self.post(self.client, "definition", update, 409)
        cleared = self.post(self.client, "definition", identity(changed) | {"definition": "  "})["entry"]
        self.assertEqual(cleared, word | {"definition": "", "revision": 2})
        self.assertEqual(self.pupil.get(self.url).json()["entries"], [cleared])

    def test_owner_edits_preserve_examples_and_protect_against_lost_updates(self):
        meeting = lesson(self.student)
        entry = self.post(self.pupil, "add", {"term": "fly", **link(meeting), "examples": ["I fly."]})[
            "entry"
        ]
        fields = {"term": "fly", "translation": "летать", "topic": "Travel"}
        edit = identity(entry) | fields
        for extra in ({"lesson_id": None}, {"examples": []}, {"author": "teacher"}):
            self.post(self.client, "edit", edit | extra, 400)
        saved = self.post(self.client, "edit", edit)["entry"]
        self.assertEqual(saved, entry | fields | {"revision": 1})
        self.post(self.pupil, "edit", edit, 409)
        self.post(self.pupil, "examples", identity(entry) | {"examples": []}, 409)
        self.post(self.pupil, "remove", identity(entry), 409)
        self.assertEqual(self.pupil.get(self.url).json()["entries"], [saved])
        changed = self.post(self.pupil, "edit", identity(saved) | fields | {"term": "fly to"})["entry"]
        self.assertEqual(changed["revision"], 2)
        teacher_entry = self.post(self.client, "add", {"term": "land"})["entry"]
        self.post(self.pupil, "edit", identity(teacher_entry) | fields, 403)

    def test_examples_keep_previous_versions_and_the_editor_when_corrected_or_cleared(self):
        examples = ["He go to school."]
        word = self.post(self.pupil, "add", {"term": "go", "examples": examples})["entry"]
        history = self.url + f"examples-history/{word['id']}/0/"
        self.assertEqual(self.pupil.get(history).json(), {"versions": [], "more": False})
        revised = {"examples": ["He goes to school.", "Let's go."]}
        edit = identity(word) | revised
        corrected = self.post(self.client, "examples", edit)["entry"]
        self.assertTrue(corrected["examples_by_teacher"])
        self.assertTrue(corrected["has_example_history"])
        self.assertEqual(corrected["author"], "student")
        self.assertNotIn(examples[0], self.pupil.get(self.url).content.decode())
        self.post(self.pupil, "examples", edit, 409)
        # A redundant save doesn't create another snapshot or claim authorship.
        same = self.post(self.pupil, "examples", identity(corrected) | revised)["entry"]
        self.assertTrue(same["examples_by_teacher"])
        self.post(self.client, "examples", identity(same) | {"examples": [], "definition": None}, 400)
        cleared = self.post(self.client, "examples", identity(same) | {"examples": []})["entry"]
        self.assertTrue(cleared["has_example_history"])
        self.assertFalse(cleared["examples_by_teacher"])
        for browser in (self.client, self.pupil):
            self.assertEqual(browser.get(self.url).json()["entries"], [cleared])
            versions = browser.get(history).json()["versions"]
            self.assertEqual([v["examples"] for v in versions], [revised["examples"], examples])
            self.assertEqual([v["by_teacher"] for v in versions], [True, False])
            self.assertTrue(all(v["replaced_at"] for v in versions))

    def test_example_history_is_scoped_paginated_and_never_exposes_unpublished_teacher_edits(self):
        meeting = lesson(self.student, published=False)
        data = {"term": "go", "examples": ["Private draft."], **link(meeting)}
        word = self.post(self.client, "add", data)["entry"]
        self.assertTrue(word["examples_by_teacher"])
        prefix = self.url + f"examples-history/{word['id']}/"
        history = prefix + "0/"
        self.assertEqual(Client().get(history).status_code, 401)
        for user, status in ((self.support, 403), (self.other.user, 404), (self.student.user, 404)):
            browser = Client()
            browser.force_login(user)
            self.assertEqual(browser.get(history).status_code, status)
        foreign = history.replace(f"/{self.student.pk}/examples", f"/{self.other.pk}/examples")
        self.assertEqual(self.client.get(foreign).status_code, 404)
        word = self.post(self.client, "examples", identity(word) | {"examples": ["Go 0"]})["entry"]
        self.assertTrue(word["has_example_history"])
        meeting.material.published = True
        meeting.material.save()
        self.assertFalse(self.pupil.get(self.url).json()["entries"][0]["has_example_history"])
        self.assertEqual(self.pupil.get(history).json(), {"versions": [], "more": False})
        for index in range(1, 7):
            update = identity(word) | {"examples": [f"Go {index}"]}
            word = self.post(self.pupil, "examples", update)["entry"]
        first = self.pupil.get(history).json()
        self.assertTrue(first["more"])
        self.assertEqual(
            [v["examples"] for v in first["versions"]], [[f"Go {i}"] for i in range(5, 0, -1)]
        )
        previous = prefix + f"{first['versions'][-1]['id']}/"
        last = self.pupil.get(previous).json()
        self.assertFalse(last["more"])
        self.assertEqual([v["examples"] for v in last["versions"]], [["Go 0"]])
        self.assertContains(self.client.get(previous), "Private draft.")
        meeting.material.published = False
        meeting.material.save()
        self.assertEqual(self.pupil.get(previous).status_code, 404)
        self.student.archived = True
        self.student.save()
        self.assertEqual(self.pupil.get(history).status_code, 404)
        self.assertEqual(self.client.get(history).status_code, 200)
        self.post(self.client, "examples", identity(word) | {"examples": []}, 403)

    def test_word_senses_have_distinct_translations_but_phrase_requests_still_protect_existing_work(
        self,
    ):
        data = {"term": "bank", "translation": "банк", "topic": "Finance"}
        bank = self.post(self.client, "add", data)["entry"]
        shore = self.post(self.pupil, "add", data | {"translation": "берег реки"})["entry"]
        same = data | {"term": "  BANK ", "translation": " БЕРЕГ   Реки "}
        self.post(self.client, "add", same, 409)
        self.post(self.client, "edit", identity(bank) | same, 409)
        self.post(self.pupil, "edit", identity(shore) | data, 409)
        question = self.post(self.pupil, "ask", {"phrase": "берег реки"})["request"]
        self.assertEqual(self.post(self.client, "resolve", reply(question, "bank"))["entry"], shore)
        other = self.post(self.pupil, "ask", {"phrase": "насыпь"})["request"]
        self.post(self.client, "resolve", reply(other, "bank"), 409)
        self.assertEqual(self.client.get(self.url).json()["entries"], [shore, bank])
        self.assertEqual(self.client.get(self.url).json()["requests"], [other])

    def test_aliases_are_optional_distinct_and_preserved_by_legacy_edits(self):
        pair = {"term": "contact", "translation": "связаться", "topic": ""}
        for invalid in (
            "call",
            None,
            [""],
            [None],
            ["a" * 161],
            ["bad\x00text"],
            [" Contact "],
            ["Get in touch", "get   IN TOUCH"],
            ["I'll call", "I’ll call"],
            ["café", "CAFE\u0301"],
            [str(i) for i in range(11)],
        ):
            with self.subTest(aliases=invalid):
                self.post(self.pupil, "add", pair | {"aliases": invalid}, 400)
        word = self.post(self.pupil, "add", pair | {"aliases": [" get  in touch  "]})["entry"]
        self.assertEqual(word["aliases"], ["get in touch"])
        changed = self.post(self.client, "edit", identity(word) | pair | {"aliases": ["call"]})["entry"]
        self.assertEqual(changed["aliases"], ["call"])
        self.post(self.pupil, "edit", identity(word) | pair | {"aliases": []}, 409)
        old = self.post(self.pupil, "edit", identity(changed) | pair | {"topic": "Calls"})["entry"]
        self.assertEqual(old["aliases"], ["call"])
        cleared = self.post(self.client, "edit", identity(old) | pair | {"aliases": []})["entry"]
        self.assertEqual(cleared["aliases"], [])
        self.assertEqual(self.pupil.get(self.url).json()["entries"], [cleared])

    def test_word_archive_hides_every_action_except_restore_and_preserves_history(self):
        data = {"term": "go", "translation": "идти", "examples": ["We go."], "definition": "To move."}
        word = self.post(self.pupil, "add", data)["entry"]
        row = self.post(self.client, "examples", identity(word) | {"examples": ["Let's go."]})["entry"]
        history = self.url + f"examples-history/{row['id']}/0/"
        saved = self.pupil.get(history).json()
        self.assertEqual(self.post(self.client, "remove", identity(row)), {"ok": True})
        archive = self.url + "archived/"
        for browser in (self.client, self.pupil):
            self.assertEqual(browser.get(self.url).json()["entries"], [])
            self.assertEqual(browser.get(history).status_code, 404)
            (summary,) = browser.get(archive).json()["entries"]
            self.assertEqual(
                summary,
                {
                    "id": row["id"],
                    "revision": row["revision"] + 1,
                    "term": "go",
                    "translation": "идти",
                    "lesson_id": None,
                },
            )
            for action in ("edit", "examples", "definition", "remove", "review"):
                self.post(browser, action, identity(summary), 404)
            self.post(browser, "restore", identity(row), 409)

        restored = self.post(self.client, "restore", identity(summary))["entry"]
        self.assertEqual(restored, row | {"revision": row["revision"] + 2})
        self.assertEqual(self.pupil.get(history).json(), saved)
        self.post(self.pupil, "restore", identity(summary), 404)
        self.post(self.pupil, "remove", identity(restored))
        # A new copy must not consume or overwrite the archived entry.
        another = self.post(self.pupil, "add", data)["entry"]
        self.assertNotEqual(another["id"], restored["id"])
        summary = self.pupil.get(archive).json()["entries"][0]
        self.post(self.pupil, "restore", identity(summary))
        self.assertEqual(len(self.pupil.get(self.url).json()["entries"]), 2)

    def test_republishing_does_not_expose_a_discarded_teacher_draft(self):
        meeting = lesson(self.student)
        word = self.post(self.pupil, "add", {"term": "talk", **link(meeting)})["entry"]
        meeting.material.published = False
        meeting.material.save()
        changed = self.post(
            self.client,
            "edit",
            identity(word) | {"term": "talk", "translation": "draft", "topic": ""},
        )["entry"]
        draft = self.post(self.client, "examples", identity(changed) | {"examples": ["Private draft."]})[
            "entry"
        ]
        self.post(self.client, "remove", identity(draft))
        meeting.material.published = True
        meeting.material.save()
        archive = self.url + "archived/"
        (row,) = self.client.get(archive).json()["entries"]
        self.assertEqual(self.pupil.get(archive).json()["entries"], [])
        self.post(self.pupil, "restore", identity(row), 404)
        published = self.post(self.client, "restore", identity(row))["entry"]
        self.assertEqual(self.pupil.get(self.url).json()["entries"], [published])
        self.post(self.pupil, "remove", identity(published))
        (row,) = self.pupil.get(archive).json()["entries"]
        self.post(self.pupil, "restore", identity(row))

    def test_archive_respects_lesson_ownership_role_and_profile_visibility(self):
        archive = self.url + "archived/"
        teacher_word = self.post(self.client, "add", {"term": "walk"})["entry"]
        self.post(self.pupil, "remove", identity(teacher_word), 403)
        self.post(self.client, "remove", identity(teacher_word))
        summary = self.client.get(archive).json()["entries"][0]
        self.assertEqual(self.pupil.get(archive).json()["entries"], [])
        self.post(self.pupil, "restore", identity(summary), 404)
        meeting = lesson(self.student)
        own = self.post(self.pupil, "add", {"term": "talk", **link(meeting)})["entry"]
        self.post(self.pupil, "remove", identity(own))
        summary = self.pupil.get(archive).json()["entries"][0]
        for user, status in ((self.other.user, 404), (self.support, 403)):
            browser = Client()
            browser.force_login(user)
            self.assertEqual(browser.get(archive).status_code, status)
            self.post(browser, "restore", identity(summary), status)
            self.post(browser, "remove", identity(own), status)
        meeting.material.published = False
        meeting.material.save()
        self.assertEqual(self.pupil.get(archive).json()["entries"], [])
        self.post(self.pupil, "restore", identity(summary), 404)
        self.assertEqual(len(self.client.get(archive).json()["entries"]), 2)
        self.student.archived = True
        self.student.save()
        self.assertEqual(self.pupil.get(archive).status_code, 404)
        self.post(self.client, "restore", identity(summary), 403)

    def test_unique_per_student_including_unicode_case_and_spaces(self):
        first = self.post(self.client, "add", {"term": "Café terrace"})["entry"]
        same = {"term": "CAFE\u0301\t\u00a0 TERRACE ", "translation": "", "topic": ""}
        self.post(self.pupil, "add", same, 409)
        self.post(self.client, "add", same, student=self.other)
        self.post(self.client, "edit", identity(first) | same)
        second = self.post(self.pupil, "add", {"term": "yard"})["entry"]
        self.post(self.pupil, "edit", identity(second) | same, 409)
        self.assertEqual(self.client.get(self.url).json()["entries"][0], second)

    def test_hidden_lesson_is_private_until_published_and_after_hiding_again(self):
        hidden = lesson(self.student, published=False)
        data = {"term": "airfare", **link(hidden)}
        self.post(self.pupil, "add", data, 404)
        self.post(self.pupil, "add", data | {"lesson_revision": 9}, 404)
        entry = self.post(self.client, "add", data)["entry"]
        self.assertEqual(self.pupil.get(self.url).json(), {"stats": [], "entries": [], "requests": []})
        self.assertEqual(self.client.get(self.url).json()["entries"], [entry])
        update = identity(entry) | {
            "examples": ["Airfare is expensive."],
            "definition": "A flight price.",
        }
        self.post(self.pupil, "examples", update, 404)
        self.post(self.pupil, "definition", identity(entry) | {"definition": "Hidden edit"}, 404)
        hidden.material.published = True
        hidden.material.save()
        self.assertEqual(
            self.pupil.get(self.url).json()["entries"], [entry | {"visible_to_student": True}]
        )
        changed = self.post(self.pupil, "examples", update)["entry"]
        hidden.material.published = False
        hidden.material.save()
        self.assertEqual(self.pupil.get(self.url).json(), {"stats": [], "entries": [], "requests": []})
        self.post(self.pupil, "examples", identity(changed) | {"examples": []}, 404)
        self.assertEqual(
            self.client.get(self.url).json()["entries"], [changed | {"visible_to_student": False}]
        )

    def test_hidden_duplicates_do_not_disclose_a_term_or_block_publication(self):
        hidden = lesson(self.student, published=False)
        data = {"term": "airfare", **link(hidden)}
        prepared = self.post(self.client, "add", data)["entry"]
        self.post(self.client, "add", data, 409)
        added = self.post(self.pupil, "add", {"term": "Airfare", "examples": ["Airfare is up."]})[
            "entry"
        ]
        self.assertEqual(self.pupil.get(self.url).json()["entries"], [added])
        response = self.client.post(
            "/api/lesson/",
            {
                "id": hidden.pk,
                "student": self.student.pk,
                "date": hidden.start.date().isoformat(),
                "time": "10:00",
                "duration": hidden.duration,
                "source_timezone": "UTC",
                "title": hidden.material.title,
                "published": True,
                "revision": 0,
            },
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        for browser in (self.client, self.pupil):
            self.post(browser, "add", {"term": "luggage", **link(hidden)}, 409)
        private_edit = {"term": "fare", "translation": "цена", "topic": "Travel"}
        self.post(self.client, "edit", identity(prepared) | private_edit, 409)
        prepared = prepared | {"visible_to_student": True, "revision": 1}
        self.assertEqual(self.pupil.get(self.url).json()["entries"], [added, prepared])
        for author, row, meaning in ((self.client, prepared, "авиабилет"), (self.pupil, added, "цена")):
            fields = {"term": row["term"], "translation": meaning, "topic": "Travel"}
            edited = self.post(author, "edit", identity(row) | fields)["entry"]
            self.assertEqual(edited, row | fields | {"revision": row["revision"] + 1})
        self.post(self.pupil, "add", {"term": "AIRFARE", "translation": "авиабилет"}, 409)

    def test_swapping_topics_moves_both_vocabularies_and_invalidates_old_forms(self):
        first = lesson(self.student, published=False)
        second = lesson(self.student, published=False, days=2)
        a, b = [
            self.post(self.client, "add", {"term": "boarding", **link(item)})["entry"]
            for item in (first, second)
        ]
        other = self.post(self.pupil, "add", {"term": "map"})["entry"]
        result = self.client.post(
            "/api/swap/",
            {"first": first.pk, "second": second.pk, "first_revision": 0, "second_revision": 0},
            content_type="application/json",
        )
        self.assertEqual(result.status_code, 200)
        self.assertEqual(
            self.client.get(self.url).json()["entries"],
            [
                other,
                b | {"lesson_id": first.pk, "revision": 1},
                a | {"lesson_id": second.pk, "revision": 1},
            ],
        )
        self.assertEqual(self.pupil.get(self.url).json()["entries"], [other])
        self.post(self.client, "remove", identity(a), 409)
        stale = {"term": "arrival", **link(first)}
        self.post(self.client, "add", stale, 409)
        first.refresh_from_db()
        added = self.post(self.client, "add", stale | link(first))["entry"]
        self.assertEqual(added["lesson_id"], first.pk)

    def test_revision_is_required_only_for_a_linked_lesson(self):
        meeting = lesson(self.student)
        self.post(self.pupil, "add", {"term": "arrival", "lesson_id": meeting.pk}, 409)
        self.post(self.pupil, "add", {"term": "arrival", "lesson_revision": 0}, 400)
        self.post(self.pupil, "add", {"term": "arrival", "lesson_id": None, "lesson_revision": None})
        self.assertEqual(len(self.pupil.get(self.url).json()["entries"]), 1)

    def test_foreign_student_lesson_and_entry_are_not_interchangeable(self):
        foreign = lesson(self.other)
        data = {"term": "ticket", **link(foreign)}
        for client in (self.pupil, self.client):
            self.post(client, "add", data, 404)
        entry = self.post(self.client, "add", data, student=self.other)["entry"]
        self.assertEqual(self.pupil.get(f"/api/vocabulary/{self.other.pk}/").status_code, 404)
        self.post(self.pupil, "add", {"term": "seat"}, 404, student=self.other)
        self.post(
            self.pupil, "examples", identity(entry) | {"examples": [], "definition": "Private"}, 404
        )
        self.post(self.pupil, "definition", identity(entry) | {"definition": "Private"}, 404)
        self.post(self.client, "remove", identity(entry), 404)

    def test_archive_is_read_only_for_teacher_and_inaccessible_to_pupil(self):
        entry = self.post(self.client, "add", {"term": "ticket"})["entry"]
        self.student.archived = True
        self.student.save()
        self.assertEqual(self.client.get(self.url).json()["entries"], [entry])
        self.assertEqual(self.pupil.get(self.url).status_code, 404)
        self.post(self.pupil, "examples", identity(entry) | {"examples": ["A ticket."]}, 404)
        self.post(self.client, "definition", identity(entry) | {"definition": "Archived edit"}, 403)
        self.post(self.client, "remove", identity(entry), 403)
        self.post(self.client, "add", {"term": "flight"}, 403)

    def test_limits_and_types(self):
        full = {
            "term": "a" * 160,
            "translation": "b" * 500,
            "topic": "c" * 80,
            "examples": ["d" * 1000] * 20,
            "definition": "e" * 2000,
        }
        for field, value in (
            ("term", "  "),
            ("term", "a" * 161),
            ("term", "a\x00b"),
            ("translation", "b" * 501),
            ("topic", "c" * 81),
            ("lesson_id", False),
            ("examples", [" "]),
            ("examples", [None]),
            ("examples", "single"),
            ("examples", ["d"] * 21),
            ("examples", ["d" * 1001]),
            ("definition", "e" * 2001),
            ("definition", None),
            ("definition", "bad\x00text"),
        ):
            with self.subTest(field=field):
                self.post(self.pupil, "add", full | {field: value}, 400)
        entry = self.post(self.pupil, "add", full)["entry"]
        self.assertEqual(entry["definition"], full["definition"])
        self.post(self.client, "definition", identity(entry), 400)
        for invalid in ("e" * 2001, None, "bad\x00text"):
            self.post(self.client, "definition", identity(entry) | {"definition": invalid}, 400)
        self.post(self.pupil, "examples", identity(entry) | {"definition": ""}, 400)
        self.post(
            self.pupil, "examples", identity(entry) | {"examples": [], "definition": "e" * 2001}, 400
        )
        self.post(self.pupil, "examples", identity(entry) | {"examples": ["ok", ""]}, 400)
        self.assertEqual(self.client.get(self.url).json()["entries"], [entry])

    def test_browser_session_and_csrf_required_no_support_or_mcp_access(self):
        admin = Client()
        admin.force_login(self.support)
        for client, status in ((admin, 403), (Client(), 401)):
            self.assertEqual(client.get(self.url).status_code, status)
            self.post(client, "add", {"term": "travel"}, status)
        browser = Client(enforce_csrf_checks=True)
        browser.force_login(self.teacher)
        self.post(browser, "add", {"term": "travel"}, 403)
        meeting = lesson(self.student)
        self.post(
            self.pupil,
            "add",
            {
                "term": "compass",
                **link(meeting),
                "examples": ["North"],
                "definition": "Private definition",
            },
        )
        self.post(self.pupil, "ask", {"phrase": "private-question", **link(meeting)})
        _, token = issue_connection(
            self.teacher, "Test", True, resource="http://testserver/mcp", read_answers=True
        )
        api = Client(HTTP_AUTHORIZATION=f"Bearer {token}")
        self.assertEqual(api.get(self.url).status_code, 401)
        for name, status in (
            ("get_lesson", 200),
            ("get_submitted_answers", 200),
            ("get_vocabulary", 400),
        ):
            response = api.post(
                "/api/mcp/execute/",
                {"name": name, "arguments": {"lesson_id": meeting.pk}},
                content_type="application/json",
            )
            self.assertNotContains(response, "compass", status_code=status)
            self.assertNotContains(response, "North", status_code=status)
            self.assertNotContains(response, "Private definition", status_code=status)
            self.assertNotContains(response, "private-question", status_code=status)
