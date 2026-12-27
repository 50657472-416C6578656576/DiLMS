import hashlib
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from django.apps import apps
from django.contrib.auth.models import User
from django.core.files.storage import default_storage
from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import Client, TestCase, override_settings
from modules.content.public import Block, MaterialNote
from modules.identity.public import Student
from modules.media.public import Asset, StoredObject
from modules.planning.public import Lesson
from modules.practice.public import AnswerDraft, Assignment, Attempt, WorkGrade
from modules.progress.public import Bookmark, MonthlyReport
from modules.vocabulary.public import ReviewAttempt, VocabularyEntry

from transfer.formats import answer, question
from transfer.models import MigrationArchive, MigrationMapping, MigrationRun
from transfer.runner import transfer
from transfer.snapshot import SOURCES, Rejected, load
from transfer.verify import history, summaries, timetable

ROOT = "/api/v2"


class TransferTests(TestCase):
    snapshot: Path

    @classmethod
    def setUpClass(cls) -> None:
        super().setUpClass()
        directory = tempfile.TemporaryDirectory()
        cls.addClassCleanup(directory.cleanup)
        cls.snapshot = Path(directory.name) / "snapshot"
        script = Path(__file__).resolve().parents[3] / "tools" / "export_v1.py"
        result = subprocess.run(
            [sys.executable, "-B", str(script), "--synthetic", "--output", str(cls.snapshot)],
            capture_output=True,
            check=True,
            text=True,
            timeout=90,
        )
        if json.loads(result.stdout)["tables"] != 38:
            raise AssertionError("Unexpected V1 schema")

    def setUp(self) -> None:
        self.directory = tempfile.TemporaryDirectory()
        self.addCleanup(self.directory.cleanup)
        self.media = Path(self.directory.name) / "target"
        settings = self.settings(
            MEDIA_ROOT=self.media,
            STORAGES={
                "default": {"BACKEND": "django.core.files.storage.FileSystemStorage"},
            },
        )
        settings.enable()
        self.addCleanup(settings.disable)

    def test_repeated_commands_verify_all_sources_without_replaying_work(self) -> None:
        outputs = []
        for name in ("import_v1", "verify_v1", "import_v1"):
            report = io.StringIO()
            call_command(name, str(self.snapshot), stdout=report)
            outputs.append(json.loads(report.getvalue()))
        self.assertEqual(outputs[0], outputs[1])
        self.assertEqual(outputs[0], outputs[2])
        self.assertEqual(outputs[0]["objects"], 2)
        self.assertNotIn("not-for-export", (self.snapshot / "rows.json").read_text())
        handled = set(MigrationMapping.objects.values_list("source_table", flat=True))
        handled.update(MigrationArchive.objects.values_list("source_table", flat=True))
        self.assertEqual(handled, SOURCES)
        self.assertEqual(Attempt.objects.count(), 6)
        self.assertEqual(StoredObject.objects.count(), 2)
        self.assertEqual(Asset.objects.count(), 5)
        for label in (
            "sessions.Session",
            "identity.Invitation",
            "classroom.CallSeat",
            "shared.CommandReceipt",
            "integrations.OAuthCode",
            "integrations.McpConnection",
            "integrations.OpenAITunnel",
        ):
            self.assertFalse(apps.get_model(label)._base_manager.exists())
        self.assertEqual(
            apps.get_model("integrations.TeachingDraft")
            ._base_manager.values_list("state", flat=True)
            .get(author_id=1),
            "applied",
        )
        self.assertFalse(Bookmark.objects.filter(shared_with_id__isnull=False).exists())
        self.assertEqual(WorkGrade.objects.get().score, 95)
        report_row = MonthlyReport.objects.get()
        self.assertEqual(report_row.draft["text"], "private draft")
        assert report_row.published is not None
        self.assertEqual(report_row.published["text"], "published")
        self.assertEqual(Student.objects.create(name="Next").pk, 4)

    def test_admin_proposal_reaches_support_and_teacher_but_not_pupil(self) -> None:
        transfer(load(self.snapshot))
        for name in ("support", "tutor", "learner"):
            browser = Client()
            browser.force_login(User.objects.get(username=name))
            response = browser.get(ROOT + "/drafts")
            if name == "learner":
                self.assertEqual(response.status_code, 403)
                continue
            self.assertEqual(response.status_code, 200)
            self.assertEqual([r["title"] for r in response.json()["items"]], ["Pending proposal"])

    def test_support_proposal_cannot_refer_to_teaching_material(self) -> None:
        source = load(self.snapshot)
        source.tables["TeachingDraft"][-1]["material_id"] = 1
        with self.assertRaisesRegex(Rejected, "support_address"):
            transfer(source)

    def test_only_own_student_can_withdraw_a_v1_phrase(self) -> None:
        transfer(load(self.snapshot))
        for name, status in (("another", 404), ("tutor", 403), ("learner", 200)):
            self.client.force_login(User.objects.get(username=name))
            result = self.client.post(
                ROOT + "/phrase-requests/1/resolutions",
                {"action": "withdraw", "expected_version": 0},
                content_type="application/json",
                headers={"Idempotency-Key": str(uuid4())},
            )
            self.assertEqual(result.status_code, status, result.content)

    def test_v1_phrase_keeps_the_language_direction(self) -> None:
        transfer(load(self.snapshot))
        self.client.force_login(User.objects.get(username="tutor"))
        result = self.client.post(
            ROOT + "/phrase-requests/1/resolutions",
            {
                "action": "answer",
                "expected_version": 0,
                "term": "run",
                "lesson_version": Lesson.objects.get(pk=1).version,
            },
            content_type="application/json",
            headers={"Idempotency-Key": str(uuid4())},
        )
        self.assertEqual(result.status_code, 200, result.content)
        entry = VocabularyEntry.objects.get(pk=result.json()["entry_id"])
        self.assertEqual((entry.term, entry.translation), ("run", "бегать"))

    def test_unknown_provenance_no_synthesized_timestamps_or_meanings(self) -> None:
        transfer(load(self.snapshot))
        self.assertTrue(Student.objects.filter(archived=True, archived_at=None, legacy=True).exists())
        self.assertTrue(Block.objects.filter(archived=True, archived_at=None).exists())
        self.assertTrue(MaterialNote.objects.filter(field="revision", body="", updated_at=None).exists())
        self.assertFalse(Lesson.objects.filter(class_until__isnull=False).exists())
        self.assertEqual(Lesson.objects.get(pk=1).epoch, 4)
        self.assertTrue(Lesson.objects.filter(pk=3, deleted_at__isnull=False).exists())
        self.assertFalse(Assignment.objects.exclude(lesson=None).exists())
        self.assertEqual(Assignment.objects.filter(block_id=2).count(), 3)
        self.assertEqual(Assignment.objects.filter(block_id=2, retired_at=None).get().mode, "homework")
        self.assertFalse(Assignment.objects.get(block_revision_id=1).released)
        self.assertFalse(Assignment.objects.get(block_id=2, retired_at=None).hint_released)
        self.assertFalse(AnswerDraft.objects.filter(assignment__block_id=2, step=0).exists())
        self.assertEqual(AnswerDraft.objects.get(assignment__block_id=5).answer["value"], [1, 3])
        self.assertTrue(
            apps.get_model("classroom.ChatMessage")
            ._base_manager.filter(epoch=None, body=None, deleted_at=None, legacy=True)
            .exists()
        )
        self.assertTrue(
            apps.get_model("classroom.BoardAction")
            ._base_manager.filter(kind="undo", epoch=None, legacy=True, undo_of_id=2)
            .exists()
        )
        old = ReviewAttempt.objects.get(alternative=True)
        self.assertEqual(old.mode, "context")
        self.assertIsNone(old.example_id)
        self.assertIsNone(old.review_schedule.term)
        self.assertIsNone(old.review_schedule.stage)
        self.assertIsNone(old.review_schedule.due_on)
        self.assertTrue(old.review_schedule.legacy)

    def test_long_legacy_adaptive_question_can_be_opened_in_the_room(self) -> None:
        source = load(self.snapshot)
        prompt = "x" * 15996 + " ___"
        source.tables["Adaptation"][0]["steps"][0]["prompt"] = prompt
        transfer(source)
        for name in ("tutor", "learner"):
            self.client.force_login(User.objects.get(username=name))
            response = self.client.get(ROOT + "/lessons/1/room")
            self.assertEqual(response.status_code, 200)
            if name == "tutor":
                self.assertIn(prompt, response.content.decode())

    def test_role_scoped_room_and_private_files_after_transfer(self) -> None:
        transfer(load(self.snapshot))
        image = Asset.objects.get(block_revision_id=3)
        for name, expected in [
            ("tutor", 200),
            ("learner", 200),
            ("another", 404),
            ("support", 403),
            ("", 401),
        ]:
            browser = Client()
            if name:
                browser.force_login(User.objects.get(username=name))
            response = browser.get(ROOT + "/lessons/1/room")
            self.assertEqual(response.status_code, expected, response.content)
            if name == "learner":
                self.assertNotIn("private_note", response.content.decode())
                self.assertNotIn("answer_key", response.content.decode())
            self.assertEqual(browser.get(ROOT + f"/assets/{image.pk}").status_code, expected)
        self.assertTrue(User.objects.get(username="learner").check_password("Synthetic-only-411"))

    def test_tampering_and_source_drift_stop_before_continuing(self) -> None:
        clone = Path(self.directory.name) / "copy"
        shutil.copytree(self.snapshot, clone)
        (clone / "rows.json").write_text("{}")
        with self.assertRaisesRegex(Rejected, "snapshot_digest"):
            load(clone)
        (clone / "rows.json").write_bytes((self.snapshot / "rows.json").read_bytes())
        next((clone / "media").iterdir()).write_bytes(b"corrupt")
        with self.assertRaisesRegex(Rejected, "media_size"):
            load(clone)
        source = load(self.snapshot)
        transfer(source)
        source.signature = "changed"
        with self.assertRaisesRegex(Rejected, "different_snapshot"):
            transfer(source)
        Student.objects.filter(pk=1).update(name="New write")
        with self.assertRaisesRegex(Rejected, "target_changed"):
            transfer(load(self.snapshot))

    def test_ambiguous_owner_conflicting_roles_and_cycles_block_import(self) -> None:
        cases: list[tuple[str, int, dict[str, object], str]] = [
            ("User", 1, {"username": "TuTor"}, "login_conflict"),
            ("User", 0, {"password": "unsupported$example"}, "password_recovery_required"),
            ("Lesson", 1, {"student_id": 2}, "material_owner"),
            ("SupportAdmin", 0, {"user_id": 1}, "role_conflict"),
            ("Block", 1, {"superseded_by_id": 1}, "invalid_revision_chain"),
            ("Lesson", 1, {"start": "2027-02-09T07:15:00Z"}, "overlapping_slots"),
        ]
        for table, index, patches, code in cases:
            with self.subTest(code=code):
                source = load(self.snapshot)
                source.tables[table][index].update(patches)
                with self.assertRaisesRegex(Rejected, code):
                    transfer(source)
                self.assertFalse(User.objects.exists())
                self.assertFalse(MigrationRun.objects.exists())

    def test_only_exact_report_edition_and_recipient_keep_the_read_mark(self) -> None:
        source = load(self.snapshot)
        identity = ("report", 1, "2027-02-09T07:00:00+00:00", [("month", "2027-02")])
        key = hashlib.sha256(repr(identity).encode()).hexdigest()
        for user in (2, 3):
            source.tables["ReadNotice"].append(
                {"id": user, "user_id": user, "key": key, "when": "2027-02-12T10:00:00+00:00"}
            )
        transfer(source)
        self.assertEqual(MigrationArchive.objects.filter(reason="unmatched_notice").count(), 2)
        self.client.force_login(User.objects.get(pk=2))
        rows = self.client.get(ROOT + "/notifications").json()["items"]
        self.assertTrue(next(event["read"] for event in rows if event["kind"] == "report"))

    def test_late_failure_rolls_back_mappings_files_and_ledger(self) -> None:
        source = load(self.snapshot)
        with patch("transfer.runner.verify", side_effect=Rejected("forced_stop")):
            with self.assertRaisesRegex(Rejected, "forced_stop"):
                transfer(source)
        self.assertFalse(MigrationRun.objects.exists())
        self.assertFalse(MigrationMapping.objects.exists())
        self.assertFalse(StoredObject.objects.exists())
        self.assertFalse(any(path.is_file() for path in self.media.rglob("*")))
        self.assertEqual(transfer(source)["rows"], 65)
        obj = StoredObject.objects.first()
        assert obj is not None
        with default_storage.open(obj.object_key, "wb") as file:
            file.write(b"bad")
        with self.assertRaisesRegex(Rejected, "target_object_mismatch"):
            transfer(source, verify_only=True)

    def test_returned_answer_clear_and_option_occurrences(self) -> None:
        source = load(self.snapshot)
        source.tables["Block"][1].update(status="returned", value="")
        transfer(source)
        draft = AnswerDraft.objects.get(assignment__block_id=2, step=0)
        self.assertEqual(draft.answer, {})
        self.assertEqual(draft.assignment.mode, "homework")
        example = {
            "kind": "match",
            "choices": ["one", "two", "2", "1"],
            "accepted": ["1", "2"],
            "prompt": "Pair",
        }
        self.assertEqual(question(example)["answer_key"], [4, 3])
        self.assertEqual(
            answer(example, '["2","1"]')["value"], [{"left": 1, "right": 3}, {"left": 2, "right": 4}]
        )

    def test_prepared_unpublished_block_and_adaptive_hint(self) -> None:
        source = load(self.snapshot)
        source.tables["Block"][6].update(
            kind="gap", prompt="I ___", accepted=["am"], visible=True, archived=False
        )
        source.tables["Adaptation"][0]["steps"][1]["hint"] = "Helper"
        transfer(source)
        self.assertFalse(Assignment.objects.filter(block_id=7).exists())
        self.assertTrue(Block.objects.filter(pk=7, current_revision_id=7).exists())
        self.assertEqual(
            apps.get_model("practice.Adaptation")._base_manager.get().steps[1]["hint"], "Helper"
        )

    @override_settings(LIVE=True, MAINTENANCE=False)
    def test_operator_must_pin_the_manifest_and_close_writes(self) -> None:
        with self.assertRaisesRegex(CommandError, "maintenance_required"):
            call_command("import_v1", str(self.snapshot))
        with self.settings(MAINTENANCE=True):
            with self.assertRaisesRegex(CommandError, "manifest_digest_required"):
                call_command("import_v1", str(self.snapshot))
            with self.assertRaisesRegex(CommandError, "manifest_digest"):
                call_command("import_v1", str(self.snapshot), manifest_sha256="changed")
            call_command(
                "import_v1",
                str(self.snapshot),
                manifest_sha256=load(self.snapshot).signature,
                stdout=io.StringIO(),
            )
        self.assertTrue(MigrationRun.objects.exists())

    def test_source_comparison_detects_semantic_drift_during_first_import(self) -> None:
        source = load(self.snapshot)
        transfer(source)
        Lesson.objects.filter(pk=1).update(status="missed")
        with self.assertRaisesRegex(Rejected, "meeting_history"):
            timetable(source)
        WorkGrade.objects.update(score=80)
        with self.assertRaisesRegex(Rejected, "grades"):
            history(source)
        source.tables["Attempt"][0]["value"] = "different source answer"
        with self.assertRaisesRegex(Rejected, "attempt_history"):
            history(source)
        MonthlyReport.objects.update(published=None)
        with self.assertRaisesRegex(Rejected, "report_draft"):
            summaries(source)

    def test_long_legacy_links_survive_and_remain_editable(self) -> None:
        source = load(self.snapshot)
        link = "https://example.test/".ljust(2048, "a")
        for table, field in (("Student", "link"), ("Lesson", "link"), ("Studio", "messenger_url")):
            source.tables[table][0][field] = link
        transfer(source)
        self.client.force_login(User.objects.get(username="tutor"))
        for path, field, version in (
            ("/students/1", "call_url", 0),
            ("/lessons/1", "call_url", 2),
            ("/studio", "messenger_url", 0),
        ):
            payload = {"expected_version": version, field: link}
            response = self.client.patch(ROOT + path, payload, content_type="application/json")
            self.assertEqual(response.status_code, 200, response.content)
            self.assertEqual(response.json()[field], link)
            too_long = self.client.patch(
                ROOT + path, payload | {field: link + "a"}, content_type="application/json"
            )
            self.assertEqual(too_long.status_code, 422)

    @override_settings(MAINTENANCE=True)
    def test_return_to_disk_v1_before_opening_v2_and_reimport_fresh_export(self) -> None:
        directory = Path(self.directory.name)
        helper = Path(__file__).resolve().parents[3] / "tools" / "rollback_v1.py"
        run = str(uuid4())

        def export(action: str) -> str:
            output = subprocess.check_output(
                [sys.executable, "-B", str(helper), action, str(directory), run],
                text=True,
                timeout=90,
                env={
                    "V2_ENV": "test",
                    "PATH": os.environ["PATH"],
                    "PYTHONPATH": os.getenv("PYTHONPATH", ""),
                },
            )
            return str(json.loads(output)["manifest_sha256"])

        first = export("create")
        before = directory / "before"
        with self.assertRaisesRegex(CommandError, "manifest_digest_required"):
            call_command("import_v1", str(before))
        with patch("transfer.runner.verify", side_effect=Rejected("forced_stop")):
            with self.assertRaisesRegex(CommandError, "forced_stop"):
                call_command("import_v1", str(before), manifest_sha256=first)
        self.assertFalse(MigrationRun.objects.exists())
        self.assertFalse(User.objects.exists())
        self.assertFalse(any(path.is_file() for path in self.media.rglob("*")))
        self.assertEqual(
            self.client.post(ROOT + "/students", {}, content_type="application/json").status_code, 503
        )
        latest = export("resume")
        after = directory / "after"
        with self.assertRaisesRegex(Rejected, "manifest_digest"):
            load(after, first)
        fresh = load(after, latest)
        self.assertEqual(fresh.objects, load(before, first).objects)
        self.assertEqual(transfer(fresh), transfer(fresh, verify_only=True))
        report = MonthlyReport.objects.get()
        self.assertEqual(report.draft["goals"], "Saved after return to V1")
        assert report.published is not None
        self.assertEqual(report.published["achievements"], "published")
