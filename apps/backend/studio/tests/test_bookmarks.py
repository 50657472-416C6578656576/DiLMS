from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.utils import timezone

from studio.bookmarks_models import Bookmark
from studio.models import Block, Lesson, Material, Student, Studio, SupportAdmin, VocabularyEntry


def signed_in(user):
    client = Client()
    client.force_login(user)
    return client


def share(row, shared=True):
    return {name: row[name] for name in ("id", "revision", "key")} | {"shared": shared}


class Bookmarks(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher, cls.pupil, cls.other, cls.admin = [
            User.objects.create_user(username=name) for name in ("tutor", "sam", "lee", "support")
        ]
        Studio.objects.create(owner=cls.teacher, name="Test", teacher="Tutor", timezone="UTC")
        SupportAdmin.objects.create(user=cls.admin)
        cls.student, cls.foreign = [
            Student.objects.create(user=user, name=user.username, timezone="UTC")
            for user in (cls.pupil, cls.other)
        ]
        cls.lesson, cls.next, cls.away = [
            Lesson.objects.create(
                student=student,
                material=Material.objects.create(title=f"Topic {n}", private_note="Hidden note"),
                start=timezone.now(),
                duration=60,
            )
            for n, student in enumerate((cls.student, cls.student, cls.foreign))
        ]
        cls.block = Block.objects.create(
            material=cls.lesson.material,
            position=0,
            kind="gap",
            prompt="We will ___ home\n after lunch.",
            visible=True,
            accepted=["go"],
            hint="Private hint",
            value="Draft answer",
        )
        cls.word = VocabularyEntry.objects.create(
            student=cls.student, author=cls.teacher, lesson=cls.lesson, term="walk", translation="идти"
        )
        cls.url = f"/api/bookmarks/{cls.student.pk}/"
        cls.whole = {"block_id": cls.block.pk}
        cls.fragment = cls.whole | {"fragment": "home\n after"}
        cls.entry = {"entry_id": cls.word.pk}

    def setUp(self):
        self.client.force_login(self.pupil)
        self.tutor = signed_in(self.teacher)

    def post(self, action, data, status=200, client=None, url=None):
        response = (client or self.client).post(
            (url or self.url) + action + "/", data, content_type="application/json"
        )
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def listing(self, client=None):
        response = (client or self.client).get(self.url)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def items(self, client=None):
        return self.listing(client)["bookmarks"]

    def publish(self, target):
        self.post("save", target)
        self.post("share", share(self.items()[0]))
        return self.items()[0]

    def test_only_the_selected_source_is_shared_and_retries_preserve_consent(self):
        for target in (self.whole, self.fragment, self.entry):
            first = self.post("save", target)
            self.assertTrue(first["created"])
            self.assertEqual(self.post("save", target), {**first, "created": False})
        self.assertEqual(Bookmark.objects.count(), 3)
        self.assertEqual(self.items(self.tutor), [])
        word, quote, whole = self.items()
        self.assertEqual(word["text"], self.word.term)
        self.assertEqual(whole["text"], self.block.prompt)
        self.assertNotIn("accepted", whole)
        self.assertNotIn("hint", whole)
        self.assertNotIn("value", whole)
        self.assertFalse(quote["shared"])
        self.post("share", {"id": quote["id"], "revision": quote["revision"], "shared": True}, 400)
        self.post("share", share(quote))
        self.post("save", self.fragment)
        self.assertEqual(
            self.items(self.tutor),
            [
                {
                    "id": quote["id"],
                    "kind": "fragment",
                    "title": self.lesson.material.title,
                    "lesson_id": self.lesson.pk,
                    "block_id": self.block.pk,
                    "text": self.fragment["fragment"],
                }
            ],
        )
        self.post("share", share(quote, False), 409)
        self.post("remove", {"id": quote["id"], "revision": 0}, 409)
        self.post("share", share(self.items()[1], False))
        self.assertEqual(self.items(self.tutor), [])
        self.post("share", share(quote), 409)
        self.post("remove", {"id": quote["id"], "revision": 2})
        self.assertEqual(self.items(), [word, whole])

    def test_accounts_cannot_read_or_manage_another_pupils_bookmarks(self):
        row = self.publish(self.entry)
        for client, status in (
            (Client(), 401),
            (signed_in(self.other), 404),
            (signed_in(self.admin), 403),
            (self.tutor, 403),
        ):
            if client != self.tutor:
                self.assertEqual(client.get(self.url).status_code, status)
            self.post("save", self.whole, status, client)
            self.post("share", share(row, False), status, client)
            self.post("remove", {"id": row["id"], "revision": row["revision"]}, status, client)
        client = signed_in(self.other)
        other_url = f"/api/bookmarks/{self.foreign.pk}/"
        self.post("save", self.whole, 404, client, other_url)
        self.post("save", self.entry, 404, client, other_url)
        self.post("share", share(row), 404, client, other_url)
        self.assertEqual(len(self.items(self.tutor)), 1)

    def test_only_exact_visible_fragments_and_private_creation(self):
        for data in (
            {},
            self.whole | self.entry,
            self.entry | {"fragment": "walk"},
            self.whole | {"shared": True},
            self.whole | {"fragment": "  "},
            self.whole | {"fragment": "a" * 501},
        ):
            self.post("save", data, 400)
        for text in ("Private hint", "go", "Draft answer", "Hidden note", "home after"):
            self.post("save", self.whole | {"fragment": text}, 404)
        self.assertFalse(Bookmark.objects.exists())

    def test_text_quotes_use_rendered_words_but_consent_covers_original_formatting(self):
        self.block.kind = "text"
        self.block.prompt = "## I **go** home\n- *After*  ==school==.\n- Every day."
        self.block.save()
        quote = self.publish(self.whole | {"fragment": "I go home"})
        self.assertEqual(self.items(self.tutor)[0]["text"], "I go home")
        self.post("save", self.whole | {"fragment": "home\nAfter  school.\nEvery"})
        self.post("save", self.whole)
        self.assertEqual(self.items()[0]["text"], "I go home\nAfter  school.\nEvery day.")
        for text in ("I **go** home", "## I", "- Every", "After school"):
            self.post("save", self.whole | {"fragment": text}, 404)

        self.block.prompt = self.block.prompt.replace("**go**", "*go*")
        self.block.save()
        self.assertEqual(self.items(self.tutor), [])
        self.assertFalse(self.items()[-1]["shared"])
        self.post("share", share(quote), 409)

    def test_exercise_prompts_keep_literal_formatting_characters(self):
        self.block.prompt = "I **go** home"
        self.block.save()
        self.post("save", self.whole | {"fragment": "I go home"}, 404)
        self.post("save", self.whole | {"fragment": "I **go** home"})

    def set_sources_visible(self, visible):
        self.block.visible = visible
        self.block.save()
        self.word.archived = not visible
        self.word.save()

    def test_only_owner_gets_anonymous_controls_for_hidden_grants(self):
        self.post("save", self.whole)
        quote, word = self.publish(self.fragment), self.publish(self.entry)
        self.assertEqual(self.listing()["unavailable"], [])
        self.block.visible = False
        self.block.save()
        hidden = {"id": quote["id"], "revision": quote["revision"]}
        self.assertEqual(
            self.listing(), {"teacher": False, "bookmarks": [word], "unavailable": [hidden]}
        )
        self.assertNotIn("unavailable", self.listing(self.tutor))
        for client, status in ((signed_in(self.other), 404), (signed_in(self.admin), 403)):
            self.assertEqual(client.get(self.url).status_code, status)
            self.post("share", hidden | {"shared": False}, status, client)
            self.post("remove", hidden, status, client)
        self.post("share", hidden | {"shared": True}, 400)
        self.post("share", hidden | {"shared": True, "key": quote["key"]}, 404)
        self.set_sources_visible(True)
        self.assertEqual(self.listing()["unavailable"], [])
        self.assertEqual(self.items()[1], quote)
        self.assertEqual(len(self.items(self.tutor)), 2)

    def test_can_revoke_consent_while_sources_are_hidden(self):
        block, word = self.publish(self.fragment), self.publish(self.entry)
        self.set_sources_visible(False)
        hidden_word, hidden_block = self.listing()["unavailable"]
        self.assertEqual(hidden_word, {"id": word["id"], "revision": word["revision"]})
        self.assertEqual(hidden_block, {"id": block["id"], "revision": block["revision"]})
        self.assertEqual(self.listing(self.tutor), {"teacher": True, "bookmarks": []})
        for row in (block, word):
            self.post("share", share(row, False) | {"revision": 0}, 409)
        self.post("share", share(block, False))
        self.assertEqual(self.listing()["unavailable"], [hidden_word])
        self.post("share", hidden_word | {"shared": False})
        self.assertEqual(self.listing()["unavailable"], [])
        self.set_sources_visible(True)
        self.assertEqual(self.items(self.tutor), [])
        self.assertEqual([row["shared"] for row in self.items()], [False, False])

    def test_can_remove_shared_bookmarks_while_sources_are_hidden(self):
        self.publish(self.whole)
        self.publish(self.entry)
        self.set_sources_visible(False)
        for row in self.listing()["unavailable"]:
            self.post("remove", {"id": row["id"], "revision": 0}, 409)
            self.post("remove", row)
        self.assertEqual(self.listing()["unavailable"], [])
        self.set_sources_visible(True)
        self.assertEqual(self.items(self.tutor), [])
        self.assertEqual(self.items(), [])

    def test_hidden_sources_disappear_for_both_roles_and_cannot_be_shared(self):
        block = self.publish(self.fragment)
        word = self.publish(self.entry)
        material = self.lesson.material
        material.published = False
        material.save()
        for client in (self.client, self.tutor):
            self.assertEqual(self.items(client), [])
        for data in (self.fragment, self.entry):
            self.post("save", data, 404)
        for row in (block, word):
            self.post("share", share(row), 404)
        material.published = True
        material.save()
        self.set_sources_visible(False)
        for client in (self.client, self.tutor):
            self.assertEqual(self.items(client), [])
        self.post("save", self.entry, 404)
        self.post("save", self.whole, 404)
        self.word.archived = False
        self.word.lesson = self.away
        self.word.save()
        self.post("save", self.entry, 404)
        self.word.lesson = None
        self.word.save()
        self.assertEqual(self.items()[0]["entry_id"], self.word.pk)

    def test_consent_does_not_transfer_to_edited_material_or_a_replacement_teacher(self):
        before = self.publish(self.entry)
        quote = self.publish(self.fragment)
        self.lesson.material.published = False
        self.lesson.material.save()
        self.word.term = "stroll"
        self.word.save()
        self.block.prompt = "We will drive home\n after lunch."
        self.block.save()
        self.lesson.material.published = True
        self.lesson.material.save()
        self.assertEqual(self.items(self.tutor), [])
        self.assertTrue(all(not row["shared"] for row in self.items()))
        self.post("share", share(before), 409)
        self.post("share", share(quote), 409)
        self.block.prompt = "A new topic"
        self.block.save()
        (current,) = self.items()
        self.assertEqual(current["text"], "stroll")
        self.post("share", share(current))
        (current,) = self.items()
        replacement = User.objects.create_user(username="substitute")
        Studio.objects.update(owner=replacement)
        self.assertEqual(self.items(signed_in(replacement)), [])
        self.assertFalse(self.items()[0]["shared"])
        self.post("share", share(current), 409)
        self.set_sources_visible(False)
        self.assertEqual(self.listing()["unavailable"], [])

    def test_topic_follows_its_material_but_not_another_pupil_or_a_superseding_block(self):
        row = self.publish(self.whole)
        self.lesson.material, self.next.material = self.next.material, self.lesson.material
        self.lesson.save()
        self.next.save()
        for client in (self.client, self.tutor):
            self.assertEqual(self.items(client)[0]["lesson_id"], self.next.pk)
        self.next.student = self.foreign
        self.next.save()
        self.assertEqual(self.items(self.tutor), [])
        self.assertEqual(self.items(), [])
        self.next.student = self.student
        self.next.save()
        self.block.archived = True
        self.block.save()
        self.assertEqual(self.items(), [])
        self.block.archived = False
        self.block.superseded_by = Block.objects.create(
            material=self.block.material, position=1, kind="text", prompt="New version", visible=True
        )
        self.block.save()
        self.assertEqual(self.items(self.tutor), [])
        self.assertEqual(self.items(), [])
        self.post("share", share(row), 404)
        self.post("save", self.whole, 404)

    def test_inactive_or_reassigned_profiles_do_not_expose_previous_owners_data(self):
        self.publish(self.whole)
        self.student.archived = True
        self.student.save()
        self.post("save", self.entry, 404)
        for client in (self.client, self.tutor):
            self.assertEqual(client.get(self.url).status_code, 404)
        self.student.archived = False
        self.student.save()
        self.pupil.is_active = False
        self.pupil.save()
        self.assertEqual(self.tutor.get(self.url).status_code, 404)
        self.student.user = User.objects.create_user(username="replacement")
        self.student.save()
        replacement = signed_in(self.student.user)
        self.assertEqual(self.items(replacement), [])
        self.assertEqual(self.items(self.tutor), [])
        self.set_sources_visible(False)
        self.assertEqual(self.listing(replacement)["unavailable"], [])
