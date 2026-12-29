# DiLMS architecture

> This page describes V1 and its original development plan. The [DiLMS 2.0 technical design](../../docs/architecture/overview.md) covers the new data model, API and migration stages for the next version.

The application server is a **modular monolith built with Django**. Each installation serves one teacher, dozens of students and usually one active lesson. Scheduling, publishing, review and history share data and require consistent transactions. Releasing them together simplifies deployment. The original plan called for a separate media server once built-in calls were needed.

## Initial deployment

```mermaid
flowchart LR
    T["Teacher"] --> G["nginx · HTTPS"]
    S["Student"] --> G
    G --> UI["React · static build"]
    G -->|"/api and /ws"| A["Django · ASGI"]
    C["Chat"] --> G
    G -->|"/mcp"| M["Node.js · MCP SDK"]
    M -->|"restricted API"| A
    A --> DB[("PostgreSQL")]
    A <-->|"notifications"| R[("Redis")]
    A --> F["Private S3 · SeaweedFS or cloud"]
    DB --> B["Local backups"]
    F --> B
    T -.-> V["External call"]
    S -.-> V
```

A single VPS running Docker Compose is sufficient for the pilot. The client and API share one address. nginx serves the client and proxies HTTP and WebSocket traffic to the application. The database and Redis run on an internal network. Calls can use a separate relay with limited permissions. Enabling it also exposes port 3478 over UDP and TCP.

The server stores only file keys in the models, authorizes each read and keeps the bucket address private. It validates the format and duration of voice recordings before upload to storage. The client converts audio to 16 kHz mono PCM16 WAV. The 10-minute maximum is 19,200,044 bytes including the header. The browser decodes source files up to 32 MB. Only the converted audio reaches the server. The studio sets a limit of 1 to 10 minutes, which the server checks again after writing the object. The limit applies to new attempts. A client can still retry a previously accepted request if the response was lost. When committing an attempt, the server rechecks permissions, assignment state and version under a lock. A retry with the same ID and content creates no duplicate. MCP has no access to the audio data or keys. See [backup and migration](storage.md).

The teacher owns the library. Each block created from a template gets its own ID and a fresh history. The server checks the content snapshot and destination version before copying. It also validates the order of phrase segments and the exact set of selected options.

### Components running in the MVP

| Component | Implementation |
| --- | --- |
| Web | Static React and TypeScript build using Vite. nginx serves the client and proxies HTTP and WebSocket traffic. The dedicated web image runs without Node.js |
| Application | Python 3.13, Django 5.2, Uvicorn, Channels. Django sessions, CSRF, JSON and multipart requests. Client types live in `apps/frontend/src/types.ts` |
| MCP | Separate Node.js 22 process using the official SDK. Accepts Streamable HTTP through nginx. The local stdio adapter for the test studio uses the same tool catalog |
| Data | PostgreSQL stores the schedule, exercises, attempts and notes. Django checks access before serving attachments. Local development supports SQLite and in-memory events |
| Events | Redis and channels_redis connect ASGI processes. After a transaction commits, the server sends an event without lesson content. The client requests the state it can access on every connection and reconnection |

The web and application containers can be updated independently while preserving API compatibility. They have separate responsibilities and lifecycles. One server application owns the business logic and transactions. The MCP server calls Django with a user token. It has no access to database passwords, PostgreSQL volumes, attachments or the Django signing key. WebRTC carries audio and video separately from lesson requests. Traffic goes through TURN when necessary.

### Data boundaries

