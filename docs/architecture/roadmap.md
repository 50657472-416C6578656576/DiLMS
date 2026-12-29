# From design to studio cutover

[Overview](overview.md) · [Engineering criteria](engineering.md) · [Migration](migration.md) · [V1 features](../../legacy/docs/roadmap.md)

**R0 scope.** R0 delivers a verifiable design and decisions for discussion. We accept the design when we can trace a workflow from the screen through authorization, HTTP and the transaction to stored data and back to the updated screen, every V1 model has a migration path and every product area has acceptance criteria. Check diagrams, links and examples separately. V2 development, V1 shutdown and release are outside R0.

## Sequence

This is the recommended order. An arrow indicates a prerequisite. Independent work can proceed in parallel once the contracts are agreed.

```mermaid
flowchart LR
    R1["R1 Foundation"] --> R2["R2 Access"]
    R2 --> R3["R3 Planning"]
    R3 --> R4["R4 Materials"]
    R4 --> R5["R5 Practice"]
    R5 --> R6["R6 Classroom"]
    R5 --> R7["R7 Vocabulary"]
    R7 --> R8["R8 Progress"]
    R5 --> R9["R9 Billing and notifications"]
    R7 --> R10["R10 Integrations"]
    R6 --> R11["R11 Cutover"]
    R8 --> R11
    R9 --> R11
    R10 --> R11
```

Each domain stage includes server code, its own schema migrations, the client, role checks, conflict handling and tests. In the same stage, create synthetic V1 data, transform it into the corresponding V2 tables and reconcile the results. This lets us resolve migration ambiguities before R11. Any V1 change after the baseline snapshot requires updating the mapping and checks for the corresponding stage.

### R1 · Working foundation

- Create isolated `backend`, `frontend` and `contracts` components. Pin compatible versions, install from lockfiles and configure ASGI, PostgreSQL, Redis, private S3 and separate CI so V1 has no dependency on V2.
- Send one technical request from React through the generated client to Ninja. Readiness distinguishes database unavailability from failure of an optional subsystem. The public response exposes no configuration. Verify the Channels connection and exchange a test signal between processes.
- **Acceptance.** Two clean instances started with different settings cannot see each other’s data or events. Checks catch a broken type, a forbidden import inside a function and OpenAPI drift. The benchmark environment records its configuration and reproduces the V1 baseline profile. V1 installations work without V2.

### R2 · Studio, accounts and access

- Port initial setup, settings, invitations, profiles, password changes, session revocation and the support panel. Introduce `Actor`, CSRF protection, common errors and the cache lifecycle.
- **Acceptance.** Exactly one of two concurrent attempts to redeem an invitation succeeds. The teacher invites a student, who changes their own time zone. Another student and the support administrator cannot see the student’s profile details or notes. Archiving blocks access even in an open dashboard. Restoring a profile requires a new sign-in. If roles conflict, support privileges confer no access to teaching data.

### R3 · Study plan and schedule

