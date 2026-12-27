from django.contrib.auth.models import User
from django.test import Client, TestCase

from studio.models import Student, Studio, SupportAdmin
from studio.reports_models import MonthlyReport


class ReportTests(TestCase):
    def setUp(self):
        self.teacher, pupil, self.other, self.admin = [
            User.objects.create_user(username=name) for name in ("teacher", "first", "second", "admin")
        ]
        Studio.objects.create(owner=self.teacher, name="Test", teacher="Teacher", timezone="UTC")
        SupportAdmin.objects.create(user=self.admin)
        self.student, self.another = [
            Student.objects.create(user=user, name=user.username, timezone="Asia/Shanghai")
            for user in (pupil, self.other)
        ]
        self.client.force_login(self.teacher)
        self.learner = Client()
        self.learner.force_login(pupil)
        self.url = f"/api/reports/{self.student.pk}/2030-12/"
        self.text = {
            "achievements": "You can order food.",
            "recommendations": "Listen to the dialogue.\nRepeat it aloud.",
            "goals": "Ask for directions.",
        }
        self.publish = {"revision": 0, "draft": self.text}

    def post(self, action, data, status=200, *, client=None, url=None):
        response = (client or self.client).post(
            (url or self.url) + action + "/", data, content_type="application/json"
        )
        self.assertEqual(response.status_code, status, response.content)
        if status != 200:
            self.assertEqual(set(response.json()), {"error"})
        return response.json()

    def test_partial_saves_publish_snapshot_and_withdraw(self):
        empty = {"published": None}
        self.assertEqual(self.learner.get(self.url).json(), empty)
        self.assertEqual(self.client.get(self.url).json()["revision"], 0)
        self.assertFalse(MonthlyReport.objects.exists())
        self.post("save", {"revision": 0, "draft": {"goals": "  Private goal  "}})
        saved = self.post("save", {"revision": 1, "draft": {"achievements": "Private review"}})
        self.assertEqual(
            saved["draft"],
            {"goals": "Private goal", "achievements": "Private review", "recommendations": ""},
        )
        self.assertEqual(self.learner.get(self.url).json(), empty)
        self.assertEqual(self.client.get(self.url).json(), saved)

        published = self.post("publish", self.publish | {"revision": 2})
        self.assertEqual(published, {"revision": 3, "draft": self.text, "published": self.text})
        first_date = MonthlyReport.objects.get().published_at
        self.assertIsNotNone(first_date)
        change = {"goals": "New private goal"}
        edited = self.post("save", {"revision": 3, "draft": change})
        self.assertEqual(edited["draft"], self.text | change)
        self.assertEqual(edited["published"], self.text)
        self.assertEqual(MonthlyReport.objects.get().published_at, first_date)
        self.assertEqual(self.learner.get(self.url).json(), {"published": self.text})
        self.assertNotContains(self.learner.get("/api/state/"), change["goals"])

        withdrawn = self.post("withdraw", {"revision": 4})
        self.assertIsNone(MonthlyReport.objects.get().published_at)
        self.assertEqual(withdrawn, {"revision": 5, "published": None, "draft": self.text | change})
        self.assertEqual(self.learner.get(self.url).json(), empty)
        self.post("publish", {"revision": 5, "draft": withdrawn["draft"]})
        self.assertEqual(self.learner.get(self.url).json(), {"published": self.text | change})

    def test_stale_tabs_and_retries_cannot_change_publication(self):
        first = self.post("publish", self.publish)
        self.post("publish", self.publish, 409)
        self.post("publish", self.publish | {"revision": 1}, 400)
        self.post("save", self.publish, 409)
        self.post("withdraw", {"revision": 0}, 409)
        self.assertEqual(self.client.get(self.url).json(), first)
        updated = self.text | {"goals": "Discuss travel"}
        self.post("publish", {"revision": 1, "draft": updated})
        self.post("withdraw", {"revision": 1}, 409)
        self.assertEqual(self.learner.get(self.url).json(), {"published": updated})
        self.post("withdraw", {"revision": 2})
        self.post("withdraw", {"revision": 2}, 409)
        self.post("publish", self.publish | {"revision": 2}, 409)
        self.assertEqual(self.learner.get(self.url).json(), {"published": None})

    def test_other_accounts_cannot_read_or_edit_and_archive_revokes_both_roles(self):
        self.post("publish", self.publish)
        for user in (None, self.admin, self.other):
            with self.subTest(user=user):
                client = Client()
                if user:
                    client.force_login(user)
                status = 404 if user else 401
                response = client.get(self.url)
                self.assertEqual(response.status_code, status)
                self.assertEqual(set(response.json()), {"error"})
                for action in ("save", "publish", "withdraw"):
                    self.post(action, self.publish, status, client=client)
        for action in ("save", "publish", "withdraw"):
            self.post(action, self.publish, 403, client=self.learner)
        self.student.archived = True
        self.student.save()
        for client in (self.client, self.learner):
            self.assertEqual(client.get(self.url).status_code, 404)
            self.post("withdraw", {"revision": 1}, 404, client=client)
        self.assertEqual(MonthlyReport.objects.get().revision, 1)

    def test_each_pupil_and_month_has_a_separate_revision(self):
        self.post("publish", self.publish)
        for url in (f"/api/reports/{self.another.pk}/2030-12/", self.url.replace("2030-12", "2031-01")):
            self.assertIsNone(self.client.get(url).json()["published"])
            self.post("save", {"revision": 0, "draft": {"goals": "Separate"}}, url=url)
        self.assertEqual(MonthlyReport.objects.count(), 3)
        self.assertEqual(self.client.get(self.url).json()["draft"], self.text)

    def test_reject_invalid_month_private_fields_and_incomplete_publications(self):
        for month in ("1999-12", "2101-01", "2030-13", "2030-1", "tomorrow"):
            url = self.url.replace("2030-12", month)
            self.assertEqual(self.client.get(url).status_code, 400)
            self.post("publish", self.publish, 400, url=url)
        for draft in (None, [], {}, {"note": "Private"}, {"goals": "x" * 3001}, {"goals": True}):
            self.post("save", {"revision": 0, "draft": draft}, 400)
        self.post("publish", self.publish | {"published_at": "now"}, 400)
        self.post("publish", {"revision": 0, "draft": self.text | {"goals": "   "}}, 400)
        self.post("withdraw", {"revision": 0}, 409)
        self.post("save", {"draft": self.text}, 409)
        self.assertFalse(MonthlyReport.objects.exists())
        self.post("save", self.publish)
        self.post("publish", {"revision": 1, "draft": {"goals": "Only this was previewed"}}, 400)
        self.assertEqual(self.client.get(self.url).json()["draft"], self.text)
        self.assertEqual(self.learner.get(self.url).json(), {"published": None})

    def test_no_publication_by_get_or_without_csrf(self):
        browser = Client(enforce_csrf_checks=True)
        browser.force_login(self.teacher)
        self.assertEqual(browser.get(self.url + "publish/").status_code, 405)
        self.post("publish", self.publish, 403, client=browser)
        self.assertFalse(MonthlyReport.objects.exists())