- `SupportAdmin` links the single support administrator account to a regular Django user. The role grants neither `staff` nor `superuser` privileges. On initial registration, the request is created in the server-side session. An operator approves it on the server. Approval lasts at most 24 hours and expires with the session. In one transaction, the server checks approval and creates the account under a row lock.
- The server builds a separate response for the support administrator containing account metadata and aggregate counts. It excludes student profiles, lessons, answers, private files and room events. Revoking sessions deletes the selected user's sessions and sends a signal to close their sockets. The account itself stays active.
- `Studio` allows a single owner. A one-time invitation links a `Student` profile to a user. The server stores a hash of the invitation. Archiving the profile revokes access.
- `Plan` sets the monthly goal. `Lesson` stores the meeting time and status. `Material` stores the content and notes. Locking the studio row serializes calendar changes. The server compares intervals in UTC.
- `Block` combines an exercise with its state for one student. Once work begins, the question cannot be replaced in place. `Snapshot` preserves previous data when a block is edited or assigned as homework. `Attempt` records a submitted answer. A repeated request with the same ID creates no duplicate attempt.
- The server sends students only published lessons and visible blocks. The response excludes answer keys and private notes. Homework drafts are hidden from the teacher, including in preview mode.
- `TeachingDraft` stores a suggestion from chat or a JSON import. A unique constraint on the author and `request_id` prevents duplicates. On confirmation, Django checks permissions and verifies that the lesson and selected blocks are current, creates the assignments and marks the draft as applied in one transaction.
- `McpConnection` associates the hash of a revocable token with an account, resource URL, expiration time and individual permissions. Django checks these on every call. The server checks three distinct permissions for submitted answers (`Attempt`), lesson notes (`Material.private_note`) and student profile notes (`Student.notes`). Each data type is available only on request for a specific lesson. See [roles and examples](ai.md).
- The current distribution stores backups locally. The operations plan covers off-site transfer, encryption and regular restore tests. See the [deployment guide](deployment.md).

## Target model for later versions

The following design decisions anticipate future growth. Full independent versioning of materials, separate entities for review and homework, advanced settings and monitoring are still planned. The [Django models](../apps/backend/studio/models.py) define the current schema.

| Module | Main data | Responsibilities |
| --- | --- | --- |
| Access and settings | User, StudioSettings, Invitation, StudentProfile | Single owner, invitations, settings, archiving |
| Planning | StudyPlan, PlanItem, Meeting | Goal and topic order, meeting time and status, call link |
| Materials | Lesson, LessonRevision, Block, AnswerKey, Asset | Editing and publishing, answer keys, validation and attachment permissions |
| Lesson | LessonSession, BlockVisibility, SharedSummary, TeacherNote | Revealed assignments, current block, summary, private panel |
| Practice | Assignment, AssignmentItem, WorkItem, AnswerDraft, Attempt, Feedback | Due date, resuming work, review, attempts and feedback |
| Review | ReviewItem | Link between a skill, a specific attempt and a future warm-up |

These responsibilities belong to one project. A few Django apps, shared access checks and application operations such as `publish_lesson`, `reveal_block`, `assign_homework` and `submit_attempt` are sufficient to start. HTTP handlers, events and a future assistant call the same operations.

### Four decisions that are costly to change

**1. Topics, meetings and materials are separate.** A teacher can create a curriculum item before choosing a date. A meeting has a stable ID and can exist without a topic. Rescheduling changes the time and records an event in the history. Reordering topics leaves completed lessons and history intact. The date, topic and content have separate visibility controls.

The system generates a finite set of meetings for a month and shows a preview. It interprets local times and weekdays in the selected IANA time zone. Each date converts to UTC separately to account for clock changes. Ambiguous or nonexistent local times require an explicit choice. The system stores the original zone, start and end times and validates durations of 1 to 120 minutes. During scheduling, the server locks the studio and checks occupied intervals using the `[start, end)` convention. Back-to-back lessons are allowed. The statuses are scheduled, completed, canceled and missed. Rescheduling is a history event. Cancellation preserves the materials.

**Student progress.** When editing a future lesson, changes to the summary and private note do not mark progress as changed. Older materials lack per-field history. After two or more saves, migration 0033 treats empty continuation and review fields as potentially cleared on purpose. Until progress is clarified, such a record can prevent an earlier lesson from updating the profile.

