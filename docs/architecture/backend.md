# DiLMS 2.0 backend

[Overview](overview.md) · [Modules and rules](domain-model.md) · [Storage](database.md) · [Acceptance criteria](engineering.md)

## Where to make a change

In R1 we create a separate `backend` project using Python 3.13, Django 5.2, Django Ninja and Channels. Each installation ships one server artifact with one set of PostgreSQL migrations. The structure below is for a complex module. If a module needs only a schema, a handler and a query, skip the empty directories.

```text
backend/
  config/                         settings, URLs, ASGI, dependency wiring
  modules/
    practice/
      public.py                   calls and types available to other modules
      apps.py, models.py          Django registration and this module’s tables
      migrations/
      api/                        routes, Pydantic, error mapping
      application/
        save_draft.py             one command and one handler
        submit_attempt.py
        assign_homework.py
        ports.py                  interfaces required by specific use cases
      domain/
        assignment.py             allowed transitions for student work
        grading.py                grading against a question snapshot
        errors.py
      infrastructure/             ORM, queries and port implementations
      tests/
  workflows/                      operations spanning multiple owners
  readmodels/                     projections assembled across modules
  shared/                         Actor, clock, transactions, event publishing
```

The [database dictionary](database.md) lists table owners. For example, changing the `gap` grading algorithm affects answer comparison and its tests. Redesigning the teacher tab changes the projection and response schema without affecting grading. The application handler and shared transaction infrastructure decide how to handle resubmission after a disconnect.

## Dependency direction

