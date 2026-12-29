# DiLMS V2 acceptance

[Setup instructions](README.md) · [R1–R11 criteria](docs/architecture/roadmap.md) · [Migration constraints](docs/architecture/migration.md)

These results are current as of December 26, 2026. We ran the checks in an isolated environment with fictional profiles. The results do not authorize a live studio cutover. The table shows which parts of each product area the automated checks cover. Verifying that all user workflows match V1 requires a separate acceptance review.

[Design system](docs/design-system.md) · [Review of 26 user workflows](docs/ux-review.md) · [Comparison with V1](docs/ux-parity.md)

## Test coverage

| # | Workflow | What we check |
| --- | --- | --- |
| 1 | Accounts | [Roles, role conflicts, invitations, concurrency, profiles and session revocation](backend/modules/identity/tests/test_access.py). The browser tests for [support access and deep links](frontend/tests/isolation.spec.ts) use mocked HTTP responses. |
| 2 | Schedule | [Recurring series, rescheduling, time changes, competing requests for the same slot and restoring lessons from the trash](backend/modules/planning/tests/test_calendar.py). |
| 3 | Study plan | [Topic swaps, work in progress and selective copying](backend/modules/planning/tests/test_calendar.py), [contents of the published classroom](backend/modules/content/tests/test_builder.py). |
| 4 | Materials | [Two editor tabs, previous revisions, ordering and visibility](backend/modules/content/tests/test_builder.py), [access revocation during upload](backend/modules/media/tests/test_media.py). |
| 5 | Exercise formats | [Multiple choice, fill-in-the-blank questions, matching and repeated words](backend/modules/practice/tests/test_formats.py), [voice responses, file byte ranges and integrity checks](backend/modules/media/tests/test_media.py). |
| 6 | Classroom | [Epoch, chat, whiteboard, roles and single-use tickets](backend/tests/test_classroom.py), [a two-person call and a third tab](frontend/tests/workshops.spec.ts), [a Redis outage](frontend/tests/outage.ts). |
| 7 | Teacher panel | [Preview without connecting and two lessons](frontend/tests/studio.spec.ts), [the teacher’s timer](frontend/tests/workshops.spec.ts), [a speaking error](backend/modules/progress/tests/test_progress.py). |
| 8 | Homework | [Both ways of assigning homework and assignment history](backend/modules/practice/tests/test_answers.py), [concurrent submissions](backend/modules/practice/tests/test_concurrency.py), [returning work for revision and resubmitting on a narrow screen](frontend/tests/studio.spec.ts). |
| 9 | Follow-up practice | [Branch version, hints and retries](backend/modules/practice/tests/test_answers.py), [question and answer history for each step](backend/modules/practice/tests/test_history.py). |
| 10 | Vocabulary | [Examples, versions of a word’s meaning, ambiguities and retries after a topic swap](backend/modules/vocabulary/tests/test_vocabulary.py), [five words on a phone](frontend/tests/vocabulary.spec.ts). |
| 11 | Mistakes | [History after a correction and warm-up practice](backend/modules/practice/tests/test_answers.py), [deferred review of a speaking error](backend/modules/progress/tests/test_progress.py). |
| 12 | Assistant | [Consent, confirmation, OAuth and revocation](backend/modules/integrations/tests/test_integrations.py), [the HTTP gateway](mcp/test), [worker status](mcp/test_tunnel_worker.py). |
| 13 | Progress | [Month boundaries, the published snapshot and withdrawal](backend/modules/progress/tests/test_progress.py), [reading a report after two lessons](frontend/tests/studio.spec.ts). |
| 14 | Library | [Order of selected blocks and cleanup of copied materials](backend/modules/content/tests/test_builder.py). |
| 15 | Payments | [Status changes, cancellation, restoration, amounts and currencies](backend/tests/test_billing.py), [repeated reads and notification visibility](backend/tests/test_workflow.py). |
| 16 | Independent practice | [Skills, statistics and listening exercises](backend/modules/practice/tests/test_independent.py), [lost acknowledgments and retries without double counting](frontend/tests/training.spec.ts), [the source and consent to share an excerpt](backend/modules/progress/tests/test_progress.py). |
| 17 | Synchronization and operations | [Isolation of two installations](tools/isolation.py), [blocked writes and stale requests](backend/tests/test_operations.py), [migration](backend/transfer/tests/test_transfer.py), [rollback and recovery](tools/restore_drill.py). |

