from django.contrib.auth.models import User
from django.contrib.sessions.models import Session
from django.core.cache import cache
from django.test import Client, TestCase

from studio.mcp_access import issue_connection
from studio.models import Student, Studio, SupportAdmin

OLD = "old-test-password"
NEW = "new-test-password"
VALID = {"current_password": OLD, "new_password": NEW, "confirm_password": NEW}


def change(client, data, **extra):
    return client.post("/api/change-password/", data, content_type="application/json", **extra)


class ChangePassword(TestCase):
    @classmethod
    def setUpTestData(cls):
        cls.teacher, cls.pupil, cls.admin = [
            User.objects.create_user(username=name, password=OLD)
            for name in ("teacher", "pupil", "admin")
        ]
        Studio.objects.create(owner=cls.teacher, name="Studio", teacher="Tutor", timezone="UTC")
        Student.objects.create(user=cls.pupil, name="Pupil", timezone="UTC")
        SupportAdmin.objects.create(user=cls.admin)

    def setUp(self):
        cache.clear()
        self.addCleanup(cache.clear)

    def test_all_roles_keep_only_the_current_session_and_leave_other_accounts_alone(self):
        _, token = issue_connection(self.teacher, "Test", False, resource="http://testserver/mcp")
        for user, other in (
            (self.teacher, self.pupil),
            (self.pupil, self.admin),
            (self.admin, self.teacher),
        ):
            with self.subTest(role=user.username):
                current, second, unrelated = Client(enforce_csrf_checks=True), Client(), Client()
                current.force_login(user)
                second.force_login(user)
                unrelated.force_login(other)
                old_key, second_key = current.session.session_key, second.session.session_key
                before = current.get("/api/state/").json()["me"]
                response = change(current, VALID, HTTP_X_CSRFTOKEN=current.cookies["csrftoken"].value)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.json()["me"], before)
                self.assertIn("lessons", response.json())
                self.assertNotEqual(current.session.session_key, old_key)
                self.assertFalse(Session.objects.filter(pk__in=[old_key, second_key]).exists())
                self.assertEqual(current.get("/api/state/").json()["me"]["id"], user.pk)
                self.assertIsNone(second.get("/api/state/").json()["me"])
                self.assertEqual(unrelated.get("/api/state/").json()["me"]["id"], other.pk)
                user.refresh_from_db()
                self.assertTrue(user.check_password(NEW))

        result = Client().post(
            "/api/mcp/execute/",
            {"name": "get_workspace", "arguments": {}},
            content_type="application/json",
            HTTP_AUTHORIZATION=f"Bearer {token}",
        )
        self.assertEqual(result.status_code, 200)

    def test_invalid_fields_never_change_password_or_sessions(self):
        self.client.force_login(self.admin)
        second = Client()
        second.force_login(self.admin)
        keys = [self.client.session.session_key, second.session.session_key]
        invalid = [
            VALID | {"current_password": "not-the-password"},
            VALID | {"confirm_password": "not-the-same"},
            VALID | {"user_id": self.teacher.pk},
            {"current_password": OLD, "new_password": NEW},
        ]
        for value in (OLD, "x" * 9, "x" * 129, " " * 12, "invalid\x00password", None):
            invalid.append(VALID | {"new_password": value, "confirm_password": value})
        for index, data in enumerate(invalid):
            with self.subTest(case=index):
                self.assertEqual(change(self.client, data).status_code, 400)
        self.assertEqual(Session.objects.filter(pk__in=keys).count(), 2)
        for user in (self.admin, self.teacher):
            user.refresh_from_db()
            self.assertTrue(user.check_password(OLD))

    def test_login_and_csrf_required(self):
        self.assertEqual(change(self.client, VALID).status_code, 401)
        browser = Client(enforce_csrf_checks=True)
        browser.force_login(self.pupil)
        browser.get("/api/state/")
        self.assertEqual(change(browser, VALID).status_code, 403)
