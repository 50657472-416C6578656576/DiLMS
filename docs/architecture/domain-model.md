# DiLMS 2.0 domain model

[Overview](overview.md) · [Data model](database.md) · [Permissions and response fields](authorization.md) · [Module implementation](backend.md)

R0 design. The teacher schedules a **lesson** for a specific time, prepares **material** for one student and creates an **assignment** for a specific exercise revision. Rescheduling a lesson, correcting a question and resubmitting an answer each change a different object. In V1, [Block](../../legacy/apps/backend/studio/models.py) combines several of these responsibilities. [Data migration](migration.md) must preserve which question the student answered and in which mode.

## Module responsibilities

| Module | What it changes | What requires coordination with other modules |
| --- | --- | --- |
| `identity` | Studio owner, support access, profile, invitation, account linking and private profile notes | Archiving a profile revokes access, cancels future lessons and closes classrooms |
| `planning` | Monthly study plan, plan items, availability, series, lessons and rescheduling history | Assigning a topic, publishing while revealing blocks, closing a classroom and posting account entries |
| `content` | Material, lesson plan and shared notes, blocks, their order, revisions and templates | Revealing an exercise, replacing a revision already in use and linking media |
| `practice` | Assignment, current input, submission, assistance, reinforcement, feedback and independent practice | Grading against a fixed revision, recording mistakes and recording the outcome of a warm-up |
| `vocabulary` | Questions, word meanings, examples, intervals and reviewed selections | Linking to a lesson and creating regular exercises after confirmation |
| `progress` | Mistakes, warm-ups based on them, grades, reports and bookmarks | Reads results and checks source visibility, leaving submitted work unchanged |
| `classroom` | Live classroom state, whiteboard, chat and call seats | Changes the lesson’s `epoch` and session expiration through a public `planning` operation |
| `billing` | Rate and ledger | A charge corresponds to a specific lesson state transition |
| `notifications` | Personal notifications and read status | Updates event availability based on the source |
| `media` | Private files and content integrity | The module that owns the revision, assignment or attempt determines who can retrieve a file |
| `integrations` | Draft proposals, MCP connections, OAuth and tunnels | Applying a proposal requires the usual checks for content and assignment |

An application use case coordinates a command that spans modules by calling the owners’ public operations in one transaction. For example, a failure to create an assignment also rolls back the block’s disclosure. `readmodels` assembles the room, calendar and summaries from authorized data without maintaining a second source of state. Clients can receive updates only [after commit](realtime.md).

## From invitation to lesson

1. **Account.** An installation has one `Studio` whose `owner_id` points to the teacher. `SupportAdmin` is separate from teaching and learning roles. The teacher creates a `Student` before the student registers. A single-use invitation with an expiration time links the profile to one `User`. Reissuing an invitation revokes the previous one. Archiving preserves history, invalidates the invitation and sessions, closes the classroom and cancels future planned lessons. Restoring the profile does not automatically reinstate cancelled lessons or old sessions.
2. **Study plan.** One `StudyPlan` per student per month stores the goal. Its ordered `PlanItem` records reference materials for the same student. An item can wait for a date. Each `Lesson` gets one `Material`, which can be empty. Multiple lessons for one student can share material. Neither the schedule nor the goal grants permission to open a block.
3. **Time.** Build a series in the teacher’s time zone, validate local times across clock changes, store instants and display them in each participant’s time zone. A lesson lasts 1–120 minutes. For a given teacher, lessons that are neither cancelled nor in the trash must never overlap, even for different students. Before saving a series, check the full preview, exceptions for individually rescheduled lessons, versions, time zones and availability. A conflict cancels the entire write.
4. **Rescheduling and swapping.** Rescheduling changes the time and preserves the lesson ID, material and homework deadline. A topic swap exchanges materials between two future `planned` lessons for the same student. Both topics must be unpublished, with no assignments or answers, and neither lesson may have classroom history. Words and open questions follow the topic, and old forms become stale. Copying a study plan creates separate unpublished materials from reviewed topics and plans for the selected recipient and dates. Preserve any existing monthly goal.
5. **Lesson outcome.** The teacher sets or corrects the status to `planned`, `completed`, `missed` or `cancelled`. Cancellation frees the time slot and closes the live classroom. Published material remains available. Moving a lesson to the trash removes that lesson from the schedule and blocks access to it while preserving its status, material and history. On restoration, recheck the profile and availability. A cancelled lesson needs no time slot.

