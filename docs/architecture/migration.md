# Migrating one studio from V1 to V2

[Overview](overview.md) · [PostgreSQL schema](database.md) · [ADR 005](decisions/005-transition.md) · [R11 release](roadmap.md)

**R0 status.** Migration design and acceptance criteria. The importer, V2 checks and cutover procedure will be developed later. The existing [backup.sh](../../legacy/infra/backup.sh), [restore-drill.sh](../../legacy/infra/restore-drill.sh) and [recovery instructions](../../legacy/docs/deployment.md) apply to V1. Do not apply them automatically to the new schema.

## Environment isolation

| Environment | Source and destination | Permitted actions |
| --- | --- | --- |
| Development and CI | Two separate temporary installations with fictional profiles and test files only | Create scenarios in V1, import them into V2 and compare. Never share ports, volumes, keys, buckets or queues with the live studio |
| Operator rehearsal | A consistent snapshot of a specific installation within the owner’s secure environment | Test restoration and measure migration time and data volume. Keep the source copy read-only. Disable outbound integrations, notifications and public entry points |
| Final maintenance window | A fresh snapshot taken after writes stop and a clean target installation with its own secrets | Import, reconcile, verify reads and explicitly decide whether to enable writes. Keep V1 closed and recoverable |

Each installation has its own manifest recording the application version and set of migrations, UTC cutoff time, run ID, checksums of the dump and object set, importer version and transformation rules. Store secrets separately. The external report contains counts and error categories. Only the migration role can access internal ID mappings and the contents of conflicts. Never send data to chats or telemetry systems.

## Migration sequence

```mermaid
flowchart TD
    A["Rehearse and estimate the maintenance window"] --> B["Stop all V1 writes"]
    B --> C["Snapshot the database and media, then test restoration"]
    C --> D["Import into an isolated V2 installation"]
    D --> E{"Did reconciliation and role-based reads pass?"}
    E -->|"No"| Old["Keep V2 closed and restore V1"]
    E -->|"Yes"| F["Switch the client and API with writes disabled"]
    F --> G{"Approved to enable writes?"}
    G -->|"No"| Old
    G -->|"Yes"| H["Enable writes in V2 only"]
    H --> I["Create a new consistent V2 backup and test restoration"]
```

1. **Preparation.** Pin the V1 version and check its migrations against the schema supported by the importer. Install V2 separately and run its own migrations on an empty database. Check available space for both datasets and their backups, the selected maintenance window and who is responsible for rollback. Use the rehearsal results to determine the length of the window. Recheck any subsequent V1 changes.
2. **Stopping writes.** Finish the active lesson, wait for autosave acknowledgments and warn users about unsaved local input. Block writes through the web application, MCP, OAuth, tunnels, background processes and administrative commands. Close sockets and wait for transactions and uploads to finish. Verify that no clients are still writing. A database snapshot alone cannot guarantee consistency with S3.
3. **Snapshot.** Save the database, object manifest, current and previous attachments, image versions and recovery configuration. Verify checksums and restore the snapshot in isolation before cutover. A single backup on the original VPS is insufficient. A verified encrypted backup in a separate location and a key accessible to the owner are required.
4. **Import.** Accept only the verified snapshot as input. Follow the stages in the table below. Load dependencies and build mappings first, then check constraints, pointers to current revisions and ID counters. The import never replays user commands or creates notifications, charges or practice sessions. Allocate new S3 keys in a separate namespace and verify the bytes before linking them.
5. **Verification and release.** Check the read access matrix, final counts and V2 restoration on a copy. Switch nginx, the web build and the API together in maintenance mode. Keep old write routes closed and require stale tabs to reload. Perform a test read with isolated authentication. Only then enable V2 writes. The operator records release approval and the maintenance window separately from R0 acceptance.
6. **After enabling writes.** Check sign-in, saving, history reads, file availability, errors, conflicts and p95. Reissue required connections with their owners’ consent. Create and restore a new V2 backup. Keep the original database, objects and old images throughout cutover.

## Source mapping

The source comprises 37 [studio](../../legacy/apps/backend/studio/models.py) models and related Django system tables. The [data dictionary](database.md) specifies the exact target fields and constraints. Explicitly mark incomplete information as `legacy`. If a date, author or disclosure of material is unknown, never assume that the current teacher was responsible or that the event happened today.

