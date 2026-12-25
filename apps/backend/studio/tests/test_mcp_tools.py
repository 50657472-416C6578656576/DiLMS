from datetime import timedelta

from django.contrib.auth.models import User
from django.core.cache import cache
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from studio.mcp_access import digest
from studio.mcp_models import McpConnection
from studio.models import Attempt, Block, Lesson, Material, Student, Studio, SupportAdmin, TeachingDraft

EXECUTE = "/api/mcp/execute/"
DRAFT = {
    "request_id": "test-trip-001",
    "title": "At the airport",
    "blocks": [{"kind": "gap", "prompt": "We ___ flying.", "accepted": ["are"]}],
}


@override_settings(ENABLE_HTTPS=False, ALLOWED_HOSTS=["testserver", "other.test"])
class McpToolsTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher, cls.admin, cls.pupil = [
            User.objects.create_user(username=name) for name in ("teacher", "admin", "pupil")
        ]
        Studio.objects.create(owner=cls.teacher, name="Test", teacher="Teacher", timezone="UTC")
        SupportAdmin.objects.create(user=cls.admin)
        cls.student = Student.objects.create(
            user=cls.pupil, name="Hidden name", notes="Hidden profile", level="A2", timezone="UTC"
        )
        material = Material.objects.create(
            title="Travel",
            summary="Class notes",
            private_note="Private teaching note",
            continuation="Next lesson",
            revision="Revision plan",
        )
        cls.lesson = Lesson.objects.create(
            student=cls.student,
            material=material,
            start=timezone.now(),
            duration=60,
            link="https://example.invalid/call",
        )
        other = Lesson.objects.create(
            student=Student.objects.create(name="Another pupil", timezone="UTC"),
            material=Material.objects.create(title="Music", private_note="Other lesson note"),
            start=timezone.now() + timedelta(days=1),
            duration=60,
        )
        cls.work = Block.objects.create(
            material=material,
            position=0,
            kind="gap",
            prompt="We ___ there.",
            accepted=["travelled"],
            hint="Hidden hint",
            visible=True,
            homework=True,
            value="Unsubmitted retry",
            class_answer="Unsubmitted class draft",
            status="draft",
        )
        cls.first = Attempt.objects.create(
            block=cls.work,
            request_id="first",
            value="Class submission",
            homework=False,
            correct=False,
            assisted=False,
            comment="Private feedback",
        )
        cls.second = Attempt.objects.create(
            block=cls.work,
            request_id="second",
            value="Homework submission",
            homework=True,
            correct=False,
            assisted=True,
        )
        Block.objects.create(
            material=material,
            position=1,
            kind="open",
            prompt="Describe the trip.",
            value="Never submitted",
            visible=True,
        )
        Block.objects.create(
            material=material,
            position=2,
            kind="link",
            prompt="Hidden link",
            url="https://example.invalid",
        )
        Block.objects.create(
            material=material,
            position=3,
            kind="file",
            prompt="Hidden file",
            filename="private.pdf",
        )
        for source, archived in ((other.material, False), (material, True)):
            block = Block.objects.create(
                material=source,
                position=4,
                kind="open",
                prompt="Excluded question",
                archived=archived,
            )
            Attempt.objects.create(
                block=block,
                request_id="other",
                value="Excluded submission",
                assisted=False,
            )

    def setUp(self):
        self.addCleanup(cache.delete, f"drafts:{self.teacher.pk}")
        self.addCleanup(cache.delete, f"drafts:{self.admin.pk}")
        self.teacher_browser = Client()
        self.teacher_browser.force_login(self.teacher)
        self.admin_browser = Client()
        self.admin_browser.force_login(self.admin)
        self.api = Client(enforce_csrf_checks=True)
        self.target = {"lesson_id": self.lesson.pk}

    def test_change_personal_permissions_live_without_expanding_oauth(self):
        token = self.issue(read_lessons=True)
        row = McpConnection.objects.get(digest=digest(token))
        initial = {
            "read_lessons": True,
            "read_answers": False,
            "read_notes": False,
            "read_profile_notes": False,
        }
        answers = initial | {"read_answers": True}
        payload = {"id": row.pk, "previous": initial, **answers}

        def update(browser, fields):
            return browser.post(
                "/api/connections/update/", fields, content_type="application/json"
            ).status_code

        self.assertEqual(update(self.admin_browser, payload), 403)
        self.call(token, "get_submitted_answers", self.target, status=403)
        self.assertEqual(update(self.teacher_browser, payload), 200)
        self.assertEqual(len(self.call(token, "get_submitted_answers", self.target)["submissions"]), 2)
        self.call(token, "get_lesson_notes", self.target, status=403)
        notes = initial | {"read_notes": True}
        self.assertEqual(update(self.teacher_browser, payload | {"previous": answers, **notes}), 200)
        # A stale tab must not silently restore a permission revoked elsewhere.
        stale = payload | {"previous": answers, "read_notes": True}
        self.assertEqual(update(self.teacher_browser, stale), 409)
        self.call(token, "get_submitted_answers", self.target, status=403)
        self.call(token, "get_lesson_notes", self.target)
        self.assertEqual(update(self.teacher_browser, payload | {"read_lessons": False}), 400)
        row.client_id = "oauth-client"
        row.save(update_fields=["client_id"])
        self.assertEqual(update(self.teacher_browser, payload), 404)
        self.call(token, "get_submitted_answers", self.target, status=403)

    def issue(self, browser=None, *, status=200, **permissions):
        response = (browser or self.teacher_browser).post(
            "/api/connections/create/",
            {"name": "Test connection", **permissions},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, status)
        if status == 200:
            return response.json()["token"]

    def call(self, key, name, arguments=None, *, status=200, client=None, **headers):
        if key:
            headers["HTTP_AUTHORIZATION"] = "Bearer " + key
        response = (client or self.api).post(
            EXECUTE,
            {"name": name, "arguments": arguments if arguments is not None else {}},
            content_type="application/json",
            **headers,
        )
        self.assertEqual(response.status_code, status, name)
        if status != 200:
            self.assertEqual(set(response.json()), {"error"})
        return response.json()

    def test_browser_and_bearer_authentication_are_independent(self):
        self.call(None, "get_workspace", client=self.teacher_browser, status=401)
        admin_key = self.issue(self.admin_browser)
        workspace = self.call(admin_key, "get_workspace", client=self.teacher_browser)
        self.assertEqual(workspace["role"], "admin")
        self.call(admin_key, "list_lessons", client=self.teacher_browser, status=403)
        key = self.issue(read_lessons=True)
        self.assertEqual(self.call(key, "get_workspace")["role"], "teacher")
        self.call(None, "list_lessons", status=401)
        self.assertIsNone(self.api.get("/api/state/").json()["me"])
        self.assertEqual(
            self.api.get("/api/connections/", HTTP_AUTHORIZATION="Bearer " + key).status_code, 401
        )
        self.call(key, "get_workspace", HTTP_HOST="other.test", status=401)

    def test_scope_validation_and_no_admin_or_student_lesson_access(self):
        pupil = Client()
        pupil.force_login(self.pupil)
        self.issue(pupil, status=403)
        self.issue(self.admin_browser, read_lessons=True, status=403)
        self.issue(read_answers=True, status=403)
        self.issue(read_notes=True, status=403)
        self.issue(read_profile_notes=True, status=403)
        self.issue(read_lessons="false", status=400)
        self.assertFalse(McpConnection.objects.exists())
        key = self.issue(self.admin_browser)
        # A stale or inconsistent grant must not override the account's current role.
        McpConnection.objects.filter(user=self.admin).update(
            read_lessons=True, read_answers=True, read_notes=True, read_profile_notes=True
        )
        workspace = self.call(key, "get_workspace")
        self.assertEqual(workspace["permissions"], ["drafts"])
        for permission in ("read_lessons", "read_answers", "read_notes", "read_profile_notes"):
            self.assertFalse(workspace[permission])
        for name in (
            "list_lessons",
            "get_lesson",
            "list_homework",
            "get_submitted_answers",
            "get_lesson_notes",
            "get_profile_notes",
        ):
            self.call(key, name, {} if name == "list_lessons" else self.target, status=403)
        self.call(key, "create_draft", DRAFT | self.target, status=403)

    def test_lesson_access_alone_returns_only_the_outline_and_homework_status(self):
        key = self.issue(read_lessons=True)
        workspace = self.call(key, "get_workspace")
        self.assertEqual(workspace["permissions"], ["drafts", "lessons:read"])
        self.assertTrue(workspace["read_lessons"])
        self.assertFalse(workspace["read_answers"] or workspace["read_notes"])
        self.call(key, "get_submitted_answers", self.target, status=403)
        self.call(key, "get_lesson_notes", self.target, status=403)
        self.assertFalse(workspace["read_profile_notes"])
        self.call(key, "get_profile_notes", self.target, status=403)
        outline = self.call(key, "get_lesson", self.target)
        expected = {
            "lesson_id": self.lesson.pk,
            "title": "Travel",
            "level": "A2",
            "start": self.lesson.start.isoformat(),
            "duration": 60,
            "status": "planned",
            "published": True,
        }
        self.assertIn(expected, self.call(key, "list_lessons")["lessons"])
        exercise = {
            "kind": "gap",
            "prompt": self.work.prompt,
            "truncated": False,
            "choices": [],
            "homework": True,
            "status": "draft",
            "due": None,
            "visible": True,
        }
        question = exercise | {"kind": "open", "prompt": "Describe the trip.", "homework": False}
        self.assertEqual(outline, expected | {"blocks": [exercise, question], "next_offset": None})
        self.assertEqual(
            self.call(key, "list_homework", self.target),
            {
                "homework": [exercise | self.target],
                "next_offset": None,
            },
        )

    def test_answers_scope_is_lesson_bound_and_never_uses_live_or_homework_drafts(self):
        key = self.issue(read_lessons=True, read_answers=True)
        self.call(key, "get_lesson_notes", self.target, status=403)
        self.call(key, "get_submitted_answers", status=400)
        self.call(key, "get_submitted_answers", self.target | {"include_drafts": True}, status=400)
        for offset, attempt in enumerate((self.second, self.first)):
            page = self.call(key, "get_submitted_answers", self.target | {"limit": 1, "offset": offset})
            self.assertEqual(
                page,
                self.target
                | {
                    "submissions": [
                        {
                            "prompt": self.work.prompt,
                            "answer": attempt.value,
                            "submitted": attempt.created.isoformat(),
                            "homework": attempt.homework,
                            "correct": False,
                            "assisted": attempt.assisted,
                        }
                    ],
                    "next_offset": None if offset else 1,
                },
            )
        self.work.attempts.all().delete()
        self.assertEqual(self.call(key, "get_submitted_answers", self.target)["submissions"], [])

    def test_notes_scope_yields_only_the_private_note_of_one_requested_lesson(self):
        key = self.issue(read_lessons=True, read_notes=True)
        self.call(key, "get_submitted_answers", self.target, status=403)
        self.call(key, "get_profile_notes", self.target, status=403)
        self.call(key, "get_lesson_notes", status=400)
        self.call(key, "get_lesson_notes", self.target | {"limit": 2}, status=400)
        self.assertEqual(
            self.call(key, "get_lesson_notes", self.target),
            self.target | {"private_note": "Private teaching note"},
        )
        self.assertNotIn("private_note", self.call(key, "get_lesson", self.target))

    def test_profile_notes_require_their_own_permission_and_expose_no_other_fields(self):
        key = self.issue(read_lessons=True, read_profile_notes=True)
        self.assertEqual(
            self.call(key, "get_workspace")["permissions"],
            ["drafts", "lessons:read", "profile_notes:read"],
        )
        self.call(key, "get_lesson_notes", self.target, status=403)
        self.call(key, "get_submitted_answers", self.target, status=403)
        self.call(key, "get_profile_notes", {"student_id": self.student.pk}, status=400)
        self.call(key, "get_profile_notes", self.target | {"include_names": True}, status=400)
        self.assertEqual(
            self.call(key, "get_profile_notes", self.target),
            self.target | {"profile_notes": "Hidden profile"},
        )
        self.assertNotIn("Hidden profile", str(self.call(key, "get_lesson", self.target)))
        row = self.teacher_browser.get("/api/connections/").json()["connections"][0]
        self.assertTrue(row["read_profile_notes"])
        fields = {name: value for name, value in row.items() if name.startswith("read_")}
        response = self.teacher_browser.post(
            "/api/connections/update/",
            {"id": row["id"], "previous": fields, **fields, "read_profile_notes": False},
            content_type="application/json",
        )
        self.assertEqual(response.status_code, 200)
        self.call(key, "get_profile_notes", self.target, status=403)
        self.assertEqual(self.call(key, "get_workspace")["permissions"], ["drafts", "lessons:read"])

    def test_cancelled_and_archived_lessons_are_excluded_even_with_full_consent(self):
        key = self.issue(read_lessons=True, read_notes=True, read_answers=True, read_profile_notes=True)
        for cancelled in (True, False):
            self.lesson.status = "cancelled" if cancelled else "planned"
            self.lesson.save()
            self.student.archived = not cancelled
            self.student.save()
            for name in ("get_lesson", "get_submitted_answers", "get_lesson_notes", "get_profile_notes"):
                self.call(key, name, self.target, status=404)
            self.assertEqual(self.call(key, "list_homework")["homework"], [])
            self.assertNotIn(
                self.lesson.pk, [row["lesson_id"] for row in self.call(key, "list_lessons")["lessons"]]
            )

    def test_local_connections_are_identified_independently_of_name_and_edit_access(self):
        for browser in (self.teacher_browser, self.admin_browser):
            self.issue(browser, name="ChatGPT")
            row = browser.get("/api/connections/").json()["connections"][0]
            self.assertEqual(row["kind"], "local")
            self.assertEqual(row["editable"], browser is self.teacher_browser)

    def test_revoke_expiry_and_account_deactivation(self):
        key = self.issue(read_lessons=True)
        connection = McpConnection.objects.get(user=self.teacher)
        self.assertEqual(connection.digest, digest(key))
        listing = self.teacher_browser.get("/api/connections/")
        self.assertNotContains(listing, key)
        self.assertNotContains(listing, connection.digest)
        for client, expected in ((self.admin_browser, 404), (self.teacher_browser, 200)):
            response = client.post(
                "/api/connections/revoke/", {"id": connection.pk}, content_type="application/json"
            )
            self.assertEqual(response.status_code, expected)
            self.call(key, "get_workspace", status=401 if expected == 200 else 200)
        expired = self.issue()
        McpConnection.objects.filter(user=self.teacher).update(expires_at=timezone.now())
        self.call(expired, "get_workspace", status=401)
        self.assertEqual(self.teacher_browser.get("/api/connections/").json()["connections"], [])
        inactive = self.issue()
        User.objects.filter(pk=self.teacher.pk).update(is_active=False)
        self.call(inactive, "get_workspace", status=401)

    def test_create_draft_is_idempotent_and_lesson_binding_needs_read_scope(self):
        limited = self.issue()
        reader = self.issue(read_lessons=True)
        bound = DRAFT | self.target
        self.call(limited, "create_draft", bound, status=403)
        self.assertFalse(TeachingDraft.objects.exists())
        created = self.call(reader, "create_draft", bound)
        self.assertEqual(created["lesson_id"], self.lesson.pk)
        self.assertEqual(created["count"], 1)
        self.assertEqual(self.call(reader, "create_draft", bound), created)
        self.call(reader, "create_draft", bound | {"title": "Changed"}, status=409)
        self.assertEqual(TeachingDraft.objects.count(), 1)
        reference = {"id": created["id"]}
        for row in (
            self.call(limited, "list_drafts")["drafts"][0],
            self.call(limited, "get_draft", reference),
        ):
            self.assertNotIn("lesson_id", row)
            self.assertNotIn("material_id", row)
        self.assertEqual(
            self.call(reader, "get_draft", reference)["blocks"][0]["prompt"], "We ___ flying."
        )
        admin = self.issue(self.admin_browser)
        self.call(admin, "get_draft", reference, status=404)
        self.assertEqual(self.call(admin, "list_drafts")["drafts"], [])
        suggestion = self.call(admin, "create_draft", DRAFT)
        self.assertNotIn("lesson_id", suggestion)
        self.assertNotEqual(created["id"], suggestion["id"])

    def test_even_full_read_consent_never_allows_publication_or_deletion(self):
        key = self.issue(read_lessons=True, read_answers=True, read_notes=True, read_profile_notes=True)
        draft = self.call(key, "create_draft", DRAFT | self.target)
        reference = {"id": draft["id"]}
        action = (
            reference
            | self.target
            | {
                "material_id": self.lesson.material_id,
                "mode": "homework",
                "due": "",
                "indices": [0],
            }
        )
        before = Block.objects.count()
        self.call(key, "apply_draft", action, status=400)
        self.call(key, "discard_draft", reference, status=400)
        for endpoint, body in (("apply", action), ("discard", reference)):
            response = Client().post(
                f"/api/drafts/{endpoint}/",
                body,
                content_type="application/json",
                HTTP_AUTHORIZATION="Bearer " + key,
            )
            self.assertEqual(response.status_code, 401)
        self.assertEqual(Block.objects.count(), before)
        self.assertFalse(TeachingDraft.objects.filter(applied=True).exists())
        self.assertFalse(TeachingDraft.objects.filter(discarded=True).exists())