**Meeting trash.** Deleting a meeting sets `Lesson.deleted_at`, increments the revision, closes the classroom and frees the time slot. Restoring it checks the profile, revision and slot availability. Both operations lock the studio. The payment ledger receives a compensating entry at the original rate only if a corresponding debit exists. There is no physical deletion. `Lesson.objects` selects active meetings. The trash and duplicate-creation checks use `all_objects`. Queries across relations check `deleted_at` explicitly. Shared material remains accessible through other active meetings with the same student.

**2. Correcting an assignment already in progress creates a new block.** The server checks the answer version and original visibility in a transaction under a meeting lock. It preserves the block position, homework assignment, due date, priority and warm-up flag. The old block keeps its attempts. The `superseded_by` field points to the current revision in the same material. Each subsequent correction updates the links from all previous versions. The server rejects submissions to an old ID. History includes only fields accessible to the participant. For corrections to an unpublished exercise, the server accounts for hints already given while the assignment was accessible. A previous hint-enabled flag alone cannot reveal a hidden draft to the student. Hiding the current assignment also hides previous voice recordings from the student. Current statistics exclude superseded versions of the question.

**3. The answer is independent of where the student works on it.** The saved value belongs to the block. Each submission creates an `Attempt`. The teacher can let the student continue at home or keep the classroom answer in the history and issue a blank form. During homework, the teacher sees submitted answers. Unfinished edits remain private even in the history of earlier versions. Copying transfers only the selected materials and excludes answers, private notes and feedback.

**4. Answer keys and notes have a separate access contract.** The shared summary, teaching guidance, answer key and private note are distinct entities or separately protected fields that require explicit disclosure. Preview uses the student view with submission disabled. Screen sharing opens a separate clean window showing only shared material. Sharing the entire desktop remains risky.

## Permissions and data protection

Setup creates a single owner. Server checks and a database constraint prevent creation of a second owner. The owner invites students using one-time links that expire and can be revoked. The database stores a hash of the token. The recipient chooses a password. There is no open registration or role selection at sign-in. Access uses Django sessions with Secure, HttpOnly and SameSite cookies and CSRF protection. Sign-in attempts and invitation redemption are rate-limited. For the pilot, the owner can initiate account recovery.

| Object | Teacher | Student |
| --- | --- | --- |
| Schedule and profile | Manages them within the installation | Sees their own published meetings and edits permitted fields |
| Material and file | Has access to drafts and all versions | Sees only content revealed to them and the associated files |
| In-class answer | Watches and comments | Enters their own answer and sees an indicator for shared mode |
| Homework | Sees status, submitted attempts and feedback | Sees their own drafts, attempts and review results. Input outside class is private |
| Notes and answer keys | Has full access | Has no access. Only permitted feedback is returned after review |

Every read and write checks the user, object and state. These checks cover lists, attachments, exports, event delivery and integrations. Archiving preserves history, revokes access, closes subscriptions and invalidates sessions. Public caching is disabled for private data. Sign-out clears the client cache.

File downloads require authorization. For the MVP, the server restricts types and sizes, validates content, rejects user-supplied HTML and SVG and serves PDFs as attachments. Rich text uses an allowlisted structure. Arbitrary scripts and iframes are prohibited. External links must use HTTPS. Call URLs stay out of analytics, previews and logs.

## Collaboration without simultaneous text editing

