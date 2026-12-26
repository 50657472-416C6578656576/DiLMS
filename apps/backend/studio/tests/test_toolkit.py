import io
import json
import tempfile
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from django.contrib.auth.models import User
from django.contrib.sessions.models import Session
from django.core.files.storage import default_storage
from django.core.files.uploadedfile import SimpleUploadedFile
from django.db import IntegrityError
from django.test import Client, TestCase, override_settings
from django.utils import timezone
from PIL import Image

from studio.models import Attempt, Block, HomeworkFile, Student, Studio, SupportAdmin
from studio.queries import accessible

from .test_library import lesson_ref
from .test_vocabulary import lesson
from .test_voice import wav

TABLE = {
    "kind": "table",
    "prompt": "Timetable",
    "choices": ['["Stop","Time"]', '["Station","10:00"]', '["Park",""]'],
}
MATCH = {
    "kind": "match",
    "prompt": "Match the words",
    "choices": ["cat", "dog"],
    "accepted": ["кошка", "собака"],
}
LISTENING = {
    "kind": "listening",
    "prompt": "Listen twice",
    "choices": ["Who?", "Where?"],
    "accepted": ["Mary|Marie", "King’s Cross"],
}
SHEET = ("worksheet.pdf", b"%PDF-1.7\nSheet")
ANSWER = ("answer.pdf", b"%PDF-1.7\nAnswer")


def picture(fmt):
    stream = io.BytesIO()
    Image.new("RGB", (4, 3)).save(stream, format=fmt)
    return stream.getvalue()


class Classroom(TestCase):
    def setUp(self):
        media = self.enterContext(tempfile.TemporaryDirectory())
        self.enterContext(override_settings(MEDIA_ROOT=media))
        self.media = Path(media)
        teacher, pupil, other, admin = [
            User.objects.create_user(username=name) for name in ("teacher", "pupil", "other", "admin")
        ]
        Studio.objects.create(owner=teacher, name="Test", teacher="Tutor", timezone="UTC")
        SupportAdmin.objects.create(user=admin)
        self.pupil, self.other, self.admin = Client(), Client(), Client()
        for client, user in (
            (self.client, teacher),
            (self.pupil, pupil),
            (self.other, other),
            (self.admin, admin),
        ):
            client.force_login(user)
        self.lesson, self.foreign = [
            lesson(Student.objects.create(user=user, name=user.username, timezone="UTC"))
            for user in (pupil, other)
        ]
        self.room = f"/api/room/{self.lesson.pk}/"
        self.preview = f"/api/preview/{self.lesson.pk}/"

    def post(self, client, url, data, status=200, *, multipart=False):
        options = {} if multipart else {"content_type": "application/json"}
        response = client.post(url, data, **options)
        self.assertEqual(response.status_code, status, response.content)
        if status != 200:
            self.assertEqual(set(response.json()), {"error"})
        return response.json()

    def act(self, action, data, status=200, *, client=None, audio=None, files=None):
        if client is None:
            client = self.pupil if action in ("save", "submit") else self.client
        if audio is not None:
            data = {k: v if isinstance(v, str) else json.dumps(v) for k, v in data.items()}
            data["file"] = SimpleUploadedFile("private.wav", audio, "audio/wav")
        if files is not None:
            data = {
                "payload": json.dumps(data),
                "attachments": [SimpleUploadedFile(name, body) for name, body in files],
            }
        result = self.post(
            client,
            self.room + action + "/",
            data,
            status,
            multipart=files is not None or audio is not None,
        )
        if status == 200:
            return result["blocks"]

    def add(self, fields, **options):
        data = {"material_id": self.lesson.material_id, "visible": True} | fields
        rows = self.act("block", data, **options)
        if rows:
            return rows[-1]

    def stored(self):
        return {str(p.relative_to(self.media)) for p in self.media.rglob("*") if p.is_file()}

    def check_access(self, *urls):
        with patch("studio.attachments.default_storage.open") as read:
            for client, status in ((self.other, 404), (self.admin, 404), (Client(), 401)):
                self.assertEqual(client.get(self.room).status_code, status)
                for url in urls:
                    self.assertEqual(client.get(url, HTTP_RANGE="bytes=0-1").status_code, status)
                    self.assertEqual(client.head(url).status_code, status)
            for obj, field, value in (
                (self.lesson.student, "archived", True),
                (self.lesson.material, "published", False),
                (self.lesson, "deleted_at", timezone.now()),
            ):
                old = getattr(obj, field)
                setattr(obj, field, value)
                obj.save(update_fields=[field])
                for url in urls:
                    self.assertEqual(self.pupil.get(url).status_code, 404)
                    if field == "deleted_at":
                        self.assertEqual(self.client.head(url).status_code, 404)
                setattr(obj, field, old)
                obj.save(update_fields=[field])
            read.assert_not_called()
        for url in urls:
            for client in (self.client, self.pupil):
                response = client.head(url)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response.content, b"")
                self.assertGreater(int(response["Content-Length"]), 0)