### What follows the time slot and what follows the topic

| Linked to | Consequences |
| --- | --- |
| A specific lesson | The whiteboard, chat, call, scheduling history and charges stay with the lesson. The lesson link takes precedence over the profile link. Words and questions have their own optional lesson links, which change on a swap. Moving the lesson to the trash hides its words and questions even when another lesson covers the same topic. |
| Material | Publication status, shared notes, the private note, plan, blocks and student work are shared across all lessons that use the material. Hiding the topic blocks access through every one of them. Removing one lesson preserves access through another eligible lesson. Removing the last one preserves history. |
| An assignment | `lesson_id` records the origin. When choosing a link, use the original lesson if still eligible. Otherwise, use the first lesson by `start, id` outside the trash for the same student and material. A direct link to a removed lesson does not redirect. |

## Material, revisions and assignments

`Material` stores the topic and the notes shared by the teacher and student. The teacher has access to the lesson plan, private note, “Continue” and “Review” fields. Editing an older record does not overwrite more recent outcomes on the profile. Autosaving a note checks the previous value of that specific field. The sum of classwork block durations in minutes gives the planned time. Show any overrun during planning. The timer runs locally in the teacher’s tab.

`Block` determines position and visibility. `BlockRevision` fixes the type, prompt, options, answer keys, hint and source files. Revision content is immutable. Text, links, tables, images and PDFs require no answer. For exercises, the type determines the answer format and grading rules. Choice exercises compare the answer with an allowed option or set. Phrase construction and ordering account for repetitions and positions. Matching and listening exercises are graded item by item. Gap-fill and error correction allow whitespace and case normalization. Open-ended and voice answers require the teacher’s judgment.

| Action | Result in one transaction |
| --- | --- |
| Prepare a block | A hidden warm-up has no assignment. Editing creates a new revision. The first time an exercise is revealed in published material, including when publishing with selected blocks, the system creates an `Assignment` in `classwork` mode. Reopening the same exercise preserves the work. |
| Assign a hidden exercise as homework | For published material in a planned or completed lesson, the teacher explicitly confirms disclosure. The system creates `homework` directly, without intermediate `classwork`. The block visibility toggle cannot hide assigned homework. |
| Continue at home | For `draft`, `incorrect` or `returned`, retain classwork in history and copy the confirmed input to a new homework draft. Preserve the fact that the student received help. Classwork attempts remain classwork. |
| Start over | Create empty `homework` with its own history. This is the only transfer option for classwork already submitted, answered correctly or accepted. |
| Correct an assigned exercise | Check the revision, visibility and assignment version. Move the previous assignment to history. Create an assignment for the new revision in the same mode, with empty input and the previous deadline, priority and applicable assignment attachments. Revalidate reinforcement. Attempts, assistance, audio, grades, comments and private drafts stay with the original version. |

A block has at most one current assignment. A new assignment links a single student, material, a block revision and the originating lesson for that same student. When the origin of imported work is uncertain, preserve only verified links. When assigning homework, the teacher can refine the skill without changing the skill recorded for classwork attempts. Submission status and the historical flag are independent. Previous answers are immutable. Attempts for the current revision can still receive comments after a mode change. For the student, check whether the old revision was actually disclosed and whether the block is currently visible. A late save never carries over to the new assignment.

Each material can have at most one current priority homework assignment. Changing the deadline or priority checks the previous selection and preserves input. “I have five minutes” leads to unfinished priority work, including any open reinforcement steps. If there is none, suggest up to five available words.

## Submission and review

The states below apply to the main answer for the current `Assignment`. The diamond represents the server’s choice of outcome on each submission.

```mermaid
stateDiagram-v2
    state result <<choice>>
    [*] --> draft
    draft --> result : Submit
    returned --> result : Resubmit
    incorrect --> result : Resubmit
    incorrect --> draft : Answer changed
    result --> submitted : Manual review required
    result --> correct : Correct
    result --> incorrect : Incorrect
    submitted --> accepted : Accept
    submitted --> returned : Return
    correct --> accepted : Accept
    correct --> returned : Return
    incorrect --> accepted : Accept
    incorrect --> returned : Return
    accepted --> returned : Request changes
```

