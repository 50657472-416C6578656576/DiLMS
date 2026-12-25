from datetime import timedelta

from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.utils import timezone

from studio.mcp_access import issue_connection
from studio.models import Lesson, Material, Student, Studio, SupportAdmin


def identity(entry):
    return {"id": entry["id"], "revision": entry["revision"]}


def link(meeting):
    return {"lesson_id": meeting.pk, "lesson_revision": meeting.revision}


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

    def test_quick_add_and_multiple_pupil_examples_on_a_teacher_entry(self):
        self.assertEqual(self.pupil.get(self.url).json(), {"entries": []})
        first = self.post(self.client, "add", {"term": "  Check   in ", "examples": []})["entry"]
        self.assertEqual(
            first,
            {
                "id": first["id"],
                "revision": 0,
                "author": "teacher",
                "term": "Check in",
                "translation": "",
                "topic": "",
                "lesson_id": None,
                "visible_to_student": True,
                "examples": [],
            },
        )
        second = self.post(self.pupil, "add", {"term": "gate", "examples": [" Gate 15. "]})["entry"]
        self.assertEqual(second["author"], "student")
        self.assertEqual(second["examples"], ["Gate 15."])
        examples = ["When do I check in?", "We checked in late."]
        update = identity(first) | {"examples": examples}
        self.post(self.client, "add", {"term": "room", "examples": examples}, 403)
        self.post(self.client, "examples", update, 403)
        changed = self.post(self.pupil, "examples", update)["entry"]
        self.assertEqual(changed, first | {"examples": examples, "revision": 1})
        for browser in (self.client, self.pupil):
            self.assertEqual(browser.get(self.url).json(), {"entries": [second, changed]})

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

    def test_removal_requires_authorship_and_no_examples(self):
        for author, other, term in ((self.client, self.pupil, "go"), (self.pupil, self.client, "walk")):
            row = self.post(author, "add", {"term": term})["entry"]
            self.post(other, "remove", identity(row), 403)
            row = self.post(self.pupil, "examples", identity(row) | {"examples": ["Let's go."]})["entry"]
            self.post(author, "remove", identity(row), 403)
            row = self.post(self.pupil, "examples", identity(row) | {"examples": []})["entry"]
            self.assertEqual(self.post(author, "remove", identity(row)), {"ok": True})
        self.assertEqual(self.client.get(self.url).json()["entries"], [])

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
        self.assertEqual(self.pupil.get(self.url).json(), {"entries": []})
        self.assertEqual(self.client.get(self.url).json()["entries"], [entry])
        update = identity(entry) | {"examples": ["Airfare is expensive."]}
        self.post(self.pupil, "examples", update, 404)
        hidden.material.published = True
        hidden.material.save()
        self.assertEqual(
            self.pupil.get(self.url).json()["entries"], [entry | {"visible_to_student": True}]
        )
        changed = self.post(self.pupil, "examples", update)["entry"]
        hidden.material.published = False
        hidden.material.save()
        self.assertEqual(self.pupil.get(self.url).json(), {"entries": []})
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
        for author, row in ((self.client, prepared), (self.pupil, added)):
            fields = {"term": row["term"], "translation": "авиабилет", "topic": "Travel"}
            edited = self.post(author, "edit", identity(row) | fields)["entry"]
            self.assertEqual(edited, row | fields | {"revision": row["revision"] + 1})
        self.post(self.pupil, "add", {"term": "AIRFARE"}, 409)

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
        self.post(self.pupil, "examples", identity(entry) | {"examples": ["Private"]}, 404)
        self.post(self.client, "remove", identity(entry), 404)

    def test_archive_is_read_only_for_teacher_and_inaccessible_to_pupil(self):
        entry = self.post(self.client, "add", {"term": "ticket"})["entry"]
        self.student.archived = True
        self.student.save()
        self.assertEqual(self.client.get(self.url).json()["entries"], [entry])
        self.assertEqual(self.pupil.get(self.url).status_code, 404)
        self.post(self.pupil, "examples", identity(entry) | {"examples": ["A ticket."]}, 404)
        self.post(self.client, "remove", identity(entry), 403)
        self.post(self.client, "add", {"term": "flight"}, 403)

    def test_limits_and_types(self):
        full = {
            "term": "a" * 160,
            "translation": "b" * 500,
            "topic": "c" * 80,
            "examples": ["d" * 1000] * 20,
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
        ):
            with self.subTest(field=field):
                self.post(self.pupil, "add", full | {field: value}, 400)
        entry = self.post(self.pupil, "add", full)["entry"]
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
        self.post(self.pupil, "add", {"term": "compass", **link(meeting), "examples": ["North"]})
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