class Formats(Classroom):
    def test_table_is_visible_read_only_material(self):
        row = self.add(TABLE | {"visible": False})
        self.assertEqual(self.pupil.get(self.room).json()["blocks"], [])
        target = {"id": row["id"], "version": 0}
        self.act("reveal", target | {"visible": True})
        for client, path in ((self.pupil, self.room), (self.client, self.preview)):
            (table,) = client.get(path).json()["blocks"]
            self.assertEqual({key: table[key] for key in TABLE}, TABLE)
            self.assertNotIn("accepted", table)
        self.act("assign", target, 400)
        self.act("save", target | {"value": "new"}, 400)
        self.act("submit", target | {"request_id": "first"}, 400)
        self.assertFalse(Attempt.objects.exists())

    def test_invalid_rows_and_recordings_leave_no_blocks_or_files(self):
        for choices in (
            TABLE["choices"][:1],
            ['["A",""]', '["1","2"]'],
            ['["A","B"]', '["1","2","3"]'],
            ['["A","B"]', '[" ",""]'],
            ['["A","B"]', "not JSON"],
        ):
            self.add(TABLE | {"choices": choices}, status=400)
        for changes in (
            {"choices": ["cat", "cat"]},
            {"accepted": ["same", "same"]},
            {"choices": ["cat", "dog", "other", "other"]},
            {"accepted": ["one"]},
        ):
            self.add(MATCH | changes, status=400)
        self.add(LISTENING, status=400)
        for audio in (b"bad", wav(rate=44100), wav(channels=2), wav()[:-2]):
            self.add(LISTENING, audio=audio, status=400)
        for changes in ({"accepted": ["one"]}, {"accepted": ["a| ", "b"]}, {"kind": "match"}):
            self.add(LISTENING | changes, audio=wav(), status=400)
        self.assertFalse(Block.objects.exists())
        self.assertFalse(self.stored())

    def test_independent_question_includes_instructions_but_not_submitted_files(self):
        block = self.add(MATCH)
        pk = block["id"]
        (task,) = self.act("assign", {"id": pk, "version": 0}, files=[SHEET])
        self.act("save", {"id": pk, "version": 1, "value": json.dumps(MATCH["accepted"])})
        (result,) = self.act("submit", {"id": pk, "version": 2, "request_id": "answer"}, files=[ANSWER])
        (response,) = result["attempts"][0]["attachments"]
        question = self.pupil.get(f"/api/independent/{self.lesson.student_id}/question/{pk}/").json()
        self.assertEqual(question["attachments"], task["attachments"])
        self.assertNotIn(response["url"], str(question))
        self.assertNotIn(response["name"], str(question))
        self.assertNotIn("accepted", question)

    def test_partial_drafts_full_checks_and_independent_practice(self):
        base = f"/api/independent/{self.lesson.student_id}/"
        self.add(TABLE)
        pairs = self.add(MATCH)
        audio = self.add(LISTENING, audio=wav())
        self.assertEqual(pairs["choices"][:2], MATCH["choices"])
        self.assertCountEqual(pairs["choices"][2:], MATCH["accepted"])
        self.assertEqual(audio["accepted"], LISTENING["accepted"])
        for client, path in ((self.pupil, self.room), (self.client, self.preview)):
            response = client.get(path)
            self.assertNotContains(response, "Mary")
            for row in response.json()["blocks"]:
                self.assertNotIn("accepted", row)
        self.assertEqual(self.post(self.pupil, base + "start/", {"skill": None}), {"ids": []})
        for block, correct, wrong in (
            (pairs, MATCH["accepted"], MATCH["accepted"][::-1]),
            (audio, ["  MARIE  ", "king's   CROSS"], ["Someone", "Park"]),
        ):
            pk = block["id"]
            target = {"id": pk, "version": 0}
            partial = json.dumps([correct[0], ""])
            invalid = [json.dumps(["one"]), "{}", "bad"]
            if block is pairs:
                invalid += [json.dumps([correct[0]] * 2), json.dumps(["unknown", ""])]
            for value in invalid:
                self.act("save", target | {"value": value}, 400)
            self.act("save", target | {"value": partial})
            rows = self.pupil.get(self.room).json()["blocks"]
            draft = next(row for row in rows if row["id"] == pk)
            self.assertEqual(
                (draft["value"], draft["status"], draft["attempts"]), (partial, "draft", [])
            )
            self.act("submit", {"id": pk, "version": 1, "request_id": "partial"}, 400)
            for version, parts, expected in ((1, wrong, "incorrect"), (3, correct, "correct")):
                self.act("save", {"id": pk, "version": version, "value": json.dumps(parts)})
                rows = self.act("submit", {"id": pk, "version": version + 1, "request_id": expected})
                result = next(row for row in rows if row["id"] == pk)
                self.assertEqual(result["status"], expected)
                self.assertEqual(result["attempts"][-1]["receipt"], expected)
                self.assertNotIn("accepted", result)
            url = f"{base}question/{pk}/"
            for client, status in ((self.client, 403), (self.other, 404), (self.admin, 404)):
                self.assertEqual(client.get(url).status_code, status)
            question = self.pupil.get(url).json()
            self.assertEqual(question["choices"], block["choices"])
            self.assertNotIn("accepted", question)
            self.assertNotIn("Mary", str(question))
            if block is audio:
                self.assertEqual(self.pupil.get(question["file"]).content, wav())
            for parts, expected in ((wrong, False), (correct, True)):
                data = {
                    "id": pk,
                    "revision": question["revision"],
                    "request_id": str(uuid4()),
                    "assisted": False,
                    "value": json.dumps(parts),
                }
                self.assertEqual(self.post(self.pupil, base + "answer/", data), {"correct": expected})
            self.assertEqual(Block.objects.get(pk=pk).version, 5)
            self.assertEqual(Attempt.objects.filter(block_id=pk).count(), 2)
        ids = self.post(self.pupil, base + "start/", {"skill": None})["ids"]
        self.assertCountEqual(ids, [pairs["id"], audio["id"]])

    def test_library_confirms_exact_table_and_matching_options_but_no_recording(self):
        proposal = {
            "category": "lesson",
            "title": "Mixed",
            "level": "A1",
            "tags": [],
            "folder": "",
            "reviewed": True,
            "blocks": [TABLE, MATCH],
            "request_id": str(uuid4()),
        }
        save = "/api/library/save/"
        self.post(self.client, save, proposal | {"blocks": [LISTENING]}, 400)
        item = self.post(self.client, save, proposal)
        path = f"/api/library/{item['id']}/"
        confirmed = self.client.get(path).json()["blocks"]
        self.assertEqual(confirmed[0]["choices"], TABLE["choices"])
        self.assertCountEqual(confirmed[1]["choices"][2:], MATCH["accepted"])
        self.assertEqual(confirmed[1]["accepted"], MATCH["accepted"])
        self.assertEqual(self.client.get(path).json()["blocks"], confirmed)
        data = lesson_ref(self.lesson) | {
            "source": item | {"indices": [0, 1]},
            "confirmed": confirmed,
            "request_id": str(uuid4()),
        }
        self.assertEqual(self.post(self.client, "/api/library/apply/", data), {"created": 2})
        self.assertEqual(self.pupil.get(self.room).json()["blocks"], [])
        for block, fields in zip(Block.objects.all(), confirmed, strict=True):
            self.assertEqual({key: getattr(block, key) for key in fields}, fields)
        recording = self.add(LISTENING, audio=wav())
        data["source"] = lesson_ref(self.lesson) | {"indices": [recording["id"]]}
        data["request_id"] = str(uuid4())
        self.post(self.client, "/api/library/apply/", data, 400)

    def test_listening_ranges_history_and_revoked_access(self):
        for client, status in ((self.pupil, 403), (self.other, 404), (self.admin, 404)):
            self.add(LISTENING, client=client, audio=wav(), status=status)
        first = self.add(LISTENING, audio=wav())
        url = first["file"]
        self.assertEqual(first["filename"], "listening.wav")
        block = Block.objects.get()
        for secret in ("private.wav", block.file.name, block.file_sha256):
            self.assertNotIn(secret, str(first))
        head = self.pupil.head(url)
        self.assertEqual((head["Accept-Ranges"], head["Content-Length"]), ("bytes", str(len(wav()))))
        excerpt = self.pupil.get(url, HTTP_RANGE="bytes=4-15")
        self.assertEqual(excerpt.status_code, 206)
        self.assertEqual(excerpt.content, wav()[4:16])
        self.assertEqual(excerpt["Content-Range"], f"bytes 4-15/{len(wav())}")
        self.assertEqual(excerpt["Content-Type"], "audio/wav")
        self.assertIn("no-store", excerpt["Cache-Control"])
        self.assertEqual(self.pupil.get(url, HTTP_RANGE="bytes=6-1").status_code, 416)
        revision = LISTENING | {"previous_visible": True, "id": first["id"], "version": 0}
        (second,) = self.act("revise", revision | {"prompt": "Who spoke?"})
        self.assertEqual(self.pupil.get(second["file"]).content, wav())
        self.act("revise", revision, 404, audio=wav(1800))
        self.assertEqual(self.stored(), {block.file.name})
        revision.update(id=second["id"], version=1)
        (third,) = self.act("revise", revision, audio=wav(1900))
        self.assertEqual(len(self.stored()), 2)
        self.assertEqual(self.pupil.get(third["file"]).content, wav(1900))
        for client, path in ((self.pupil, self.room), (self.client, self.preview)):
            (current,) = client.get(path).json()["blocks"]
            self.assertNotIn("Mary", str(current))
            self.assertEqual([old["file"] for old in current["history"]], [second["file"], url])
            for old in current["history"]:
                self.assertNotIn("accepted", old)
                self.assertEqual(client.get(old["file"]).content, wav())
        self.check_access(url, second["file"], third["file"])
        self.act("reveal", {"id": third["id"], "visible": False})
        for path in (url, second["file"], third["file"]):
            self.assertEqual(self.pupil.get(path).status_code, 404)
        self.assertEqual(self.client.get(url).content, wav())
        Path(block.file.path).write_bytes(wav(2000))
        self.assertEqual(self.client.get(url, HTTP_RANGE="bytes=0-1").status_code, 503)