- **Draft.** Only the student can edit `AnswerDraft` in the `draft`, `incorrect` and `returned` states. After the teacher returns work, the status remains `returned` until resubmission. The teacher sees confirmed classwork input. Homework input, including revisions after a return, stays private. Voice recordings and files attach to the attempt on submission.
- **Attempt.** The client waits for acknowledgment of the current save. The server checks the assignment version, records the answer from the submission command and closes the draft. An immutable `Attempt` stores the skill at that point, the time, the result and whether the student received help before answering. For manual review, `correct = null`. Each new submission adds an attempt. Retrying the same command returns the original [receipt](api.md).
- **Feedback.** `Feedback` targets a specific submitted attempt. A teacher can also comment on an earlier attempt for the current revision, including [a classwork attempt after homework was assigned](../../legacy/apps/backend/studio/tests/test_priority.py#L107). Check the comment version. After a question is corrected, the previous revision is read-only. The decision to accept or return work applies only to the latest main submission and requires a matching version. `WorkGrade` stores a separate grade version and a test flag. Changing a comment or score leaves the automatic grading result intact.

### Mistakes, reinforcement and the next lesson

For a gap-fill or choice homework exercise, the teacher can save an `Adaptation` with a hint, an explanation, two or three distinct examples and an optional warm-up. Subsequent template edits leave this set intact. When the student continues at home, `carried_assistance` records whether they received help in class. If they continue with the same hint and no new adaptation, its disclosure state carries over. A new branch has its own [hidden hint](../../legacy/apps/backend/studio/tests/test_adaptive.py#L163), with `hint_released=false`. The homework attempt’s `assisted` flag accounts only for help already revealed for this work, including the explanation. Classwork history alone never reveals the new hint.

```mermaid
flowchart TD
    first["First answer"] -->|Correct| done["No reinforcement"]
    first -->|Incorrect| hint["Reveal the available hint"]
    hint --> retry["Retry the main question"]
    retry -->|Incorrect| rule["Show the explanation"]
    rule --> retry
    retry -->|Correct| step["Reveal one example"]
    step --> answer["Answer the example"]
    answer -->|Incorrect| answer
    answer -->|Correct| next{"Another example?"}
    next -->|Yes| step
    next -->|No| finish["Reinforcement complete"]
```

All steps belong to one assignment. The main attempt has `step = 0`. Additional steps are numbered 1 to 3 and have their own drafts, attempts and comments. Changes to steps require a branch version check. The teacher’s acceptance of an incorrect answer does not count as a correction. Returning the main answer preserves the open sequence. The work is complete when the main answer is correct or accepted and the student has completed all assigned steps. Returning an initially correct answer does not start a branch retroactively.

The first main homework answer automatically graded as incorrect creates one `Mistake` per assignment. Retries, reinforcement and independent practice do not create duplicates. The teacher records spoken mistakes manually and manages the category, correction, due date and status. For a later lesson, check the due date, previously assigned warm-ups and questions already used. Once the teacher confirms, `MistakeWarmup` links the record to a new hidden exercise with no private fields. A correct, unaided answer in class closes the mistake and preserves the original record and review history.

## Vocabulary and spaced repetition

**Question and meaning.** A student can withdraw an open `PhraseRequest`. The teacher’s reply atomically closes the question and creates a `VocabularyEntry` or reuses the same word–translation pair and lesson link, preserving examples and the schedule. A conflicting translation or lesson link leaves the question open. Manual entry allows different meanings for one term. Check for a matching normalized pair among active, accessible words. For a hidden lesson, check only within that lesson. After publication or restoration, retain both independently created entries.

**History.** Preserve authorship and earlier versions of each `Example`. Changing the normalized word–translation pair starts a new version of the meaning with a separate schedule. Editing examples or the definition keeps the schedule intact. Archiving removes the word from practice and assignment selection. Restoring it brings back the original entry and its history.

**Schedule.** The first scheduled answer for the current meaning on each local date in the student’s time zone records a `ReviewAttempt` and updates `ReviewSchedule` together. A repeat does not change the interval a second time. Free practice and teacher previews leave the schedule unchanged. Mixed mode selects a specific assessment method for each question.

| Result | Decision |
| --- | --- |
| Unaided typed answer based on a translation, definition or gap | Advance through intervals of 1, 3, 7, 14, 30 and 60 days, capped at the last stage |
| Recognition in a choice exercise | Review tomorrow. Advance from stage zero to stage one and retain any higher stage |
| Incorrect answer, typo or help | Restart with a review tomorrow. Flag a typo separately |
| Valid answer from another accessible entry | Accept the alternative, keep the stage and review tomorrow. Exclude the result from retention metrics for both words |
| Flashcard self-assessment | Apply the decision to the schedule and exclude it from recognition and writing results |

**From vocabulary to a lesson.** The teacher selects 1–20 distinct words. The server builds questions from translations, definitions or examples. It considers all suitable examples, including later ones, chooses distinct prompts and combines unavoidable duplicates. On confirmation, it recomputes questions and accepted answers against the **entire vocabulary available to the student**, including unselected words. Any change to the result requires a fresh preview. If the preview matches, the server saves an `ExerciseBatch` linked to the material and creates either a hidden warm-up for a planned lesson or regular homework in the published material of a planned or completed lesson. Later changes to words leave exercises intact. Retrying confirmation after a topic swap finds the existing batch and current link without assigning the exercises again.

## Other lifecycles

| Area | Rule |
| --- | --- |
| Templates and proposals | `LibraryItem` contains reviewed teaching content and its skill, excluding student answers, comments, personal data, links and files. A copy is always hidden. A `TeachingDraft` from JSON or MCP awaits the teacher’s decision. The teacher checks the recipient, topic, selected blocks, mode and deadline. Applying the proposal creates hidden blocks or explicitly assigned homework exactly once. A network retry cannot revive a rejected proposal. |
| Live classroom | The teacher opens a time-limited session for a published `planned` lesson. The `epoch` distinguishes a reopened session from earlier commands. Rescheduling, closure, expiration, a status change, hiding, moving to the trash or archiving prevents writes with the old authorization. The whiteboard and chat stay in that lesson’s history. |
| Independent practice | Select up to five distinct, completed, visible exercises that support automatic grading. Recheck the source when the student answers. `IndependentAttempt` stores the result and assistance without the answer text. The original work, mistake log and grades stay unchanged. |
| Progress | The study month runs from the start of the first day to the start of the next month in the student’s time zone. Lessons and current homework statuses count toward the lesson date, attempts and scores toward the submission date. Count hours for completed lessons and attendance for completed and missed lessons. Shared material never doubles the homework count. Find the first main attempt across the full assignment history separately for classwork and homework. A comparison requires two different assignments for the same skill with first attempts in that month. An independent result requires automatic grading and no assistance. |
| Reports and bookmarks | Publishing a `MonthlyReport` copies reviewed text from the draft. Further changes stay in the draft until the next publication. Adjacent metrics reflect current access. Withdrawal removes the snapshot and notification. A `Bookmark` belongs to the student’s account. Discussion requires separate, revocable consent for the specific source and recipient. |
| Rate and balance | With a configured `BillingAccount`, entering `completed` charges one lesson and leaving it reverses the actual charge. When moving a completed lesson to the trash or restoring it, reverse only the corresponding actual entry at the original rate. Account setup creates no retroactive charges. The balance is the sum of immutable `BillingEntry` records, including payments and adjustments. Calculate income from actual receipts for the month in the teacher’s time zone, separately by currency. |
| Notifications | Reminders about lessons, assignments, submissions, requested changes, reviews, reports and balances reflect the current source. Read status belongs to the recipient and event. Repeated polling creates no duplicates. |

## Acceptance checks

For an end-to-end check with fictional profiles, run two lessons. In the first, save a classwork answer, continue at home on a phone, submit an incorrect answer, correct it and complete reinforcement. In the second, reveal the confirmed warm-up, answer without help and check the history of both assignments. Then change the revision, replay the old save and retry a submission whose acknowledgment was lost. No old answer should appear in the new work.

V1 expectations are captured in tests for [assigning work](../../legacy/apps/backend/studio/tests/test_assignment_flow.py), [revisions](../../legacy/apps/backend/studio/tests/test_versions.py), [lesson trash](../../legacy/apps/backend/studio/tests/test_lesson_trash.py), [mistakes](../../legacy/apps/backend/studio/tests/test_mistakes.py), [spaced repetition](../../legacy/apps/backend/studio/tests/test_training.py), [vocabulary exercise batches](../../legacy/apps/backend/studio/tests/test_vocabulary_exercises.py), [progress](../../legacy/apps/backend/studio/tests/test_progress.py) and [billing](../../legacy/apps/backend/studio/tests/test_billing.py). Adapt these checks to the new object boundaries and [verify permissions](authorization.md).
