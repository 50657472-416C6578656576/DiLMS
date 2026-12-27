import json
from unittest.mock import patch

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import TestCase

from studio.lexicon import MAX_RESPONSE
from studio.models import Student, Studio, SupportAdmin


class LexiconTest(TestCase):
    def setUp(self):
        self.teacher, self.pupil, self.admin = [
            User.objects.create_user(username=name) for name in ("teacher", "learner", "admin")
        ]
        Studio.objects.create(owner=self.teacher, name="Test", teacher="Teacher", timezone="UTC")
        SupportAdmin.objects.create(user=self.admin)
        self.student = Student.objects.create(user=self.pupil, name="Learner", timezone="UTC")
        self.network = self.enterContext(patch("studio.lexicon.HTTPSConnection"))
        self.connection = self.network.return_value
        self.response = self.connection.getresponse.return_value.__enter__.return_value
        self.response.status = 200
        cache.delete(f"lexicon:external:{self.pupil.pk}")
        self.client.force_login(self.pupil)

    def lookup(self, term="catch up", **extra):
        return self.client.post(
            "/api/lexicon/lookup/", {"term": term, **extra}, content_type="application/json"
        )

    def test_seed_and_wikdict_are_local(self):
        for role in [self.pupil, self.teacher]:
            self.client.force_login(role)
            seed = self.lookup("  CaTcH   Up ").json()["entries"][0]
            self.assertTrue(seed["example"] and seed["translation"] and seed["phonetic"])
            row = self.lookup("hedgehog").json()["entries"][0]
            self.assertEqual(row["source"], "WikDict")
            self.assertTrue(row["translation"])
            self.assertEqual(self.lookup("not-a-real-lexeme-zevzuk").json()["entries"], [])
        self.network.assert_not_called()

    def test_common_terms_offer_distinct_answers_and_other_senses(self):
        translations = [row["translation"] for row in self.lookup("student").json()["entries"]]
        self.assertEqual(translations[:2], ["ученик", "студент"])
        self.assertEqual(len(set(translations)), len(translations))
        self.assertLessEqual(len(translations), 4)
        can = self.lookup("can").json()["entries"]
        self.assertEqual([x["translation"] for x in can], ["мочь", "уметь", "банка", "консервировать"])
        self.assertIn("container", can[2]["definition"])
        meaning = self.lookup("book").json()["entries"]
        self.assertEqual(meaning[0]["translation"], "книга")
        self.assertIn("бронировать", [item["translation"] for item in meaning])
        self.network.assert_not_called()

    def test_permissions_and_explicit_consent(self):
        for data in [
            {"external": "true"},
            {"student": 4},
            {"url": "https://example.test"},
            {"term": "А"},
        ]:
            self.assertEqual(self.lookup(**data).status_code, 400)
        self.student.archived = True
        self.student.save()
        self.assertEqual(self.lookup(external=True).status_code, 403)
        self.client.force_login(self.admin)
        self.assertEqual(self.lookup().status_code, 403)
        self.client.logout()
        self.assertEqual(self.lookup().status_code, 401)
        self.network.assert_not_called()

    def test_external_only_sends_quoted_term_and_filters_fields(self):
        self.response.read.return_value = json.dumps(
            [
                {
                    "phonetics": [{"audio": "//example.test/", "text": "test sound"}],
                    "meanings": [
                        {
                            "definitions": [
                                {"definition": "A test.", "example": "Example.", "other": "skip"}
                            ]
                            * 6
                        }
                    ],
                }
            ]
        ).encode()
        entries = self.lookup("  GO on? ", external=True).json()["entries"]
        self.assertEqual(len(entries), 4)
        self.network.assert_called_once_with("api.dictionaryapi.dev", timeout=4)
        self.connection.request.assert_called_once_with(
            "GET", "/api/v2/entries/en/go%20on%3F", headers={"Accept": "application/json"}
        )
        self.assertEqual(
            entries[0],
            {
                "term": "go on?",
                "definition": "A test.",
                "example": "Example.",
                "phonetic": "test sound",
                "source": "Free Dictionary API",
            },
        )
        self.connection.close.assert_called_once()

    def test_outage_no_redirect_fallback_or_bad_content(self):
        self.response.status = 404
        self.assertEqual(self.lookup(external=True).json(), {"entries": []})
        for status, body in [
            (302, b""),
            (500, b""),
            (200, b"{}"),
            (200, b"["),
            (200, b" " * (MAX_RESPONSE + 1)),
        ]:
            self.response.status, self.response.read.return_value = status, body
            self.assertEqual(self.lookup(external=True).status_code, 503)
        self.connection.request.side_effect = TimeoutError
        self.assertEqual(self.lookup(external=True).status_code, 503)
        self.assertTrue(self.lookup().json()["entries"])