This design combines two approaches. The [application layer described by Percival and Gregory](https://www.cosmicpython.com/book/chapter_04_service_layer.html) controls the sequence of steps. [Cockburn’s ports and adapters](https://alistair.cockburn.us/hexagonal-architecture) let us test that sequence without HTTP or storage. For example, a submission command test supplies a clock and an access check. Simple queries do not need a separate interface for each table.

An arrow in the diagram indicates a permitted import. Dotted lines show where concrete implementations are wired in. At runtime, events can travel in the opposite direction through an interface.

```mermaid
flowchart TD
    Root["config · Dependency wiring"] -.-> Api["API · HTTP, WS, MCP"]
    Root -.-> Impl["infrastructure · ORM, Redis, S3"]
    Api --> Flow["workflows · Cross-module commands"]
    Api --> Read["readmodels · Role-specific reads"]
    Api --> App["application · Module use cases"]
    Read --> Public["Public module interfaces"]
    Flow --> Public
    Public --> App
    App --> Domain["domain · Values and rules"]
    App --> Port["application.ports · Protocol"]
    Impl --> Port
    Impl --> Domain
    Impl --> Model["models · Storage"]
```

- The domain depends on the standard library and its own types. It has no `HttpRequest`, Django, Pydantic, OS clock access, relationship loading or event publishing. Pass the instant and time zone explicitly when checking dates and intervals. Functions are enough for pure rules. An object enforces the allowed transitions of its own state.
- HTTP converts permitted input into a command. The session or MCP grant determines the `Actor`. User-supplied `role` and `expected_role` values convey no privileges on their own. The MCP entry point has its own list of operations and no handler for applying an exercise set.
- Export named commands, results and read operations from `public.py`. Never export a `QuerySet`, a lazy model or a private method. The ORM accesses the module’s own tables and declared foreign keys. Use string references for Django relationships to models in other modules. Methods such as `list_visible_attempts(assignment_ids, actor)` provide bulk reads. Arbitrary direct writes to another module’s tables are forbidden.
- Shared use cases live in `workflows`. Examples include `CompleteLesson`, `ApplyTeachingDraft` and `PublishVocabularyBatch`. Only the transport packages `modules/<name>/api` and the composition root `config` may import `workflows` and `readmodels`. Importing `workflows` from `modules/practice/api` is allowed. Importing it from `modules/practice/application` fails CI. Coordinators use only `public.py` and have no dependency on transport, even through re-exports. For a single operation, an API may call its own application layer. Reusable answer comparison belongs to `practice`. The vocabulary module supplies an authorized snapshot through its interface. Keep normalization rules, room-specific roles and generic repositories out of `shared`.
- `config` wires adapters to consumers manually through constructors. Objects that hold request state live for one call. Simple projections need only a typed function and an ORM query inside the module’s infrastructure.

### Removing V1 import cycles

| Current cycle | V2 responsibility |
| --- | --- |
| [practice](../../legacy/apps/backend/studio/practice.py#L12) ↔ [adaptive](../../legacy/apps/backend/studio/adaptive.py#L25) | Both workflows reuse question and snapshot checks in a lower layer. Main and adaptive attempts have separate transitions |
| [vocabulary](../../legacy/apps/backend/studio/vocabulary.py#L25) ↔ [training](../../legacy/apps/backend/studio/training.py#L232) | The adapter selects accessible words. Pure rules handle scheduling and matching. The use case supplies the role and date |
| [queries](../../legacy/apps/backend/studio/queries.py#L9) ↔ [versions](../../legacy/apps/backend/studio/versions.py#L28) | One projection of an authorized attempt serves current and past revisions. History never imports the room builder |
| [notices](../../legacy/apps/backend/studio/notices.py#L83) ↔ [dashboard](../../legacy/apps/backend/studio/queries.py#L259) | Notification logic takes the minimum permitted facts. Marking a notification as read skips rebuilding the entire dashboard |
| [schedule](../../legacy/apps/backend/studio/schedule.py#L327) ↔ [program](../../legacy/apps/backend/studio/program.py#L16) | Planning calculates free slots internally. Copying a study plan coordinates date selection and material creation |

## A typed example

The following signatures are a design sketch. They do not ship as an implementation. `SubmittedAnswer` is an already validated answer variant. `Submission` is a receipt containing only permitted data and no ORM references. At the input boundary, swapping a lesson ID and an assignment ID by accident triggers a static type error.

```python
from __future__ import annotations

from dataclasses import dataclass
from typing import NewType, Protocol
from uuid import UUID

AssignmentId = NewType("AssignmentId", int)

@dataclass(frozen=True, slots=True)
class SubmitAttempt:
    assignment_id: AssignmentId
    expected_version: int
    answer: SubmittedAnswer
    key: UUID

class Grader(Protocol):
    def evaluate(self, revision: ExerciseRevision, answer: SubmittedAnswer) -> Grade: ...

class SubmitAttemptHandler(Protocol):
    def execute(self, actor: Actor, command: SubmitAttempt) -> Submission: ...
```

The composition root selects a handler by route and command type. For `order`, check that each occurrence appears exactly once, then compare the sequence of displayed values. [Swapping identical parts](../../legacy/apps/backend/studio/tests/test_formats.py#L79) keeps the answer valid. For `multi`, check for an exact set match. For `open` and `voice`, grading waits for the teacher. Stateless functions work well for normalization and schedule calculation. The hidden answer key stays within the grading domain.

## One command, one transaction

The use case handler or the `workflows` coordinator owns the outer `transaction.atomic()`. Internal operations receive the same context and never commit changes independently. Successful exit from the block commits changes. Handle an integrity error after leaving the relevant block and recognize only known constraints. An unknown error goes into sanitized diagnostics and returns a 500.

| Operation | What to serialize | What must complete together |
| --- | --- | --- |
| `SaveDraft` | Student, currently accessible lesson, material, block, assignment and required step | Draft, status transition, version and receipt. Skip building `Room` |
| `SubmitAttempt` | The same rows and branch state. Prepare files before locking | Immutable attempt, file links, consumption of the draft input, version, hint or reinforcement, mistake record and receipt |
| `AssignHomework`, `ReviseExercise` | Context, block and current assignments, including the previous priority | Close the predecessor, create new work, record history and carry over permitted flags. The old attempt keeps its links |
| `PublishVocabularyBatch` | Studio, student, lesson, material and participating records in the agreed order | Recompute against the entire visible pool while protecting it from changes, then save revisions, assignments, batch and receipt |
| `CompleteLesson`, move to trash, restore | Studio, student, affected lessons, account | New lesson version, history entry, classroom closure if required and at most one applicable ledger entry per transition |
| Archive a student | Studio, student and their lessons, dependent objects | Terminate access, revoke invitations and sessions, cancel future lessons and close the classroom |
| Confirm a proposal from chat | Teacher permissions, target lesson and material, authorized draft | Validate selection and version, create blocks and assignments and mark the proposal as applied |

**Lock order.** Skip unneeded rows within the global order. For profile operations, lock the required account rows first, in ID order. Then follow `Studio → Student → Lesson → Material → Block → Assignment`, followed by dependent rows in a fixed order for the operation. Lock multiple rows of one type in ascending primary key order, including during swaps. An operation involving an account and teaching records must never lock the account last. Writing a single answer does not lock the entire studio. Word visibility changes, swaps and publication operations affecting an exercise set must share the lock on the relevant student. Background operations follow the same protocol.

We can identify candidate rows to lock before starting the write. After waiting, reread relationships, status and permissions, plus `epoch` for the classroom. If the set has changed, roll back and rebuild it or return 409. Never acquire a previously skipped lock in reverse order. In Django, explicitly select the rows to lock with [select_for_update](https://docs.djangoproject.com/en/5.2/ref/models/querysets/#select-for-update) so that `select_related` cannot silently expand the lock scope. The [database](database.md) also enforces uniqueness, consistent ownership and non-overlapping time slots.

### Two concurrent retries

1. Check types, the current actor and resource permissions. Prepare external objects if needed. Compute a stable fingerprint of the normalized command according to its schema version. Preserve order where it matters. Include the answer type, target, version, confirmation parameters, file names, file order and checksums. Keep the raw request, the answer as entered and secrets out of the receipt.
2. Start a transaction, serialize access to the required rows and check permissions after waiting. Look up `CommandReceipt` by `(actor_id,operation,key)`. For an accepted command, return the permitted result without rerunning the rules, even if the original version is stale. A changed fingerprint means 409. A retry never reveals hidden history. For a vocabulary batch, determine the accessible lesson separately using the [API rule](api.md).
3. If there is no receipt, check the current version and state, compute the decision and save the related rows and receipt. When a child row needs a foreign key to the receipt, reserve the receipt row in the same transaction before inserting children and fill in the result before commit. An unfinished receipt stays invisible outside the transaction.
4. If two different targets race on a unique key, the losing transaction rolls back the **entire** write. It then reads the committed receipt in a new transaction and checks permissions and the fingerprint again. A conflict on a different constraint must never appear to be a successful retry.
5. Use [on_commit](https://docs.djangoproject.com/en/5.2/topics/db/transactions/#performing-actions-after-commit) to schedule a notification only after a new visible write. Delivery failure leaves the result intact. Retries and rollbacks produce no side effects. For a shared topic, notify every affected active room for this student. Private homework input without a status transition needs no event.

## Media, reads and external calls

**Media.** Check permissions, size limits and content before uploading under a new opaque key. Then use a short transaction to verify the current session, assignment, version, limit for a new write and whether this is a retry. Save `stored_object` and the `asset` links. If the commit outcome is unclear, reread the links first. The collector deletes only confirmed unlinked objects after a grace period longer than the maximum operation duration, rechecking all live and historical references. Defer cleanup when the database is unavailable. Old and new revisions may grant different access to the same object. On download, check ownership of the specific link both before and after a slow read. See the [V1 storage analysis](../../legacy/docs/storage.md).

**Reads.** In a GET request the server first selects accessible entities and required fields, loads dependencies in batches and then builds the role-specific DTO. For projections involving multiple queries, use a consistent PostgreSQL snapshot or check versions and retry when permissions or the set of records change. The serializer issues no lazy SQL queries. Never construct student state by removing fields from an already serialized teacher response. Check history and subordinate resources separately.

**Asynchronous processing.** HTTP operations with transactions remain synchronous. ASGI handles long-lived connections. A Channels consumer invokes a complete synchronous database operation via `database_sync_to_async`, receives plain values and then resumes network processing. Keep the synchronous S3 client off the event loop. Isolate outbound dictionary requests, set a timeout and require explicit consent. Measure external call duration separately. See [Django 5.2 limitations](https://docs.djangoproject.com/en/5.2/topics/async/).

## What to verify on the first end-to-end change

The route converts validated input into a single typed command. Test that command in isolation for an incorrect role, a conflict and a retry. A PostgreSQL integration test pauses two concurrent commands just before lock acquisition and checks the outcome. Injecting a failure between creating an attempt and logging the mistake must roll back every row. A restricted field must be absent from the DTO, JSON, event and log. Run experiments with real connections and S3 on disposable installations. See the [full matrix](engineering.md).
