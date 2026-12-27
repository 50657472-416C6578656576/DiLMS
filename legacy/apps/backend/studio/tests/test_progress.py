from datetime import UTC, date, datetime, timedelta
from uuid import uuid4

from django.contrib.auth.models import User
from django.test import Client, TestCase

from studio.mistake_models import Mistake
from studio.models import (
    Attempt,
    Block,
    Lesson,
    Material,
    Student,
    Studio,
    SupportAdmin,
    VocabularyAttempt,
    VocabularyEntry,
)
from studio.progress_models import WorkGrade


class ProgressTests(TestCase):
    def setUp(self):
        teacher, self.pupil, self.other, self.admin = [
            User.objects.create_user(username=name) for name in ("teacher", "first", "second", "support")
        ]
        Studio.objects.create(owner=teacher, name="Test", teacher="Teacher", timezone="UTC")
        SupportAdmin.objects.create(user=self.admin)
        self.student, self.another = [
            Student.objects.create(user=user, name=user.username, timezone="Asia/Shanghai")
            for user in (self.pupil, self.other)
        ]
        self.client.force_login(teacher)
        self.learner = Client()
        self.learner.force_login(self.pupil)
        self.start = datetime(2034, 12, 31, 16, tzinfo=UTC)
        self.lesson = self.meeting()
        self.path = f"/api/progress/{self.student.pk}/2035-01/"

    def meeting(self, status="completed", *, published=True, start=None, student=None, material=None):
        return Lesson.objects.create(
            student=student or self.student,
            material=material or Material.objects.create(title="Topic", published=published),
            status=status,
            start=start or self.start,
            duration=45,
        )

    def block(self, lesson=None, **options):
        return Block.objects.create(
            material=(lesson or self.lesson).material,
            position=1,
            **(
                {
                    "kind": "gap",
                    "visible": True,
                    "skill": "Reading",
                    "prompt": "We ___ home.",
                    "accepted": ["secret key"],
                    "value": "private draft",
                    "hint": "secret hint",
                }
                | options
            ),
        )

    def answer(self, block, offset=0, **options):
        row = Attempt.objects.create(
            block=block,
            request_id=str(uuid4()),
            **(
                {
                    "skill": block.skill,
                    "value": "went",
                    "correct": True,
                    "assisted": False,
                    "homework": block.homework,
                }
                | options
            ),
        )
        Attempt.objects.filter(pk=row.pk).update(created=self.start + timedelta(seconds=offset))
        return row

    def report(self, client=None):
        response = (client or self.client).get(self.path)
        self.assertEqual(response.status_code, 200, response.content)
        return response.json()

    def mark(self, attempt, status=200, client=None, **options):
        response = (client or self.client).post(
            "/api/progress/grade/",
            {
                "student": self.student.pk,
                "attempt": attempt.pk,
                "month": "2035-01",
                "revision": 0,
                "score": 85,
                "is_test": True,
            }
            | options,
            content_type="application/json",
        )
        self.assertEqual(response.status_code, status, response.content)
        return response.json()

    def test_correction_is_a_wrong_to_right_transition_not_a_repeated_success(self):
        already_fixed = self.block(homework=True)
        self.answer(already_fixed, -2, correct=False)
        self.answer(already_fixed, -1)
        self.answer(already_fixed, 0)
        self.assertEqual(self.report()["attempts"]["corrected"], 0)

        returned = self.block(homework=True)
        self.answer(returned, 0)
        self.answer(returned, 1, correct=False)
        self.answer(returned, 2)
        self.answer(returned, 3, correct=False)
        self.answer(returned, 4)
        self.assertEqual(self.report()["attempts"]["corrected"], 1)

        crossing = self.block(homework=True)
        self.answer(crossing, -1, correct=False)
        self.answer(crossing, 0)
        self.assertEqual(self.report()["attempts"]["corrected"], 2)

    def test_schedule_in_local_month_deduplicates_homework_after_rescheduling(self):
        self.meeting("cancelled", material=self.lesson.material)
        self.meeting("planned")
        self.meeting("missed")
        self.meeting(start=self.start - timedelta(seconds=1))
        self.meeting(start=self.start + timedelta(days=31))
        self.meeting(published=False)
        self.meeting(student=self.another)
        self.block(homework=True, status="accepted")
        self.block(homework=True, status="draft")
        self.block(homework=True, visible=False)
        data = self.report()
        self.assertEqual(data["lessons"], {"completed": 1, "missed": 1, "planned": 1, "cancelled": 1})
        self.assertEqual(data["minutes"], 45)
        self.assertEqual(data["homework"], {"draft": 1, "accepted": 1})
        self.assertEqual(data, self.report(self.learner))
        for month in ("2035-1", "2101-02", "2035-13"):
            self.assertEqual(self.client.get(self.path.replace("2035-01", month)).status_code, 400)

    def test_first_answer_and_skill_follow_history_across_months_and_assignments(self):
        old = self.block(
            self.meeting(start=self.start - timedelta(days=40)), homework=True, skill="Writing"
        )
        self.answer(old, -40 * 86400, homework=False, skill="Reading", correct=False, value="November")
        self.answer(old, -1, homework=False, skill="Reading", correct=False, value="December")
        self.answer(old, 0, homework=False, skill="Reading", assisted=True)
        self.answer(old, 1)
        self.answer(self.block(), -5)
        b = self.block(skill=" reading ")
        self.answer(b, 2, correct=False)
        self.answer(b, 3, assisted=True)
        self.answer(self.block(), 4, correct=False, assisted=True)
        self.answer(self.block(kind="open", skill=""), 5, correct=None)
        self.answer(self.block(), 31 * 86400, value="February")
        data = self.report(self.learner)
        self.assertEqual(
            data["attempts"],
            {
                "total": 6,
                "checked": 5,
                "correct": 3,
                "independent": 2,
                "first_correct": 1,
                "assisted": 3,
                "retries": 2,
                "corrected": 2,
                "ungraded": 1,
                "average_score": None,
            },
        )
        self.assertEqual([a["first"] for a in data["answers"]], [False, True, True, False, True, True])
        self.assertEqual([a["skill"] for a in data["answers"]][:2], ["Reading", "Writing"])
        reading, writing = data["skills"]
        self.assertEqual(reading["mistakes"], 2)
        self.assertEqual(
            reading["previous"],
            {"first_correct": 1, "independent": 1, "assisted": 0, "total": 2, "average_score": None},
        )
        self.assertEqual(
            reading["current"],
            {"first_correct": 0, "independent": 1, "assisted": 3, "total": 4, "average_score": None},
        )
        self.assertEqual(writing["current"]["first_correct"], 1)
        for value in ("November", "December", "February"):
            self.assertNotIn(value, str(data))

    def test_shared_results_exclude_private_text_and_reject_unavailable_targets(self):
        Mistake.objects.create(student=self.student, answer="journal", note="private register")
        shown = self.block(kind="order")
        self.answer(shown, value='["We", "went"]')
        voice = self.answer(self.block(kind="voice"), audio="private-file", correct=None)
        hidden = [
            self.block(visible=False),
            self.block(archived=True),
            self.block(self.meeting(published=False)),
            self.block(self.meeting(student=self.another)),
        ]
        for block in hidden:
            self.mark(self.answer(block, value="hidden"), 404)
        data = self.report(self.learner)
        self.assertEqual(self.report(), data)
        first, second = data["answers"]
        self.assertEqual(first["value"], "We went")
        self.assertEqual(second["audio"], f"/api/voice/{voice.pk}/")
        for value in ("private", "journal", "secret", "hidden"):
            self.assertNotIn(value, str(data))
        Block.objects.update(visible=False)
        self.assertEqual(self.report(self.learner)["answers"], [])
        self.mark(voice, 404)
        self.assertFalse(WorkGrade.objects.exists())

    def test_writes_are_teacher_only_and_both_endpoints_check_active_student(self):
        row = self.answer(self.block())
        no_token = Client(enforce_csrf_checks=True)
        no_token.force_login(Studio.objects.get().owner)
        self.mark(row, 403, no_token)
        self.mark(row, 403, self.learner)
        for user in (self.other, self.admin, None):
            client = Client()
            if user:
                client.force_login(user)
            status = 404 if user else 401
            response = client.get(self.path)
            self.assertEqual(response.status_code, status)
            self.assertEqual(set(response.json()), {"error"})
            self.mark(row, status, client)
        self.mark(row, 404, month="2035-02")
        self.student.archived = True
        self.student.save()
        for client in (self.learner, self.client):
            self.assertEqual(client.get(self.path).status_code, 404)
            self.mark(row, 404, client)
        self.assertFalse(WorkGrade.objects.exists())

    def test_score_is_versioned_per_submission_and_can_be_cleared(self):
        block = self.block(kind="open")
        first = self.answer(block, correct=None)
        for value in (-1, 101, 2.5, True, "10"):
            self.mark(first, 400, score=value)
        self.mark(first, 400, is_test=1)
        self.mark(first, 409, revision=2)
        self.assertFalse(WorkGrade.objects.exists())
        self.assertEqual(self.mark(first), {"revision": 1, "is_test": True, "score": 85})
        self.mark(first, 409, score=75)
        self.answer(block, 1, correct=None)
        data = self.report(self.learner)
        self.assertEqual(data["attempts"]["ungraded"], 1)
        old, fresh = data["answers"]
        self.assertEqual((old["score"], old["is_test"], fresh["score"]), (85, True, None))
        self.mark(first, revision=1, score=0)
        self.assertEqual(self.report()["answers"][0]["score"], 0)
        self.mark(first, revision=2, score=None, is_test=False)
        self.assertEqual(self.report()["attempts"]["ungraded"], 2)
        self.mark(first, 409, score=90)

    def test_manual_marks_track_writing_without_inventing_automatic_results(self):
        writing = self.block(kind="open", skill="Writing")
        before = self.answer(writing, -1, correct=None)
        self.mark(before, month="2034-12", score=67)
        self.mark(self.answer(writing, correct=None), score=80)
        self.mark(self.answer(self.block(kind="open", skill="Writing"), 1, correct=None), score=95)
        data = self.report(self.learner)
        self.assertEqual(data["attempts"]["independent"], 0)
        self.assertEqual(data["attempts"]["ungraded"], 0)
        (skill,) = data["skills"]
        self.assertEqual(skill["previous"]["average_score"], 67)
        self.assertEqual(skill["current"]["average_score"], 87.5)
        self.assertEqual(skill["mistakes"], 0)
        self.assertFalse(data["answers"][0]["first"])

    def test_words_only_use_visible_current_scheduled_reviews(self):
        def review(mode, *, lesson=None, day=1, assisted=False, version=0):
            entry = VocabularyEntry.objects.create(
                student=self.student,
                lesson=lesson,
                author=self.pupil,
                term="word",
                term_key="word",
                review_count=1,
                training_version=version,
            )
            VocabularyAttempt.objects.create(
                entry=entry,
                training_version=0,
                review_revision=0,
                reviewed_on=date(2035, 1, 1) + timedelta(days=day),
                request_id=uuid4(),
                mode=mode,
                direction="en",
                answer="private value",
                assisted=assisted,
                correct=True,
            )

        review("choice", day=0)
        review("write", assisted=True)
        review("context", lesson=self.lesson)
        review("write", version=1)
        review("choice", day=-1)
        review("write", day=31)
        review("write", lesson=self.meeting(published=False))
        review("cards")
        review("alt_write")
        self.assertEqual(
            self.report(self.learner)["words"],
            {
                "count": 3,
                "choices": 1,
                "recognized": 1,
                "written": 2,
                "produced": 1,
                "assisted": 1,
            },
        )

    def test_pending_reinforcement_is_not_counted_as_finished_homework(self):
        from studio.adaptive_models import Adaptation

        block = self.block(homework=True, status="correct")
        branch = Adaptation.objects.create(
            block=block, steps=[{}, {}], explanation="Example", issued=True, completed=1
        )
        for client in (self.client, self.learner):
            self.assertEqual(self.report(client)["homework"], {"draft": 1})
        branch.completed = 2
        branch.save()
        self.assertEqual(self.report()["homework"], {"correct": 1})