class HomeworkUploads(Classroom):
    def setUp(self):
        super().setUp()
        row = self.add({"kind": "open", "prompt": "Describe your trip"})
        self.target = {"id": row["id"], "version": 0}
        self.submit = {"id": row["id"], "version": 1, "request_id": "first"}

    def download(self, client, item, upload):
        name, body = upload
        self.assertEqual(item, {"name": name, "size": len(body), "url": item["url"]})
        response = client.get(item["url"])
        self.assertEqual(response.status_code, 200)
        self.assertIn("attachment", response["Content-Disposition"])
        self.assertIn("sandbox", response["Content-Security-Policy"])
        self.assertIn("no-store", response["Cache-Control"])
        self.assertEqual(response["X-Content-Type-Options"], "nosniff")
        self.assertEqual(response["Content-Type"], "application/octet-stream")
        self.assertEqual(response["Content-Length"], str(len(body)))
        self.assertEqual(response.content, body)

    def test_submit_with_files_only_retry_conflict_and_history_after_correction(self):
        (task,) = self.act("assign", self.target, files=[SHEET])
        self.act("assign", self.target, 409, files=[SHEET])
        self.act("submit", self.submit, 400)
        with patch("studio.practice.notify") as notify:
            (result,) = self.act("submit", self.submit, files=[ANSWER])
            self.assertEqual(self.act("submit", self.submit, files=[ANSWER]), [result])
            for files in (None, [("renamed.pdf", ANSWER[1])], [(ANSWER[0], SHEET[1])]):
                self.act("submit", self.submit, 409, files=files)
            self.act("submit", self.submit | {"request_id": "late"}, 409, files=[ANSWER])
            notify.assert_called_once_with(self.lesson.pk)
        self.assertEqual((result["status"], result["value"], result["version"]), ("submitted", "", 2))
        (attempt,) = result["attempts"]
        self.assertIsNone(attempt["correct"])
        self.assertEqual(attempt["receipt"], self.submit["request_id"])
        self.assertNotContains(self.client.get(self.room), '"receipt"')
        self.assertNotContains(self.client.get(self.preview), '"receipt"')
        self.assertEqual(result["attachments"], task["attachments"])
        self.assertEqual(Attempt.objects.count(), 1)
        self.assertEqual(HomeworkFile.objects.count(), 2)
        month = attempt["created"][:7]
        url = f"/api/progress/{self.lesson.student_id}/{month}/"
        for client in (self.pupil, self.client):
            (row,) = client.get(url).json()["answers"]
            self.assertEqual(row["attachments"], attempt["attachments"])
            self.assertNotIn(SHEET[0], str(row))
            self.assertEqual(row["value"], "Ответ в приложенных файлах")
        for client in (self.admin, self.other):
            self.assertEqual(client.get(url).status_code, 404)
        self.assertEqual(self.stored(), set(HomeworkFile.objects.values_list("file", flat=True)))
        self.act("feedback", self.target | {"version": 2, "redo": True, "comment": "Try again"})
        self.act("save", self.target | {"version": 3, "value": "Private text"})
        for path in (self.room, self.preview):
            self.assertNotContains(self.client.get(path), "Private text")
        retry = self.target | {"version": 4, "request_id": "second"}
        extra = ("map.png", picture("PNG"))
        self.act("submit", retry, files=[extra])
        revision = self.target | {
            "version": 5,
            "kind": "open",
            "prompt": "Tell me more",
            "previous_visible": True,
        }
        self.act("revise", revision)
        for client, path in (
            (self.client, self.room),
            (self.pupil, self.room),
            (self.client, self.preview),
        ):
            (current,) = client.get(path).json()["blocks"]
            self.assertEqual(current["attempts"], [])
            (old,) = current["history"]
            self.assertEqual(old["attachments"], task["attachments"])
            first, second = old["attempts"]
            self.assertEqual(first["comment"], "Try again")
            self.assertEqual(second["value"], "Private text")
            for owner, upload in ((old, SHEET), (current, SHEET), (first, ANSWER), (second, extra)):
                (entry,) = owner["attachments"]
                self.download(client, entry, upload)
            for item in HomeworkFile.objects.all():
                self.assertNotIn(item.file.name, str(current))
                self.assertNotIn(item.sha256, str(current))
        self.assertEqual(len(self.stored()), 3)
        urls = [row["attachments"][0]["url"] for row in (current, old, first, second)]
        self.check_access(*urls)
        for field, value in (("visible", False), ("archived", True)):
            Block.objects.filter(pk=current["id"]).update(**{field: value})
            for url in urls:
                self.assertEqual(self.pupil.get(url).status_code, 404)
            Block.objects.filter(pk=current["id"]).update(**{field: not value})

    def test_five_files_and_total_limit_inclusive(self):
        images = [
            ("map.PNG", picture("PNG")),
            ("photo.jpg", picture("JPEG")),
            ("photo.jpeg", picture("JPEG")),
            ("plan.webp", picture("WEBP")),
        ]
        limit = 10 * 1024 * 1024
        size = limit - sum(len(body) for _, body in images)
        pdf = SHEET[1].ljust(size, b" ")
        self.act("assign", self.target, 400, files=[SHEET] * 6)
        self.act("assign", self.target, 400, files=[(SHEET[0], pdf + b"x"), *images])
        self.assertFalse(self.stored())
        files = [(SHEET[0], pdf), *images]
        (row,) = self.act("assign", self.target, files=files)
        self.assertEqual(sum(f["size"] for f in row["attachments"]), limit)
        for item, upload in zip(row["attachments"], files, strict=True):
            self.download(self.pupil, item, upload)
        self.act("submit", self.submit, 400, files=[ANSWER] * 6)
        self.act("submit", self.submit, 400, files=[(ANSWER[0], pdf + b"x"), *images])
        self.assertEqual(len(self.stored()), 5)
        self.assertFalse(Attempt.objects.exists())

    def test_bad_content_or_payload_rejected_before_upload(self):
        with patch("studio.attachments.default_storage.save") as save:
            for bad in (
                ("empty.pdf", b""),
                ("bad.pdf", b"plain text"),
                ("script.html", SHEET[1]),
                ("fake.png", SHEET[1]),
                ("wrong.jpeg", picture("PNG")),
            ):
                self.act("assign", self.target, 400, files=[SHEET, bad])
            valid = json.dumps(self.target)
            for payload in ("not JSON", "[]", "[" * 5000 + "]" * 5000, [valid, valid]):
                form = {"payload": payload, "attachments": SimpleUploadedFile(*SHEET)}
                self.post(self.client, self.room + "assign/", form, 400, multipart=True)
            self.act("assign", self.target, 400, files=[])
            save.assert_not_called()
        self.assertFalse(Block.objects.get().homework)
        self.assertFalse(HomeworkFile.objects.exists())

    def test_permissions_check_the_role_lesson_and_homework_before_writing(self):
        foreign = Block.objects.create(
            material=self.foreign.material, position=0, kind="open", visible=True, homework=True
        )
        csrf = Client(enforce_csrf_checks=True)
        csrf.force_login(self.lesson.student.user)
        with patch("studio.attachments.default_storage.save") as save:
            for action, denied, data in (
                ("assign", self.pupil, self.target),
                ("submit", self.client, self.submit),
            ):
                for client, status in (
                    (denied, 403),
                    (self.admin, 404),
                    (self.other, 404),
                    (Client(), 401),
                ):
                    self.act(action, data, status, client=client, files=[SHEET])
                self.act(action, data | {"id": foreign.pk}, 404, files=[SHEET])
            self.act("submit", self.submit, 404, files=[ANSWER])
            self.act("assign", self.target)
            self.act("submit", self.submit, 403, client=csrf, files=[ANSWER])
            block = Block.objects.get(pk=self.target["id"])
            for fields in ({"visible": False}, {"archived": True}, {"kind": "voice"}):
                Block.objects.filter(pk=block.pk).update(**fields)
                self.act("submit", self.submit, 404, files=[ANSWER])
                block.save()
            save.assert_not_called()
        self.assertFalse(self.stored())
        self.assertFalse(Attempt.objects.exists())

    def test_attachment_cannot_replace_an_automatic_answer(self):
        row = self.add(MATCH)
        target = {"id": row["id"], "version": 0}
        self.act("assign", target)
        data = self.submit | {"id": row["id"]}
        self.act("submit", data, 400, files=[ANSWER])
        self.assertFalse(self.stored())
        self.act("save", target | {"version": 1, "value": json.dumps(MATCH["accepted"])})
        result = self.act("submit", data | {"version": 2}, files=[ANSWER])[-1]
        self.assertEqual(result["status"], "correct")
        self.assertTrue(result["attempts"][0]["correct"])

    def test_revocation_while_waiting_for_lesson_lock(self):
        def revoke(*args, **kwargs):
            result = accessible(*args, **kwargs)
            Session.objects.filter(pk=self.client.session.session_key).delete()
            return result

        with patch("studio.views.accessible", side_effect=revoke):
            self.act("assign", self.target, 401, files=[SHEET])
        self.assertFalse(self.stored())
        self.assertFalse(Block.objects.get().homework)

    def test_partial_storage_failure_database_rollback_and_session_revocation(self):
        save = default_storage.save

        def fail_second(*args, **kwargs):
            if self.stored():
                raise OSError("private path")
            return save(*args, **kwargs)

        with patch("studio.attachments.default_storage.save", side_effect=fail_second):
            self.act("assign", self.target, 503, files=[SHEET, ANSWER])
        self.assertFalse(self.stored())
        self.assertFalse(Block.objects.get().homework)
        self.act("assign", self.target, files=[SHEET])
        original = self.stored()
        with patch("studio.practice.Attempt.objects.create", side_effect=IntegrityError):
            self.act("submit", self.submit, 409, files=[ANSWER])
        self.assertEqual(self.stored(), original)
        session = self.pupil.session.session_key

        def revoke(*args, **kwargs):
            path = save(*args, **kwargs)
            Session.objects.filter(pk=session).delete()
            return path

        with patch("studio.attachments.default_storage.save", side_effect=revoke):
            self.act("submit", self.submit, 401, files=[ANSWER])
        self.assertEqual(self.stored(), original)
        self.assertEqual(HomeworkFile.objects.count(), 1)
        self.assertFalse(Attempt.objects.exists())

    def test_access_rechecked_after_storage_read_and_integrity_checked(self):
        (task,) = self.act("assign", self.target, files=[SHEET])
        url = task["attachments"][0]["url"]
        read = default_storage.open

        def remove_lesson(*args, **kwargs):
            self.lesson.deleted_at = timezone.now()
            self.lesson.save(update_fields=["deleted_at"])
            return read(*args, **kwargs)

        with patch("studio.attachments.default_storage.open", side_effect=remove_lesson):
            self.assertEqual(self.pupil.get(url).status_code, 404)
        self.lesson.deleted_at = None
        self.lesson.save(update_fields=["deleted_at"])
        with patch("studio.attachments.default_storage.open", side_effect=OSError("private path")):
            self.assertNotContains(self.client.get(url), "private path", status_code=503)
        Path(HomeworkFile.objects.get().file.path).write_bytes(ANSWER[1])
        self.assertEqual(self.pupil.get(url).status_code, 503)
