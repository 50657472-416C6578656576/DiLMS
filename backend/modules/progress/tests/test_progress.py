from datetime import UTC, datetime, timedelta
from typing import Any, cast
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.test import Client, TestCase
from django.utils import timezone

from modules.content.public import Block, add_block, create_material
from modules.identity.public import Student, Studio, SupportAdmin
from modules.planning.public import Lesson
from modules.practice.public import Attempt, WorkGrade, issue_homework

from ..models import Bookmark, Mistake, MistakeWarmup

ROOT = "/api/v2"


class ProgressTests(TestCase):
    def setUp(self) -> None:
        self.owner = User.objects.create_user(username="owner")
        Studio.objects.create(owner=self.owner)
        self.client.force_login(self.owner)
        self.user = User.objects.create_user(username="pupil")
        self.student = Student.objects.create(name="Sam", user=self.user, timezone="Asia/Shanghai")
        self.pupil = Client()
        self.pupil.force_login(self.user)
        self.material = create_material(self.student.pk, "Week", published=True)
        self.meeting = Lesson.objects.create(
            student=self.student,
            material=self.material,
            start=datetime(2030, 12, 31, 16, tzinfo=UTC),
            status="completed",
        )
        self.path = f"{ROOT}/students/{self.student.pk}"

    def send(
        self, client: Client, path: str, body: dict[str, Any], code: int = 201, method: str = "post"
    ) -> dict[str, Any]:
        response = getattr(client, method)(
            path, body, content_type="application/json", headers={"Idempotency-Key": str(uuid4())}
        )
        self.assertEqual(response.status_code, code, response.content)
        return cast(dict[str, Any], response.json())

    def test_report_public_snapshot_permissions_and_retraction(self) -> None:
        path = self.path + "/reports/2031-01"
        entry = self.send(self.client, path, {"expected_version": None, "text": "First"}, 200, "put")
        self.assertEqual(self.pupil.get(path).status_code, 404)
        publish = f"{ROOT}/reports/{entry['id']}/publications"
        self.send(self.client, publish, {"expected_version": 0, "published": True}, 200)
        updated = self.send(
            self.client, path, {"expected_version": 1, "text": "Private edit"}, 200, "put"
        )
        self.assertEqual(updated["published_body"], "First")
        self.assertEqual(self.client.get(path).json()["published_body"], "First")
        self.assertIsNone(self.pupil.get(path).json()["published_body"])
        self.assertNotContains(self.pupil.get(path), "Private edit")
        self.assertEqual(self.pupil.get(path).json()["text"], "First")
        self.assertEqual(self.client.get(path).json()["text"], "Private edit")
        self.send(self.client, publish, {"expected_version": 1, "published": False}, 409)
        self.send(self.client, publish, {"expected_version": 2, "published": False}, 200)
        self.assertEqual(self.pupil.get(path).status_code, 404)
        for role in ["other", "support"]:
            user = User.objects.create_user(username=role)
            if role == "other":
                Student.objects.create(name="Other", user=user)
            else:
                SupportAdmin.objects.create(user=user)
            client = Client()
            client.force_login(user)
            self.assertEqual(client.get(path).status_code, 404 if role == "other" else 403)
        self.student.archived = True
        self.student.archived_at = timezone.now()
        self.student.save()
        self.assertEqual(self.client.get(path).status_code, 404)

    def test_bookmark_requires_current_consent_and_can_revoke_when_hidden(self) -> None:
        block = add_block(
            self.material, self.owner.pk, kind="text", prompt="Discuss this passage", visible=True
        )
        spec = {
            "student_id": self.student.pk,
            "block_revision_id": block.current_revision_id,
            "fragment": "this passage",
        }
        item = self.send(self.pupil, ROOT + "/bookmarks", spec)
        path = f"{ROOT}/bookmarks/{item['id']}"
        listing = self.path + "/bookmarks"
        self.assertFalse(self.client.get(listing).json()["items"])
        self.send(
            self.pupil,
            path,
            {"expected_version": 0, "shared": True, "recipient_id": self.owner.pk},
            200,
            "patch",
        )
        for actor in (self.pupil, self.client):
            row = actor.get(listing).json()["items"][0]
            self.assertEqual(row["fragment"], "this passage")
            self.assertEqual(row["lesson_title"], self.material.title)
            self.assertEqual(row["kind"], "text")
            self.assertTrue(row["is_fragment"])
            self.assertEqual((row["lesson_id"], row["block_id"]), (self.meeting.pk, block.pk))
        block.visible = False
        block.save()
        self.assertFalse(self.client.get(listing).json()["items"])
        self.assertEqual(self.pupil.get(listing).json()["items"], [{"id": item["id"], "version": 1}])
        self.send(self.pupil, path, {"expected_version": 1, "shared": False}, 200, "patch")
        self.assertIsNone(Bookmark.objects.get().shared_with_id)
        block.visible = True
        block.save()
        self.assertFalse(self.client.get(listing).json()["items"])

    def test_local_month_excludes_boundary_and_counts_shared_material_once(self) -> None:
        Lesson.objects.create(
            student=self.student,
            material=self.material,
            start=self.meeting.start + timedelta(days=1),
            status="missed",
        )
        Lesson.objects.create(
            student=self.student,
            material=self.material,
            start=datetime(2031, 1, 31, 16, tzinfo=UTC),
            status="completed",
        )
        for idx in [1, 2]:
            block = add_block(
                self.material,
                self.owner.pk,
                kind="gap",
                prompt=f"Gap {idx}",
                skill="Tenses",
                answer_key=["am"],
            )
            work = issue_homework(self.meeting.pk, block)
            with patch.object(timezone, "now", return_value=self.meeting.start + timedelta(hours=idx)):
                attempt = Attempt.objects.create(
                    assignment=work,
                    number=1,
                    answer={"type": "text", "value": "is"},
                    correct=idx == 2,
                    assisted=idx == 1,
                    skill=work.skill,
                )
            WorkGrade.objects.create(attempt=attempt, score=idx * 40)
        stats = self.pupil.get(self.path + "/progress?month=2031-01")
        self.assertEqual(stats.status_code, 200, stats.content)
        report = stats.json()
        self.assertEqual(
            [
                report[k]
                for k in [
                    "completed",
                    "missed",
                    "minutes",
                    "homework",
                    "attempts",
                    "independent_correct",
                    "average_score",
                ]
            ],
            [1, 1, 60, 2, 2, 1, 60],
        )
        self.assertEqual(len(report["comparisons"]), 1)

    def test_manual_answers_are_not_automatic_errors(self) -> None:
        for i, status in enumerate(["cancelled", "planned"], start=1):
            Lesson.objects.create(
                student=self.student,
                material=self.material,
                start=self.meeting.start + timedelta(days=i),
                status=status,
            )
        for i, status in enumerate(["submitted", "incorrect", "draft", "correct"]):
            block = add_block(
                self.material, self.owner.pk, kind="gap", prompt=f"Item {i}", answer_key=["am"]
            )
            work = issue_homework(self.meeting.pk, block)
            work.status = status
            work.save()
            if status == "draft":
                continue
            with patch.object(timezone, "now", return_value=self.meeting.start + timedelta(hours=i)):
                Attempt.objects.create(
                    assignment=work,
                    number=1,
                    answer={"type": "text", "value": "am"},
                    correct=None if status == "submitted" else status == "correct",
                )
        for client in (self.pupil, self.client):
            data = client.get(self.path + "/progress?month=2031-01").json()
            self.assertEqual([data[k] for k in ("planned", "completed", "cancelled")], [1, 1, 1])
            self.assertEqual([data[k] for k in ("attempts", "checked", "correct")], [3, 2, 1])
            self.assertEqual(
                [
                    data[k]
                    for k in (
                        "homework",
                        "finished",
                        "homework_pending",
                        "homework_submitted",
                        "homework_revision",
                    )
                ],
                [4, 1, 1, 1, 1],
            )

    def test_progress_history_is_month_scoped_and_rechecks_visibility(self) -> None:
        block = add_block(
            self.material,
            self.owner.pk,
            kind="gap",
            prompt="I ___",
            skill="Tenses",
            answer_key=["private-key"],
            hint="private-hint",
        )
        work = issue_homework(self.meeting.pk, block)
        for i in range(3):
            with patch.object(
                timezone, "now", return_value=self.meeting.start + timedelta(minutes=i - 1)
            ):
                Attempt.objects.create(
                    assignment=work,
                    number=i + 1,
                    skill="Tenses",
                    answer={"type": "text", "value": f"attempt-{i}"},
                    correct=i != 1,
                    assisted=i == 1,
                )
        WorkGrade.objects.create(attempt=Attempt.objects.latest("pk"), score=82)
        url = self.path + "/progress"
        endpoint = url + "/attempts"
        params: dict[str, str | int] = {"month": "2031-01", "limit": 1}
        for client in (self.pupil, self.client):
            row = client.get(url, {"month": "2031-01"}).json()["skills"][0]
            self.assertEqual(
                row,
                {
                    "skill": "Tenses",
                    "attempts": 0,
                    "correct": 0,
                    "assisted": 1,
                    "previous_attempts": 1,
                    "previous_correct": 1,
                },
            )
            first = client.get(endpoint, params)
            self.assertNotContains(first, "private-")
            detail = first.json()["items"][0]
            self.assertIs(detail["can_grade"], client is self.client)
            self.assertEqual(
                (detail["mode"], detail["grade"]["score"], detail["assets"]), ("homework", 82, [])
            )
            self.assertEqual(first.json()["items"][0]["answer"]["value"], "attempt-2")
            second = client.get(endpoint, {**params, "cursor": first.json()["next_cursor"]})
            self.assertEqual(second.json()["items"][0]["answer"]["value"], "attempt-1")
            self.assertIsNone(second.json()["next_cursor"])
        for role in ["other", "support"]:
            user = User.objects.create_user(username=role)
            if role == "other":
                Student.objects.create(name="Other", user=user)
            else:
                SupportAdmin.objects.create(user=user)
            client = Client()
            client.force_login(user)
            self.assertEqual(client.get(endpoint, params).status_code, 404 if role == "other" else 403)
        block.visible = False
        block.save()
        self.assertEqual(self.pupil.get(endpoint, params).json()["items"], [])
        self.assertEqual(self.pupil.get(url, {"month": "2031-01"}).json()["skills"], [])

    def test_save_whole_visible_revision_without_serializing_answer_key(self) -> None:
        block = add_block(
            self.material,
            self.owner.pk,
            kind="gap",
            prompt="word " * 120,
            answer_key=["internal answer"],
            visible=True,
        )
        payload = {"student_id": self.student.pk, "block_revision_id": block.current_revision_id}
        item = self.send(self.pupil, ROOT + "/bookmarks", payload)
        own = self.pupil.get(self.path + "/bookmarks")
        assert block.current_revision is not None
        self.assertEqual(own.json()["items"][0]["fragment"], block.current_revision.prompt)
        self.assertNotIn("internal answer", own.content.decode())
        self.assertFalse(self.client.get(self.path + "/bookmarks").json()["items"])
        block.visible = False
        block.save()
        self.assertEqual(self.pupil.get(self.path + "/bookmarks").json()["items"], [item])
        self.send(self.pupil, ROOT + "/bookmarks", payload, 404)

    def test_imported_whole_block_bookmark_uses_visible_source_and_fresh_consent(self) -> None:
        block = add_block(
            self.material,
            self.owner.pk,
            kind="gap",
            prompt="Read the whole question",
            answer_key=["private key"],
            visible=True,
        )
        item = Bookmark.objects.create(
            owner=self.user,
            student=self.student,
            block_revision=block.current_revision,
            fragment="",
            shared_with=self.owner,
            shared_digest=b"0" * 32,
        )
        listing = self.path + "/bookmarks"
        own = self.pupil.get(listing)
        self.assertEqual(own.json()["items"][0]["fragment"], "Read the whole question")
        self.assertFalse(own.json()["items"][0]["shared"])
        self.assertNotIn("private key", own.content.decode())
        self.assertFalse(self.client.get(listing).json()["items"])
        self.send(
            self.pupil,
            f"{ROOT}/bookmarks/{item.pk}",
            {"expected_version": 0, "shared": True, "recipient_id": self.owner.pk},
            200,
            "patch",
        )
        self.assertEqual(
            self.client.get(listing).json()["items"][0]["fragment"], "Read the whole question"
        )
        block.visible = False
        block.save()
        self.assertEqual(self.pupil.get(listing).json()["items"], [{"id": item.pk, "version": 1}])
        self.assertFalse(self.client.get(listing).json()["items"])

    def test_oral_mistake_repeated_only_in_later_planned_lesson(self) -> None:
        data = {
            "student_id": self.student.pk,
            "material_id": self.material.pk,
            "manual_answer": "said",
            "skill": "Past",
            "due": "2031-01-03",
        }
        self.send(self.pupil, ROOT + "/mistakes", data, 403)
        item = self.send(self.client, ROOT + "/mistakes", data)
        target = create_material(self.student.pk, "Revision")
        meeting = Lesson.objects.create(
            student=self.student, material=target, start=self.meeting.start + timedelta(days=1)
        )
        spec = {
            "lesson_id": meeting.pk,
            "lesson_version": 0,
            "material_id": target.pk,
            "material_version": 0,
            "expected_version": 0,
            "kind": "gap",
            "prompt": "I ___",
            "answer_key": ["said"],
        }
        path = f"{ROOT}/mistakes/{item['id']}/warmups"
        self.send(self.client, path, spec, 409)
        self.assertFalse(MistakeWarmup.objects.exists())
        meeting.start += timedelta(days=1)
        meeting.save()
        self.send(
            self.client,
            path,
            {key: value for key, value in spec.items() if key not in {"kind", "prompt", "answer_key"}}
            | {"from_adaptation": True, "branch_version": 0},
            409,
        )
        block = self.send(self.client, path, spec)
        self.assertFalse(Block.objects.get(pk=block["id"]).visible)
        self.assertEqual(Mistake.objects.get().version, 1)
        self.assertEqual(self.pupil.get(self.path + "/mistakes").status_code, 403)

    def test_inactive_meetings_do_not_block_new_warmups(self) -> None:
        mistake = Mistake.objects.create(
            student=self.student, material=self.material, manual_answer="go"
        )
        path = f"{ROOT}/mistakes/{mistake.pk}/warmups"
        previous = None
        for offset, state in enumerate(("cancelled", "missed", "trash", "completed", "planned")):
            target = create_material(self.student.pk, "Revision")
            meeting = Lesson.objects.create(
                student=self.student,
                material=target,
                start=self.meeting.start + timedelta(days=offset + 1),
            )
            data = {
                "lesson_id": meeting.pk,
                "lesson_version": 0,
                "material_id": target.pk,
                "material_version": 0,
                "expected_version": offset,
                "kind": "gap",
                "prompt": f"Day {offset} ___",
                "answer_key": ["went"],
            }
            if previous:
                self.send(self.client, path, data, 409)
                previous.save()
            self.send(self.client, path, data)
            if state == "trash":
                meeting.deleted_at = timezone.now()
            else:
                meeting.status = state
            previous = meeting
        self.assertEqual(mistake.warmups.count(), 5)
        journal = self.client.get(self.path + "/mistakes").json()["items"][0]
        self.assertTrue(journal["created_at"])
        links = journal["recent_warmups"]
        self.assertEqual(len(links), 2)
        self.assertEqual(links[0]["lesson_id"], meeting.pk)
        self.assertEqual(links[0]["block_id"], mistake.warmups.latest("pk").block_id)
        self.assertNotIn("answer_key", links[0])
