import json
import tempfile
from datetime import timedelta
from io import StringIO

from django.conf import settings
from django.contrib.auth.models import User
from django.contrib.sessions.models import Session
from django.core.cache import cache
from django.core.files.base import ContentFile
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import Client, TestCase, override_settings
from django.utils import timezone

from studio.models import Attempt, Block, Lesson, Material, Plan, Student, Studio, SupportAdmin


def post(client, route, **data):
    return client.post(f"/api/{route}/", data, content_type="application/json")


@override_settings(SETUP_TOKEN="support-tests-only-teacher-setup-token")
class SupportAccess(TestCase):
    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)
        self.credentials = {"username": "support", "password": "test-support-password"}
        self.teacher = Client()
        self.pupil = Client()

    def success(self, response):
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def denied(self, response):
        self.assertIn(response.status_code, range(400, 500))
        self.assertNotIn(settings.SETUP_TOKEN.encode(), response.content)

    def state(self, client):
        return self.success(client.get("/api/state/"))

    def request_code(self, client):
        setup = self.success(post(client, "admin-request"))["admin_setup"]
        self.assertIsInstance(setup["code"], str)
        self.assertTrue(setup["code"])
        self.assertIs(setup["approved"], False)
        self.assertIsInstance(setup["expires_at"], (str, type(None)))
        return setup["code"]

    def create_admin(self):
        code = self.request_code(self.client)
        call_command("approve_admin", code, stdout=StringIO())
        return self.success(post(self.client, "admin-setup", **self.credentials))

    def create_class(self):
        owner = User.objects.create_user(username="teacher")
        Studio.objects.create(owner=owner, name="Studio", teacher="Tutor", timezone="UTC")
        self.teacher.force_login(owner)
        user = User.objects.create_user(username="pupil")
        self.pupil.force_login(user)
        return Student.objects.create(
            user=user, name="Private student", notes="Private profile", timezone="UTC"
        )

    def test_only_teacher_can_customize_or_hide_public_login_slogan(self):
        guest = Client()
        self.assertEqual(self.state(guest)["slogan"], "One lesson\nat a time.")
        self.create_admin()
        self.create_class()
        original = self.state(self.teacher)
        self.assertEqual(original["slogan"], original["default_slogan"])
        settings = {
            "name": "Tutor",
            "studio": "Studio",
            "timezone": "UTC",
            "duration": 60,
            "mascot": True,
            "settings_version": 0,
        }
        for actor in (guest, self.pupil, self.client):
            self.denied(post(actor, "settings", **settings, slogan="Changed"))
        for invalid in (None, 42, "a" * 81):
            self.assertEqual(post(self.teacher, "settings", **settings, slogan=invalid).status_code, 400)
        self.assertEqual(self.state(guest)["slogan"], original["slogan"])

        slogan = "Говорим\nсмелее!"
        self.success(post(self.teacher, "settings", **settings, slogan=f"  {slogan}  "))
        self.assertEqual(post(self.teacher, "settings", **settings, slogan="Stale").status_code, 409)
        # Older clients omit the slogan when saving unrelated preferences.
        settings.update(settings_version=1, duration=45)
        self.success(post(self.teacher, "settings", **settings))
        self.assertEqual(self.state(guest)["slogan"], slogan)
        settings.update(settings_version=2)
        self.success(post(self.teacher, "settings", **settings, slogan="  "))
        self.assertEqual(self.state(guest)["slogan"], "")
        self.assertEqual(self.state(self.teacher)["default_slogan"], original["slogan"])

    def test_messenger_is_optional_and_only_shared_with_signed_in_pupils(self):
        guest = Client()
        self.create_admin()
        self.create_class()
        link = "https://example.org/chat/tutor"
        data = {
            "name": "Tutor",
            "studio": "Studio",
            "timezone": "UTC",
            "duration": 60,
            "mascot": True,
            "settings_version": 0,
        }
        self.assertEqual(self.state(self.pupil)["messenger_url"], "")
        for actor in (guest, self.pupil, self.client):
            self.denied(post(actor, "settings", **data, messenger_url=link))
        for invalid in (None, "http://example.org", "javascript:void(0)", "https://", link + "a" * 2048):
            response = post(self.teacher, "settings", **data, messenger_url=invalid)
            self.assertEqual(response.status_code, 400)

        updated = self.success(post(self.teacher, "settings", **data, messenger_url=f" {link} "))
        self.assertEqual(updated["messenger_url"], link)
        for viewer in (guest, self.client):
            self.assertNotIn("messenger_url", self.state(viewer))
        self.assertEqual(post(self.teacher, "settings", **data, messenger_url="").status_code, 409)
        data.update(settings_version=1, duration=45)
        self.success(post(self.teacher, "settings", **data))
        self.assertEqual(self.state(self.pupil)["messenger_url"], link)
        data.update(settings_version=2)
        self.success(post(self.teacher, "settings", **data, messenger_url="   "))
        self.assertEqual(self.state(self.pupil)["messenger_url"], "")

    def test_approval_is_browser_bound_and_single_use(self):
        other = Client()
        initial = self.state(self.client)
        self.assertIs(initial["admin_initialized"], False)
        self.assertIsNone(initial["admin_setup"])
        code = self.request_code(self.client)
        self.assertEqual(self.state(self.client)["admin_setup"]["code"], code)
        self.denied(post(self.client, "admin-setup", **self.credentials))
        self.assertFalse(User.objects.exists())

        call_command("approve_admin", code, stdout=StringIO())
        self.assertIs(self.state(self.client)["admin_setup"]["approved"], True)
        self.assertIsNone(self.state(other)["admin_setup"])
        self.denied(post(other, "admin-setup", **self.credentials))
        self.assertFalse(User.objects.exists())

        created = self.success(post(self.client, "admin-setup", **self.credentials))
        self.assertIs(created["admin_initialized"], True)
        self.assertIsNone(created["admin_setup"])
        self.assertIs(created["me"]["admin"], True)
        self.assertIs(created["me"]["teacher"], False)
        admin = User.objects.get(username=self.credentials["username"])
        self.assertFalse(admin.is_staff or admin.is_superuser)
        self.assertFalse(Studio.objects.exists())
        self.assertIs(self.state(other)["admin_initialized"], True)
        self.success(post(self.client, "logout"))
        self.denied(post(self.client, "admin-request"))
        self.denied(post(self.client, "admin-setup", username="another", password="other-password"))
        self.assertEqual(User.objects.count(), 1)
        self.assertTrue(self.success(post(other, "login", **self.credentials))["me"]["admin"])

    def test_grant_does_not_outlive_browser_session(self):
        code = self.request_code(self.client)
        expires = timezone.now() + timedelta(minutes=10)
        Session.objects.filter(pk=self.client.session.session_key).update(expire_date=expires)
        call_command("approve_admin", code, stdout=StringIO())
        self.assertEqual(SupportAdmin.objects.get().approved_until, expires)

    def test_approval_expires_and_cannot_be_claimed_with_a_copied_code(self):
        other = Client()
        code = self.request_code(self.client)
        with self.assertRaises(CommandError):
            call_command("approve_admin", "0" * 20)
        call_command("approve_admin", code, stdout=StringIO())
        other_code = self.request_code(other)
        self.assertNotEqual(other_code, code)
        self.denied(post(other, "admin-setup", code=code, **self.credentials))
        self.assertTrue(self.state(self.client)["admin_setup"]["approved"])
        SupportAdmin.objects.update(approved_until=timezone.now())
        self.assertFalse(self.state(self.client)["admin_setup"]["approved"])
        self.denied(post(self.client, "admin-setup", **self.credentials))
        call_command("approve_admin", other_code, stdout=StringIO())
        self.success(post(other, "admin-setup", **self.credentials))
        with self.assertRaises(CommandError):
            call_command("approve_admin", code)
        self.assertEqual(User.objects.count(), 1)

    def test_teacher_invite_only_until_studio_setup(self):
        self.create_admin()
        self.denied(post(Client(), "teacher-invite"))
        invite = self.success(post(self.client, "teacher-invite"))
        self.assertEqual(invite, {"token": settings.SETUP_TOKEN})
        setup = {
            **invite,
            "username": "teacher",
            "password": "test-teacher-password",
            "name": "Tutor",
            "studio": "Class",
            "timezone": "UTC",
        }
        self.denied(post(self.client, "setup", **setup))
        self.assertFalse(Studio.objects.exists())
        teacher = self.success(post(self.teacher, "setup", **setup))
        self.assertTrue(teacher["me"]["teacher"])
        self.denied(post(self.client, "teacher-invite"))
        self.assertNotIn(settings.SETUP_TOKEN, json.dumps(self.state(self.client)))
        self.assertEqual(Studio.objects.get().owner.username, "teacher")

    def test_authenticated_users_cannot_create_another_role(self):
        student = self.create_class()
        for browser in (self.teacher, self.pupil):
            self.denied(post(browser, "admin-request"))
        code = self.request_code(self.client)
        call_command("approve_admin", code, stdout=StringIO())
        self.client.force_login(student.user)
        self.denied(post(self.client, "admin-setup", **self.credentials))
        self.assertFalse(User.objects.filter(username="support").exists())

    def test_support_cannot_redeem_a_student_invitation_while_signed_in(self):
        self.create_class()
        self.create_admin()
        pending = Student.objects.create(name="Invited", timezone="UTC")
        token = self.success(post(self.teacher, "invite", student=pending.pk))["token"]
        join = {"username": "new-pupil", "password": "test-new-password", "timezone": "UTC"}
        self.denied(post(self.client, "join", token=token, **join))
        self.success(post(Client(), "join", token=token, **join))
        self.assertTrue(self.state(self.client)["me"]["admin"])

    def test_support_sees_operational_metadata_only(self):
        student = self.create_class()
        Plan.objects.create(student=student, month="2031-02", goal="Private goal")
        lesson = Lesson.objects.create(
            student=student,
            material=Material.objects.create(title="Private topic", private_note="Private lesson note"),
            start=timezone.now(),
            duration=60,
            link="https://example.com/private-call",
        )
        task = Block.objects.create(
            material=lesson.material,
            kind="gap",
            prompt="Private exercise",
            accepted=["secret-key"],
            visible=True,
            homework=True,
            position=0,
        )
        Attempt.objects.create(
            block=task, request_id="first", value="Private answer", assisted=False, homework=True
        )
        with tempfile.TemporaryDirectory() as tmp, override_settings(MEDIA_ROOT=tmp):
            attachment = Block.objects.create(
                material=lesson.material,
                kind="file",
                visible=True,
                position=1,
                file=ContentFile(b"%PDF-1.6 test", name="private.pdf"),
                filename="private.pdf",
            )
            created = self.create_admin()
            for state in (created, self.state(self.client)):
                for key in ("students", "tasks", "lessons", "plans"):
                    self.assertEqual(state[key], [])
                panel = state["admin"]
                self.assertIn("database", panel)
                self.assertIn("redis", panel)
                self.assertEqual(panel["students"], 1)
                self.assertEqual(panel["lessons"], 1)
                for private in (
                    student.name,
                    student.notes,
                    "Private goal",
                    lesson.material.title,
                    lesson.material.private_note,
                    lesson.link,
                    task.prompt,
                    "secret-key",
                    "Private answer",
                    attachment.filename,
                    attachment.file.name,
                    settings.SETUP_TOKEN,
                ):
                    self.assertNotIn(private, json.dumps(state))
            for route in (f"room/{lesson.pk}", f"preview/{lesson.pk}", f"file/{attachment.pk}"):
                with self.subTest(route=route):
                    self.denied(self.client.get(f"/api/{route}/"))

        room = f"room/{lesson.pk}"
        self.denied(post(self.client, f"{room}/reveal", id=attachment.pk, visible=False))
        self.denied(post(self.client, f"{room}/save", id=task.pk, value="New", version=0))
        self.denied(
            post(
                self.client,
                f"{room}/notes",
                material_id=lesson.material_id,
                private_note="Changed",
                note_version=0,
            )
        )
        self.denied(post(self.client, "student", name="Another", timezone="UTC"))
        self.denied(
            post(
                self.client,
                "settings",
                settings_version=0,
                studio="Changed",
                duration=45,
                name="Changed",
                mascot=True,
                timezone="UTC",
            )
        )
        self.assertEqual(Studio.objects.get().name, "Studio")
        self.assertEqual(Student.objects.count(), 1)
        lesson.material.refresh_from_db()
        self.assertEqual(lesson.material.private_note, "Private lesson note")

    def test_only_support_can_revoke_sessions_and_only_for_the_selected_account(self):
        student = self.create_class()
        owner = Studio.objects.get().owner
        second_teacher, second_pupil = Client(), Client()
        second_teacher.force_login(owner)
        second_pupil.force_login(student.user)
        self.create_admin()
        for client in (Client(), self.teacher, self.pupil):
            self.assertIsNone(self.state(client).get("admin"))
            self.denied(post(client, "admin-revoke", user_id=student.user_id))
            self.denied(post(client, "teacher-invite"))

        def accounts():
            return {a["id"]: a for a in self.state(self.client)["admin"]["accounts"]}

        before = accounts()
        self.assertEqual(set(before), {owner.pk, student.user_id})
        for user, role in ((owner, "teacher"), (student.user, "student")):
            row = before[user.pk]
            self.assertEqual(row["username"], user.username)
            self.assertEqual(row["role"], role)
            self.assertIs(row["active"], True)
            self.assertIn("last_login", row)
            self.assertEqual(row["sessions"], 2)

        self.success(post(self.client, "admin-revoke", user_id=student.user_id))
        for client in (self.pupil, second_pupil):
            self.assertIsNone(self.state(client)["me"])
        self.assertEqual(accounts()[student.user_id]["sessions"], 0)
        for client in (self.teacher, second_teacher):
            self.assertTrue(self.state(client)["me"]["teacher"])
        self.success(post(self.client, "admin-revoke", user_id=owner.pk))
        for client in (self.teacher, second_teacher):
            self.assertIsNone(self.state(client)["me"])
        for row in accounts().values():
            self.assertEqual(row["sessions"], 0)
            self.assertTrue(row["active"])
        self.assertTrue(self.state(self.client)["me"]["admin"])