## Performance

The local test environment used Python 3.13.7, Django 5.2.20, PostgreSQL 17, Redis 7 and Chromium 146 with synthetic learning data. The [HTTP benchmark](tools/draft_profile.py) used three separate Django Client runs per version, with 20 warm-up requests and 200 saves per test case. The table excludes network and rendering time and shows the range of the three p95 measurements.

| Lesson size | Response size V1 → V2, bytes | SQL queries V1 → V2 | p95 for V1, ms | p95 for V2, ms |
| --- | --- | --- | --- | --- |
| 1 block | 757 → 55 | 13 → 25 | 3.88–5.68 | 8.52–8.93 |
| 100 blocks, 297 attempts | 101,138 → 57 | 14 → 25 | 18.81–20.81 | 8.38–9.76 |

The V2 save response contains the assignment ID, version and state. The [SQL test](backend/modules/practice/tests/test_queries.py) verifies that the query count is independent of lesson size. Saving a small lesson became more expensive. Start the next optimization pass by examining repeated permission and session reads and lock acquisition. Keep the revocation check at write time.

The [browser benchmark](frontend/tests/measure.ts) measures the time from each keystroke until the teacher sees text that includes it. Each run uses two visible tabs, a 360 px student viewport, 40 ms of simulated latency via CDP, 20 warm-up characters and 500 measured characters. Keystrokes are 100 ms apart with a 1 s pause after every ten characters. For batched changes, the measurement includes the wait until the first rendered state with the expected prefix. A 5 s timeout counts toward the tail of the distribution.

| Blocks | p95 by run, ms | Lost changes |
| --- | --- | --- |
| 30 | 739, 741, 764 | 0 of 1,500 |
| 100 | 773, 768, 739 | 0 of 1,500 |

With ten additional students generating load, p95 was 753, 752 and 753 ms for 30 blocks and 768, 771 and 762 ms for 100 blocks. All 3,000 changes appeared on screen. All 1,260 background requests succeeded. These measurements apply to the build before the review fixes.

We tested a single lost signal and a Redis restart separately. In one run, the readiness check continued to fail after the sockets reconnected. We gave the check its own queue. In three consecutive runs after the fix, periodic polling with the socket open retrieved the missed answer in 20.0 s. With Redis stopped, the teacher received the next edit over HTTP in 1.02–1.05 s. Both clients reconnected within 2.42 s of the broker restarting.

To reproduce the additional load, run `V2_BACKGROUND=1 python tools/browser.py --measure`. Ten separate student sessions request their own dashboards every 5 s through Playwright APIRequestContext. This setup runs without Locust.

## R11 rehearsal

The [rollback script](tools/rollback_v1.py) creates a local, disk-backed V1 installation. After an injected failure during file transfer to V2, the target database is empty and a write request returns 503. On the original installation, the teacher edits a report draft with CSRF protection while the student can still read the published version. The script runs a fresh export and import with checksum verification.

The test dataset covered 38 source tables. Reconciliation accounted for 65 records, 94 transformation parts, 15 archived records, 6 attempts and 2 objects. We verified repeat imports, [unknown dates and provenance](backend/transfer/tests/test_transfer.py), permissions for four roles and file reads. After the first new V2 write, we verified that recovery rejected a corrupted backup and that a restore to another database succeeded. The new record remained accessible and no old sessions survived.

## Before deciding on cutover

- Run acceptance checks with the teacher for all 17 rows, including ambiguous legacy answers. We used Chromium with a narrow viewport for mobile checks. Repeat them on the target phones with the studio’s input devices and network. Direct WebRTC on the test Mac stayed in the ICE checking state. With TURN forced, both clients received audio and decoded video.
- Verify the private bucket, permissions, proxy configuration, external authorization and tunnel in a test environment for the specific installation. The S3 test mocks the SDK’s network response. We used no external account or production secrets.
- Rehearse on an agreed snapshot of the target studio. Reconcile balances, history, objects and old links, and verify storage reclamation. Set the maintenance window and recovery time based on the volume of data in that studio. The small synthetic run cannot support that estimate.
- Confirm CI status, monitoring, ownership of rollback and backup retention. From the first new V2 write onward, follow the [V2 recovery procedure](README.md#migration-and-recovery).