| Order and V1 source | V2 target and transformation to verify |
| --- | --- |
| 1. Django User, Studio, SupportAdmin, Student | `auth_user, studio, support_admin, student, student_note`. Preserve IDs or an ID mapping, active status, supported password hashes and settings. Check normalized usernames and incompatible roles. Exclude active sessions, first-login approvals and invitations. If a hash is unsupported, arrange account recovery before launch |
| 2. Plan, Material | `study_plan, plan_item, material, material_note`. Determine ownership from all lessons, including those in the trash. Store material shared by one student’s lessons once. Two different students or an unknown owner of personal data constitute a blocking ambiguity. Never copy answers to both students. Keep the monthly goal separate and build the plan only from verified links |
| 3. Lesson | `lesson_series, lesson, lesson_change`. Preserve UTC timestamps, duration, ownership, status, series, time changes and trash state. For incomplete history, create only verifiable historical versions. Keep classrooms closed and invalidate epochs from old tickets. Verify that active time slots do not overlap |
| 4. Block, Snapshot | `block, block_revision, assignment, answer_draft` and the restricted archive. Reconstruct revision chains, order, mode, disclosure and drafts according to the rules below. A snapshot of a change alone does not prove that work was assigned |
| 5. Attempt, HomeworkFile, WorkGrade | `attempt, feedback, asset, stored_object, work_grade`. Take the mode from the attempt itself. Preserve skill, time, order, result including NULL, assistance, comment, grade and test flag. Verify all files associated with questions, listening exercises, assignments, submissions, voice recordings and snapshots |
| 6. Adaptation, AdaptiveAttempt, IndependentAttempt | `adaptation, answer_draft, attempt, feedback, independent_attempt`. The main attempt has step=0 and reinforcement steps are numbered 1–3. Preserve counters, question snapshots and the privacy of the current step. Independent practice creates no assignment attempt. Do not reconstruct the original answer for it |
| 7. VocabularyEntry, VocabularyExampleVersion, VocabularyAttempt | `vocabulary_entry, example, review_schedule, review_attempt`. Preserve the version of the meaning, current schedule, authorship and privacy of examples, archive status, student’s local date, options, assistance, typos and direction. Never recalculate historical intervals with today’s rules or assign the word’s current meaning to earlier attempts |
| 8. PhraseRequest, PhraseRequestReceipt, VocabularyBatch | `phrase_request, exercise_batch, exercise_batch_item` and an archive of original confirmations. The question follows the actual lesson. Use the recorded identifiers for the material, selection and version. If an old batch retained only the count of created blocks and lost their IDs, never infer links from similar text. Step 4 already migrated the assigned blocks |
| 9. Mistake, MistakeWarmup, MonthlyReport, Bookmark | `mistake, mistake_warmup, monthly_report, bookmark`. Link the verified source of the mistake and its reviews. Preserve manual records, the report and its separate published copy. Transfer bookmark consent only if the author, recipient, revision and excerpt match exactly. Otherwise keep the bookmark private |
| 10. BoardAction, ChatMessage, CallSeat | `board_action, chat_message`. Preserve relative order, revisions, undo references and clear generations. A deleted message keeps an empty body. Exclude seats, tickets and signaling. Never substitute the current epoch for unknown past epochs |
| 11. BillingAccount, BillingEntry, ReadNotice | `billing_account, billing_entry, notice`. Copy ledger entries without recalculating. Link verifiable lesson versions to history. Convert read markers only for unambiguously identifiable events. Archive the rest and allow for possible repeated reminders |
| 12. LibraryItem, LibraryReceipt, TeachingDraft | `library_item, teaching_draft`. Preserve template snapshots, authors and proposal states. Never apply a proposal twice or reconstruct a rejected proposal from arbitrary text. A matching title is insufficient to reconstruct a lost result |
| 13. McpConnection, OAuthCode, OAuthRefreshToken, OpenAITunnel | Old credentials and grants are invalid in V2. Transfer only nonsecret details for the operator about connections that will need to be recreated. Never import codes, refresh token families, tokens or tunnel keys as active credentials. Keep MCP access to V2 disabled until reconnection with fresh consent |

### Gaps in V1 history