- Add `StudyPlan`, `PlanItem`, `Lesson`, recurring series, rescheduling, trash, history and a minimal `Material` with a topic, plan and publication state. Connect checks for work in progress to actual practice in R5 and charges for status changes to billing in R9.
- **Acceptance.** Use the [pilot example](../../legacy/docs/mvp.md#L51) to create eight dates and reschedule just one. Test different students booking the same slot concurrently, a daylight saving time transition, swapping two topics, selective copying and restoration when the slot is occupied. No active future lessons remain after archiving.

### R4 · Materials, media and library

- Implement the builder, immutable revisions for all block types, ordering, plans and notes, templates, copying and role-specific preview. Private files go through preparation, linking, read authorization and cleanup.
- **Acceptance.** The teacher creates a lesson and copies only selected blocks to another student. Copies are hidden and contain no other student’s answers or personal files. The student receives neither answer keys nor the teacher panel. The preview excludes the call URL. An edit conflict or a stale window after a topic swap cannot overwrite data. In two tabs, change “Review” on the profile card first and then in the lesson. If the card version conflicts, the second request writes no fields. Enable exercise assignment in R5.

### R5 · Assignments, attempts and review

- Implement classwork and homework assignments, all answer formats, drafts, submission, files and voice, grading, help, priority, returning work, history and independent review. Add a common receipt for retryable commands and connect the R3–R4 restrictions to actual student work. Coordinate the reinforcement data structure with R8.
- **Acceptance.** Start an answer in class and use both ways of assigning homework on different exercises. On a phone, save and submit twice after a disconnection. There is one attempt, and old input cannot overwrite new input. The teacher sees submitted work and history while the personal draft stays private. After assigning the same revision as homework, the teacher can still comment on the earlier classwork submission. A new homework hint stays hidden until a mistake, even if the student received help in class. Swapping two identical words leaves the result unchanged. After a question is corrected, the previous answer remains linked to its own revision. Check revocation during upload, rollback on failure and [receipt size](engineering.md).

### R6 · Live classroom

- Connect change delivery, polling on disconnect, chat, whiteboard, WebRTC, TURN and an external meeting link. Revoke access on publication changes, archiving, cancellation, expiry and session changes.
- **Acceptance.** Run a lesson with two clients and attempt to join from a third. Achieve a p95 below one second under the [test protocol](engineering.md). Drop one notification, restart Redis and verify recovery over HTTP. A stale `epoch` cannot change the whiteboard, chat or call. If the call fails, participants can still save work on available assignments.

### R7 · Vocabulary and exercise sets

- Port words and questions, example history, dictionary suggestions, pronunciation audio, scheduling, review and generation of warm-ups and homework from a confirmed set.
- **Acceptance.** A student adds two examples from a phone, and both participants see the history. Changing a competing answer option in another word after preview blocks the stale assignment. Retrying a successful command returns the same set both when two lessons use one material and when topics have been swapped and the original lesson deleted. If no lesson qualifies, the link is empty. No second set appears.

### R8 · Mistakes, reinforcement and progress

- Integrate mistakes from answers and speech, rules, follow-up tasks, warm-ups, bookmarks and the associated consent, metrics, comparisons of student work and monthly reports.
- **Acceptance.** After a mistake, retain the original attempt, complete 2–3 reinforcement steps while checking the branch version and schedule a review. Distinguish work completed with help from unaided work. Retrying a request never counts the same work twice. The student sees only the published report. Once consent is withdrawn or the source is hidden, the teacher can no longer access the excerpt.

### R9 · Billing and notifications

- Connect rates, packages, the ledger, adjustments, totals by currency and personal notifications to events from previous stages. Whenever a new source appears, its owner adds the corresponding notification check.
- **Acceptance.** Complete a lesson, retry the command, change the status and restore the lesson. Verify the ledger after each transition and check separate totals for each currency. Only the intended recipients receive submission and review notifications. A page refresh cannot make a read notification appear unread again. A notification never exposes data from a hidden source.

### R10 · Assistant and connections

- Implement manual import, MCP, OAuth, consent and revocation, and tunnel management. Apply proposals through the standard editor workflows.
- **Acceptance.** An external client creates a single proposal even when it retries the request. The support administrator gains no teaching permissions. Private notes and submitted answers require separate permissions to read. Even full grants exclude access to vocabulary and assigning work. The teacher verifies the recipient and applies the selected items in the browser. A revoked session or connection cannot continue to operate. Test a conflict between tunnel deletion and key rotation, then recreate the tunnel with the same ID. Old tunnel credentials are rejected. The studio’s direct connection keeps working.

### R11 · Migration and release for one installation

- Combine all transformations, reconcile V1 changes, run a [migration rehearsal](migration.md) and restore to a clean installation. Agree on a maintenance window and an acceptable recovery time based on measurements. Check old links, client upgrades, monitoring and operator instructions.
- **Release criteria.** All 17 rows below pass, including two consecutive lessons, assignment, review, repetition and reporting. Required cases include an unknown chat and whiteboard epoch, a deleted message, archiving without a date, a change to a word’s meaning after practice and an assignment whose original lesson cannot be established. Verify full data and media reconciliation, independence of a second installation, stopping midway and rerunning migration, reverting to V1 before opening V2 for writes and recovering V2 after a new write.
- **Release.** The operator decides for each studio. Cutover requires reconciliation of the final snapshot. On failure, follow the [rollback rules](migration.md). Deleting the previous installation is outside this stage.

## Coverage of existing workflows

The numbering comes from the “What is available now” column of the [V1 roadmap](../../legacy/docs/roadmap.md). The last column points to [Django tests](../../legacy/apps/backend/studio/tests), the [browser cycle](../../legacy/infra/browser_cycle.py) and related checks. Carry expected behavior into V2, including failure checks. Changed endpoints and DTOs require new tests. Cover known V1 defects with separate regression cases.

| No. | Workflow | Stages | V1 reference checks |
| --- | --- | --- | --- |
| 1 | Dashboards, invitations, profile, archive, support | R2, R3, R6 | `test_cycle`, `test_support`, `test_student_fields`, `test_change_password`, `check_profile_fields` |
| 2 | Schedule, time zones, recurring series, rescheduling, trash | R3 | `test_series`, `test_lesson_trash`, `check_stale_lesson_form` |
| 3 | Study plan, topic swaps, copying and publication | R3–R5 | `test_program`, `test_continuity`, `check_continuity` |
| 4 | Builder, attachments, versions and ordering | R4, R5 | `test_toolkit`, `test_objects`, `test_versions`, `check_builder` |
| 5 | All exercise types, automatic grading and voice | R4, R5 | `test_formats`, `test_voice`, `check_replaced_question` |
| 6 | Classroom, calls, screen sharing, whiteboard, chat, live answers | R6 | `test_class_access`, `test_events`, `test_calls`, `test_board`, `test_chat`, `check_virtual_class` |
| 7 | Teacher panel, shared notes, timer, mistakes | R4–R8 | `check_teacher_desk`, `check_block_navigation`, `check_toolkit` |
| 8 | Homework, files, assigning and returning work, history | R5, R9 | `test_assignment_flow`, `test_priority`, `test_objects`, `check_toolkit` |
| 9 | Adaptive reinforcement and delayed review | R5, R8 | `test_adaptive`, `test_repetition`, `check_adaptive` |
| 10 | Vocabulary, practice, suggestions and assignments | R7 | `test_vocabulary`, `test_lexicon`, `test_wikdict`, `test_training`, `test_vocabulary_exercises`, `check_word_homework` |
| 11 | Mistakes, history and warm-ups | R8 | `test_mistakes`, `check_adaptive` |
| 12 | Assistant, import, MCP, OAuth and tunnels | R10 | `test_drafts`, `test_mcp_tools`, `test_mcp_oauth`, `test_tunnels`, [MCP](../../legacy/apps/mcp/test), `check_connection_permissions` |
| 13 | Progress, grades, comparisons and reports | R8 | `test_progress`, `test_reports`, `check_progress` |
| 14 | Library and copying | R4 | `test_library`, `check_builder` |
| 15 | Billing, packages, rates, balances | R9 | `test_billing`, `test_notices` |
| 16 | Independent practice, questions and bookmarks | R5, R7, R8 | `test_independent`, `test_bookmarks`, `test_repetition`, `check_vocabulary` |
| 17 | UI, synchronization, permissions and recovery | R1–R11 | `check_usability`, `check_support`, `test_events`, [recovery drill](../../legacy/infra/restore-drill.sh) |

**Decisions during implementation.** Confirm the dependency set in an R1 build. In R5, agree with the teacher on how to display migrated history and old answers with incomplete information. In R6, test the connection profile on target devices. By R11, determine the acceptable maintenance window, backup retention policy and recovery options on the specific host. The schedule and hardware budget remain open until these measurements are available.