1. The client loads the snapshot it can access over HTTP. It subscribes to lesson events over a WebSocket after session, Origin and participation checks. After connecting, it checks the snapshot version to cover the gap between the request and subscription.
2. The teacher reveals a block. The student edits an answer. Changes go through HTTP. The client sends text after a short pause of about 350 ms, enforces a maximum interval during continuous typing and sends option selections immediately. Only one write per answer can be in flight at a time.
3. The server checks the draft version and write permission and saves changes in PostgreSQL. After the transaction commits, it sends only the event type, ID and version number to authorized recipients. Each recipient refreshes the relevant fragment through their own HTTP contract. The shared stream excludes private fields.
4. On a version conflict, the server returns 409. The client preserves local input and offers to compare versions. Submission waits for the save to finish. Repeating a request with the same idempotency key returns the previous result. A deliberate new attempt gets a new key.
5. The client displays connection loss. On reconnection, it fetches a current snapshot and then offers to send unsaved input. If the event channel is unavailable, the client temporarily polls over HTTP. During an active lesson, it checks versions periodically even with an open connection. Recovery is guaranteed for data acknowledged by the server. Full offline support is deferred.

The system neither broadcasts every keystroke nor stores a keystroke history. Each answer field has one author. CRDTs could be evaluated separately later for simultaneous editing of shared text. Concurrent drawing is likewise a concern specific to the whiteboard.

## Where settings live

| Location | What to store | How to change it |
| --- | --- | --- |
| Secrets and deployment parameters | Domain, allowed hosts, database and Redis connections, Django key, storage, email, integration keys and permission to use them | Environment variables and hosting secrets. The repository contains only a template without values |
| Studio settings in the database | Name, display name, logo, accent color, mascot, default duration, time zone, language, available features, AI quota within the system limit | First-run wizard and owner's settings screen |
| Profile and individual objects | Student time zone, goals, level, student call link, meeting override, hint rules | Through the UI. The meeting link takes priority over the student link. There is no studio-wide link by default |
| Code and migrations | Block schemas, access rules, integrity constraints and version compatibility | Review, tests, release |

Defaults apply at creation time. Changing them preserves previous meetings. A feature is available when the installation permits it and the owner enables it. The interface language and the language of the learning materials are independent. Loading demo data requires an explicit command. Each new teacher gets a separate deployment with its own secrets, database and storage. There is no need for a shared tenant directory yet.

<a id="media"></a>
## Whiteboard and built-in calls

A classroom belongs to one meeting. The teacher opens a time-limited session. Closing the classroom, canceling, rescheduling, hiding or archiving invalidates the session. Every write checks the session number. Meetings where the classroom has already opened cannot exchange topics, so the history stays with the correct topic.

The whiteboard stores typed drawing and text operations committed in a transaction. Undo targets the ID of an action by the same user. Clearing the whiteboard starts a new generation. Chat stores ordered revisions without HTML. A deleted message leaves an empty record. The client loads history and changes over HTTP. The regular WebSocket signals what to refetch.

Calls use a separate WebSocket. A connection requires a valid login, an allowed Origin and a single-use ticket from a protected POST request. The client sends the ticket in the first message. The CallSeat table stores session and ticket identifiers as hashes. The database stores no SDP descriptions, ICE addresses or audio. The teacher and student occupy one seat each. When the session ends or signaling is lost, the client closes the connection and stops the tracks. See [decisions, connection instructions and checks](virtual-class.md).

## Repository and operations

The GitHub repository structure for V1 is `apps/backend/`, `apps/frontend/`, `apps/mcp/`, `infra/` and `docs/`. Update code and documentation together. For significant decisions, keep a short record of the rationale and the conditions for revisiting them. Before making the project public, the owner chooses a license and verifies the rights to the materials.

- **Quality.** Use uv and pnpm with pinned dependencies. In GitHub Actions, check Ruff, Python and TypeScript types, ESLint, migrations against a clean PostgreSQL database, permissions and automatic grading tests, OpenAPI freshness, the build and Playwright. In a separate test, disconnect Redis during a save.
- **Portfolio.** Provide a command to launch a demo with synthetic accounts, a short recording of a lesson in two windows, a data model diagram and one reproducible connection-loss scenario. Physically isolate the public demo from the live installation.
- **Release.** Tag the image with the commit version, back up before migrations and check sign-in, opening a lesson and saving after release. Application rollback requires a compatible schema. Irreversible changes require a tested restore procedure.
- **Observability.** Monitor application and database availability, errors, save latency, WebSocket disconnects, free space and backup age. Log only technical identifiers and actions. Exclude text, files, links, answers, tokens and AI requests.
- **Backups.** For the pilot, the proposal is to copy the database and new files off the VPS every hour and keep daily backups for 30 days. Agree on a recovery point objective of up to one hour and a recovery time objective of up to four hours. Test recovery before onboarding the first student and repeat monthly. Keep recovery keys separately.