| Source | What to import and how to verify it |
| --- | --- |
| `Student.archived`, `VocabularyEntry.archived` and `Block.archived` flags | Preserve each flag separately from its date. An unknown date never makes a record active. A block superseded by a revision belongs to the corresponding block’s history. Check assignment and search before and after restoration |
| [Earlier vocabulary attempts](../../legacy/apps/backend/studio/models.py#L373) | Group by `entry_id, training_version`. For the current version, use the stored pair, stage, date and counter. For a superseded meaning without a snapshot, retain a separate historical schedule with unknown values, original dates and results. Split `alt_*` modes into the original mode and `alternative=true` according to the [V1 mapping](../../legacy/apps/backend/studio/training.py#L19). Convert an example number to a foreign key only when the set and position are known. Test replacing a translation and reordering examples after practice |
| [Whiteboard](../../legacy/apps/backend/studio/board_models.py) and [chat](../../legacy/apps/backend/studio/chat_models.py) | V1 actions have no session field. Import `epoch = NULL` with `legacy`. For a deleted message, leave both the text and unknown deletion date empty. On reopening, previous history is readable and the old authorization is invalid |
| Lesson outcomes | Preserve the edit recorded by `Material.progress_edited` even when the text was cleared, using `material_note` rows with empty values. Leave an unknown date empty. Check that editing an earlier lesson cannot restore an old value on the profile card |

### How to split a legacy Block

- In V1, `superseded_by` can point directly to the latest version. Group only within the same material and report cycles and inconsistent links as errors, excluding them from the chain. Determine the exact sequence from verified links and creation order. If the sequence cannot be reconstructed reliably, keep the original snapshot in a protected archive and never present invented history. Each question has its own answer key, options and occurrence index for those options.
- For each revision, separate submissions by `Attempt.homework` and sort them in their original order. Create a separate assignment for each mode that existed. A new homework assignment leaves classwork attempts with the classwork. Keep one current assignment per block. A hidden preparation block with no evidence of assignment remains a revision. Map only verified assistance. An old `hint_shown` in an unpublished draft does not prove the student saw the hint. A comment on a classwork attempt stays with it after homework is assigned. For historical work with no closure time, record a technical timestamp for when it ceased to be current and retain its provenance.
- Only confirmed, unsubmitted input belongs in `answer_draft`. A saved value from an already submitted attempt cannot count as a new draft. For returned homework, distinguish the latest submission from subsequent edits. Use `class_answer` and snapshots as evidence of previous input. Never create an attempt from text without evidence of submission. Distinguish an empty value from an intentional clear when the data supports that distinction.
- If the visibility of an earlier revision or hint is uncertain, use a restricted projection and flag the case for reconciliation. When multiple lessons exist, the current link alone cannot establish the origin. If the legacy `Block` clearly belongs to the material and student but the originating lesson cannot be established, store `assignment.lesson_id = NULL` with `legacy`. Choose the route from accessible lessons ordered by `start,id`, leaving provenance unchanged. Test [two lessons and the trash](../../legacy/apps/backend/studio/tests/test_lesson_trash.py#L241). Uncertain ownership remains a blocker. Separately test material with all lessons in the trash and verify that restoration is reversible.
- The archive may hold residual information with no operational equivalent. Any ambiguity affecting access, work in progress, previously available history, balances or link integrity blocks acceptance until explicitly mapped and rechecked. Archiving cannot replace restoration of meaningful data.

### Repeatability and failure handling

`migration_mapping` links the source, key and part of a transformation to a specific target row. One source record can have several parts. Compare input and output checksums for each stage. Repeating an import from the same snapshot creates no duplicates. Never resume a different run with changed source data. After a partial failure, repeat the verified stage or import the same manifest into a fresh, clean target. Store approved residual data in `migration_archive`, accessible only to the migration operator.

Old retry keys belong to V1. Never construct a valid V2 receipt without a known actor, operation, key and exact payload. Old browser windows cannot automatically resend a V1 request under a new key. For external MCP clients, separately preserve deduplication of previously applied proposals by author and `request_id`, rejecting ambiguous attempts to recreate them. Signing in again and issuing a token must never create duplicates.

## Criteria for enabling writes

| Check | Condition for proceeding |
| --- | --- |
| Completeness | Every source row has a known disposition, either an operational mapping, approved archival or a justified exclusion of temporary access. No unexplained discrepancies, missing foreign keys or unresolved conflicts remain |
| Learning history | Attempt counts and order, correctness, assistance, grades, hidden drafts and previous questions match for each student and mode. Shared material counts only once. Both the published report and its draft have been checked |
| Objects | Every current and historical reference resolves to an object. Source and target content match in length and SHA-256. Read access is checked separately against permissions on the specific link. The new backup includes restricted archive objects |
| Payments and time | Lesson balances per student and actual receipts by month and currency reconcile. No duplicate charges, lost rescheduling changes or date shifts caused by time zones |
| Isolation | The teacher, the student concerned, another student, the support administrator, a guest and MCP pass the [access matrix](authorization.md), including old URLs, sessions, private files and checks that old authorizations no longer work |
| Reproducibility | A second import produces the same domain results. A clean V2 restore, rehearsal duration, rollback log and responsible person have been verified |

## Rollback

**Before V2 writes are enabled**, the operator closes the new installation, verifies that no new domain changes occurred and restores the previous images, routes and separate V1 database and storage. The operator checks sign-in, reads and attachments, then opens V1 only. Permissions revoked for security reasons remain revoked.

**After the first V2 write**, an incident requires closing all write entry points and taking a fresh, consistent V2 snapshot. Prefer repairing or restoring a compatible V2 version and verifying the new data. Migration back to V1 requires a separate, verified conversion of all new records and files. If reconciliation fails, stay in maintenance mode. Restoring the old database without new answers, ledger entries and consents is unacceptable.

The goal for a planned cutover is zero loss of acknowledged operations. Agree on the disaster recovery RPO and acceptable downtime with the owner based on an actual rehearsal. R0 has no measured values.