### Homework and mistake log

A partial unique constraint allows one active priority assignment per material. Changing the priority checks the previous selection under a lesson lock. The submitted attempt also stores the skill, so assigning a new topic for homework leaves the earlier classroom answer unchanged.

The Adaptation object stores reviewed examples, an explanation, counters and the current draft. Additional attempts are separate from the initial answer. The server hides future examples and excludes draft text from the teacher's view and preview. Clients receive only a lesson change notification and then reload the state they can access. The teacher owns the Mistake log. A MistakeWarmup follow-up links the entry to a new hidden block. Assigning it keeps answers and private notes out of the block. The APIs for the log and additional steps leave MCP permissions unchanged.

### Workspace

Series preview and creation use the same date calculation in the teacher's time zone. Under a studio lock, the server rechecks the versions of all meetings, the set of meetings being moved and slot availability. Rescheduling preserves the meeting ID and material. A transition into or out of completed status writes a ledger entry in the same transaction. Entries are immutable. The meeting revision distinguishes a debit from a reversal. Payments and manual adjustments have unique request IDs.

Profile and note updates include the original value of the field being edited. A queue preserves input received during the request. On conflict, the editor shows both versions. The client keeps drafts of private fields out of browser storage. The timer keeps its time only within the tab.

Notifications are computed from the state accessible to the user and upcoming dates. The database stores a read marker for a specific user and event. It omits the text of notes and answers. The support administrator receives neither the financial summary nor the teacher's notifications.

### Progress

A study month is a half-open interval from midnight on the first day to the start of the next month in the student's time zone. Lessons and the current statuses of their homework belong to the month of the lesson. Grades and attempts belong to the month of submission. Attendance uses completed and missed lessons. Hours use the duration of completed lessons. Assigning the same block twice counts it only once.

The system identifies the first attempt across the entire history separately for classwork and homework. The independent score includes first answers graded automatically without hints. An ungraded open answer does not count as a mistake. The skill name is captured at submission. Recurrence counts distinct assignments with mistakes in that skill. Vocabulary metrics use the current revision of visible words. Each grade belongs to an attempt and has its own revision.

The student sees only the published snapshot of the report text. The accompanying metrics are recalculated from accessible materials. Further teacher edits remain in a draft until publication. Withdrawal removes the published copy and its notification. Independent practice uses the shared answer checker and rechecks access to the original assignment. A separate table stores the result, hint flag and information needed to retry the request safely, excluding the answer text.


### Bookmarks and vocabulary archive

Each bookmark belongs to a specific student account. Teacher access is tied to the recipient and content. Reading or sharing a bookmark rechecks ownership, the participant pair and access to the original block or vocabulary entry. The owner can revoke access and delete the bookmark even after the original is hidden. For such grants, the owner sees only the bookmark number and version, without text or a link to the material. Publishing a replacement assignment does not transfer consent to discuss it. In the bookmark list, the lesson link follows the current material. A link copied before topics were reordered keeps the meeting address. If the block moved, the interface suggests reopening it from the list. Bookmarks, replacement history and the vocabulary archive leave MCP access unchanged.

Archiving a word preserves its ID, examples, history and review schedule. If the teacher archived a word while its lesson was hidden, only the teacher can restore it. Publishing the lesson later does not reveal the draft. Regular listings, practice and exercise generation use only active, accessible entries. Gap-fill checking considers all matching examples, including second and subsequent examples for other words. A retry after a lost acknowledgment uses the original attempt ID.
