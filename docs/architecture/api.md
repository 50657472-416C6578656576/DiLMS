# DiLMS 2.0 HTTP API

[R0 overview](overview.md) · [Permissions and response fields](authorization.md) · [Synchronization](realtime.md)

This draft defines the external contract for the Django Ninja schemas and generated client planned for R1–R10. V1 continues to serve the old routes until [cutover](migration.md). A key change for migration is that each assignment has its own ID. Lesson, block and assignment IDs are not interchangeable.

## Protocol rules

The UI sends `X-DiLMS-Language` (`en` or `ru`) to keep errors and notifications in the language of the current tab. This header never writes a preference. Without a valid header the server uses the account language, then the studio default, then Russian before setup. Language does not affect access control, error codes, stored teaching content or event identities.

- `GET /session` returns the effective `language` and the studio’s `default_language`. The client uses this response before loading translated labels.
- `GET /me` returns the signed-in user’s nullable `language`. Any active role can use `PUT /me/language` with `{"language":"ru"}`, `{"language":"en"}` or `{"language":null}` to follow the studio default. Only that account changes.
- An explicit guest choice can initialize an unset preference at sign-in, setup or invitation redemption. It cannot replace an existing preference. The browser clears its temporary tab selection on sign-in. Legacy language cookies are ignored.
- Only the teacher can update `default_language` with `PATCH /studio` and `expected_version`. The initial value for existing and new studios is `ru`.

- Use the `/api/v2` prefix with no trailing slash. Use plural resource names and `snake_case` fields. HTTP GET and HEAD leave domain data unchanged. For operations with side effects, avoid redirects that append a slash.
- For same-origin requests, the browser sends the Django session cookie and includes `X-CSRFToken` for unsafe methods, including sign-in and initial setup. `GET /session` initializes CSRF protection and reports the initial sign-in state without exposing personal data. Refresh the token after a session change. Set `Cache-Control: private, no-store` on private responses and files. The proxy must omit bodies, tokens, call URLs and parameters containing personal data from its logs.
- Use UTF-8 JSON. Public numeric IDs are integers from 1 to 2⁵³−1. The `version` counter is a nonnegative integer. Use RFC 3339 timestamps with an offset and return them in UTC. Use `YYYY-MM-DD` for calendar dates and `YYYY-MM` for months. Send the IANA time zone as a separate string. Represent monetary amounts as decimal strings with two fractional digits and a currency code. Send secrets and UUIDs as strings.
- Pydantic types validate input before the operation runs. Write schemas reject extra fields. `PATCH` distinguishes an omitted field from an explicit request to clear it. For versioned entities, check `expected_version`. For independently editable text, compare the previous value of the specific field. When changing two objects, send both versions. For a PUT that creates a record at a known URL, such as a monthly goal, `expected_version=null` means the client expects no existing record. Version 0 refers to an existing row.
- Lists use `limit` (default 25, maximum 100), an opaque `cursor` and a response of the form `{items,next_cursor}`. Use a stable sort order such as `(start,id)`. The cursor is tied to the filter and direction. The server reapplies current permissions to each query. Chat and the whiteboard have separate cursors. The room contains a bounded set of current blocks, the latest accessible attempt and the necessary receipts. Fetch older history separately.
- Return 200 for a single read or update, 201 for creation and 204 for a successful sign-out or deletion with no response body. Retrying creation with the same key returns the original success status, ID and result, subject to current permissions. A write response does not include a full room snapshot.

## Route map

The tables show paths relative to `/api/v2`. Each route has a stable, unique OpenAPI `operationId`. The placeholder `{id}` identifies the resource immediately to its left. The tables define the API surface by workflow. Each module ships with its final machine-readable schema. The server always checks permissions and applies the [access matrix](authorization.md) to related objects as well.

### Setup, users and the home page

| Method and path | Contract and effect |
| --- | --- |
| `GET /session`, `POST /session`, `DELETE /session` | Sign-in state and public branding (name, tagline, mascot), sign-in and sign-out that revokes the current session |
| `POST /setup/requests`, `POST /setup/support` | Submit a request bound to the session and complete setup after the operator confirms it outside HTTP. Check the single-use confirmation under a lock |
| `POST /setup/teacher`, `POST /admin/teacher-invitations` | Create at most one initial owner using setup authorization or an invitation |
| `GET /me`, `PATCH /me`, `POST /me/password`, `PATCH /studio` | `{id,role,name,timezone}` with the role `teacher`, `student` or `support`. Guests receive 401. Students change their own name and time zone using their profile version. Changing a password revokes other sessions. The owner changes studio settings |
| `GET /admin/accounts`, `POST /admin/accounts/{id}/revocations` | Retrieve account metadata and revoke sessions. The account remains active |
| `GET /students`, `POST /students`, `GET /students/{id}`, `PATCH /students/{id}` | Create a student, retrieve a profile with fields allowed for the caller’s role and edit profile fields |
| `POST /students/{id}/invitations`, `POST /invitations/redeem` | Issue a link once and redeem an invitation. Reissuing a link never reveals the previous secret |
| `POST /students/{id}/archive`, `POST /students/{id}/restore` | Archive a profile to revoke access or restore it without reviving old sessions |
| `GET /home`, `GET /notifications`, `POST /notifications/read` | Return a role-specific summary of upcoming tasks and a separate notification list. Mark only accessible keys as read. Return the confirmed keys without rebuilding the home page |

### Planning, materials and practice

| Method and path | Contract and effect |
| --- | --- |
| `GET /students/{id}/lessons`, `GET /lessons` | The interval includes `from` and excludes `to`. The teacher sees the full calendar. Students see only their own accessible lessons |
| `POST /lessons`, `GET /lessons/{id}`, `PATCH /lessons/{id}` | Student and material pair, start time, duration and version. The status change and ledger entry are atomic |
| `POST /lesson-series/previews`, `POST /lesson-series`, `POST /lesson-series/{id}/moves` | Validate specific dates, create a series and reschedule it using confirmed dates and versions, with an explicit decision on exceptions |
| `GET /lessons/trash`, `DELETE /lessons/{id}`, `POST /lessons/{id}/restore` | Move lessons to the trash using soft deletion. Pass `expected_version` as a query parameter for DELETE and the version in the request body for restoration |
| `GET /students/{id}/plans`, `PUT /students/{id}/plans/{month}`, `POST /lesson-swaps` | Monthly goal and study plan. Swap future topics for the same student using both IDs and versions |
| `POST /program-copy/previews`, `POST /program-copies` | Preview the selected topics and dates and revalidate them before copying. Exclude personal data, files and attempts |
| `GET /lessons/{id}/room`, `GET /lessons/{id}/preview` | Return role-specific snapshots. Only the teacher viewing the lesson as a student can access the second route |
| `PATCH /lessons/{id}/notes` | `{material_id,field,previous,value}`. For `continuation` and `revision`, also require `expected_profile_version`. Check the context, previous field value and, when updating the profile, the profile field version. Return the note value and version. For these two fields also return the current `profile_value,profile_version`. Students have read-only access to published shared notes |
| `PATCH /materials/{id}`, `POST /materials/{id}/publications` | Update metadata, publish material or withdraw it from publication. On publication, check `expected_version,published,lesson_id,lesson_version` and the full confirmed list of visible blocks `visible_blocks[{id,version,revision_id}]` |
| `POST /materials/{id}/blocks`, `PUT /materials/{id}/order` | Add a block or validate the complete set of current IDs and reorder the blocks in a single transaction |
| `POST /blocks/{id}/revisions`, `PATCH /blocks/{id}`, `DELETE /blocks/{id}` | Create a revision using the expected version and previous visibility, change visibility or delete an unused block with the `expected_version` query parameter. When correcting work already in progress, preserve its history and replace the assignment |
| `GET /library/items`, `POST /library/items`, `PATCH /library/items/{id}`, `DELETE /library/items/{id}`, `POST /library/copies` | Manage templates and copy selected blocks using a snapshot and the destination version. Exclude answers, personal data and private links from the copy |
| `POST /assignments` | Assign homework using `lesson_id, material_id, block_revision_id`, the previous visibility and the version. Moving classwork to homework requires `source_assignment_id`, its version and either `continue` or `fresh` mode. The teacher must separately confirm disclosure of a hidden block |
| `GET /students/{id}/assignments` | List a specific student’s assignments by mode, deadline and status with a current link to an accessible lesson. List each assignment once |
| `GET /assignments/{id}`, `GET /assignments/{id}/history`, `PATCH /assignments/{id}` | Current assignment, accessible revisions, deadlines and priority. A deadline conflict preserves the answer. Check the previous priority assignment before changing priority |
| `PUT /assignments/{id}/draft`, `POST /assignments/{id}/attempts`, `POST /assignments/{id}/hints` | Save a draft, submit an answer and reveal a hint. Both participants see classwork input. Homework input is private |
| `GET /assignments/{id}/attempts`, `POST /attempts/{id}/feedback`, `PUT /attempts/{id}/grade` | Return history and add feedback with `expected_feedback_version` (`null` for the first comment) to an attempt on the current revision, including a classwork attempt after a move to homework. Record a decision on the latest main attempt for the current assignment. The grade and test flag have their own version |
| `PUT /assignments/{id}/steps/{step}/draft`, `POST /assignments/{id}/steps/{step}/attempts` | Reinforcement. The server checks that the requested step (1–3) is available and verifies the branch version. The main attempt uses step 0 |
| `GET /assets/{id}`, `HEAD /assets/{id}` | Read according to the caller’s role, checking the session and both current and historical visibility. Return 206 for a valid audio range and 416 for an invalid range. Private storage never exposes an object key or direct URL to the browser |

**Publication and disclosure.** Revealing an exercise for the first time creates a classwork assignment unless the teacher assigns it directly as homework. For each operation that can create an assignment, the client explicitly sends the lesson’s `lesson_id` and `lesson_version`. Under lock, the server checks these against the material, student, visibility and revision. Publication also requires checking the complete list of selected blocks and the material version. Changing the set or its order advances this version. Any mismatch returns 409 without assigning any part of the work. The teacher can prepare material before choosing a lesson. If several lessons share the material, the confirmed lesson is the source. Selecting a more convenient link later leaves this field unchanged.

### Classroom, vocabulary and other areas

| Method and path | Contract and effect |
| --- | --- |
| `POST /lessons/{id}/classroom` | The teacher sends `{open,epoch,expected_version}`. The response contains the state `{open,epoch,until,relay}` |
| `GET /lessons/{id}/chat`, `POST /lessons/{id}/chat`, `POST /lessons/{id}/chat/{message_id}/delete` | Fetch history with `before` or changes with `after`, send a message or delete one. Writes include `epoch,expected_role` |
| `GET /lessons/{id}/board`, `POST /lessons/{id}/board/actions` | Fetch changes with `after` and send a command of the form `{epoch,expected_role,after,generation,kind,payload}` |
| `POST /lessons/{id}/calls/join` | `{epoch}` → `{ticket,config}`. Rejoining replaces the ticket. See the [WebSocket rules](realtime.md) |
| `GET /students/{id}/vocabulary`, `POST /students/{id}/vocabulary`, `PATCH /vocabulary/entries/{id}`, `GET /vocabulary/entries/{id}/history` | Filter entries, view the archive, edit by version and retrieve example history. Archiving and restoring entries change availability after permission checks |
| `POST /phrase-requests`, `POST /phrase-requests/{id}/resolutions`, `DELETE /phrase-requests/{id}` | Ask a question, let the teacher answer by adding a pair or keeping an existing one, or withdraw one’s own open question |
| `POST /lexicon/lookups`, `GET /students/{id}/reviews`, `POST /vocabulary/review-attempts` | Search locally or explicitly opt into external lookup. Retrieve the review queue and record the first qualifying attempt for the local date |
| `POST /vocabulary/exercise-previews`, `POST /vocabulary/exercise-batches` | Compute a batch and publish the approved selection. See the example below |
| `GET /students/{id}/bookmarks`, `POST /bookmarks`, `PATCH /bookmarks/{id}`, `DELETE /bookmarks/{id}` | Save a private bookmark, explicitly invite the teacher to discuss a specific excerpt or withdraw the invitation |
| `GET /students/{id}/independent`, `POST /independent/attempts` | Return up to five accessible exercises and record independent practice results without changing assignment attempts |
| `GET /students/{id}/mistakes`, `POST /mistakes`, `PATCH /mistakes/{id}`, `POST /mistakes/{id}/warmups` | Maintain the teacher’s private mistake log, correct entries and follow up on mistakes |
| `GET /students/{id}/progress`, `GET /students/{id}/reports/{month}`, `PUT /students/{id}/reports/{month}`, `POST /reports/{id}/publications` | Return a monthly summary in the student’s time zone, save a draft and publish or withdraw a snapshot |
| `GET /billing`, `GET /students/{id}/ledger`, `PUT /students/{id}/rate`, `POST /students/{id}/entries` | Return a summary by currency, ledger and rate. Record a payment or adjustment. Only a planning operation in the application layer can trigger a lesson charge |
| `GET /drafts`, `POST /drafts`, `GET /drafts/{id}`, `POST /drafts/{id}/applications`, `DELETE /drafts/{id}` | Import and view drafts, let the teacher confirm selected indices after target validation or reject a draft |
| `GET /connections`, `POST /connections`, `PATCH /connections/{id}`, `DELETE /connections/{id}` | Manage the caller’s connections, issue a secret once and revoke access. OAuth connections through an accessible tunnel include `tunnel_id`. If the user consents to renewal, `refresh_expires_at` shows the renewal deadline separately from the current token’s `expires_at`. Only the teacher can change permissions on their own active local token, after checking the complete set of previous flags in `previous`. OAuth requires fresh consent |
| `GET /tunnels` | List shared tunnels and the current teacher’s personal tunnels. `server_configured` describes server configuration, `at_limit` accounts for all four slots, and `chatgpt_cimd` and `mcp_url` give connection parameters. `status` depends on the worker’s state and how recently it reported. Only a user who can manage the tunnel receives `version`. The browser never receives the key, owner or internal revision |
| `POST /tunnels`, `PATCH /tunnels/{id}`, `DELETE /tunnels/{id}` and corresponding routes under `/admin/tunnels` | Teachers manage only their own tunnels. Support administrators manage only shared tunnels through the administrative routes. Creation requires `Idempotency-Key`. Updates and deletion require `expected_version`. Deletion atomically revokes all grants for the resource |
| `POST /mcp/execute` | Node uses a separate Bearer-authenticated endpoint. A browser session grants no access. Calls require an allowlisted tool and the relevant grants. The API has no `apply` tool. The external `/mcp` endpoint, OAuth and discovery retain their own protocol outside the V2 prefix |

## Three operations in detail

### Reading the room

The top-level response is a union of `TeacherRoom | StudentRoom | PreviewRoom` discriminated by `role`. Each schema explicitly lists its fields, including those of nested objects. Use separate constructors and avoid serializing arbitrary models via `__dict__`.

| Response path | Meaning |
| --- | --- |
| `role`, `lesson`, `summary`, `blocks[]` | `teacher`, `student` or `preview`. The accessible lesson’s ID and time, permitted data and block order |
| `blocks[].id`, `revision_id`, `kind`, `prompt` | Stable block ID, specific revision, type and content to display. The student and preview responses exclude answer keys and unrevealed hints |
| `blocks[].assignment` | Absent for an informational block. An assignment includes at least `id,version,mode,status`. Only the student can access their own homework `draft`. To help students recover their own submissions, `attempts[].receipt` contains the key’s UUID when one exists |
| `classroom` | Classroom state is available only with the corresponding access. The preview excludes both this state and `call_url` |
| `private_note`, `outline`, `profile_progress` and internal flags | Only in the teacher’s view, as specified by the [access matrix](authorization.md) |

In `TeacherRoom.profile_progress`, `continuation` and `revision` each have a `{value,version}` pair for the corresponding profile field. The version is `null` until the row is created. If a concurrent profile edit changed the same field and the note needs to update it, the server returns `409 profile.version_conflict` without a partial write. For a historical edit that leaves the profile untouched, the profile version does not prevent saving the note itself. See the [V1 scenario](../../legacy/apps/backend/studio/tests/test_student_fields.py#L115).

### Saving and submitting an answer

Consider a fill-in-the-blank exercise at version 6. The client sends `PUT /api/v2/assignments/102/draft` with a new `Idempotency-Key` and the following body.

```json
{"expected_version":6,"answer":{"type":"text","value":"open"}}
```

The server returns 200 after commit.

```json
{"assignment_id":102,"version":7,"status":"draft"}
```

The client drains the save queue and sends `POST /api/v2/assignments/102/attempts` with a different key, such as `8fae53da-53c6-4c64-b712-24d2ae38fb78`.

```json
{"expected_version":7,"answer":{"type":"text","value":"open"}}
```

The server returns 201 both for the initial submission and for a confirmed retry of the same command.

```json
{"id":581,"assignment_id":102,"version":8,"status":"correct","result":{"correct":true,"assisted":false}}
```

`answer` is a discriminated union. `text` contains a string, `choice` a single option ID, `multi` a set without duplicates, `order` an ordered sequence of occurrence IDs, `match` pairs of IDs, `listening` answers keyed by question ID and `voice` a reference to the audio part. Options belong to the fixed revision. For `order`, IDs allow the server to check membership and multiplicity. The order of the values determines correctness, so two identical words are interchangeable. A draft can be incomplete or cleared. Submission requires a complete answer. Voice answers and answers requiring manual review have `correct=null` and status `submitted`. The receipt records the version at the time of the operation. The client must preserve any newer state.

For files attached when assigning or submitting work, use `multipart/form-data` with exactly one `payload` part (the same JSON fields) and a repeatable `attachments` part. Accept up to five PDF, JPEG, PNG or WebP files totaling at most 10 MiB. Limit each image to 25 megapixels. A free-text answer may be empty if it includes an attachment. For voice, use a single `audio` part containing 16 kHz mono PCM16 WAV audio. The studio sets a limit of 1–10 minutes. The `draft` endpoint does not save voice recordings or files. Validate size, structure and content type. Attachments and materials follow the same [object handling procedure](backend.md).

### Assigning vocabulary exercises

A preview creates no blocks and leaves the review interval unchanged. The following example shows the body of `POST /vocabulary/exercise-previews`.

```json
{
  "student_id":17,"lesson_id":42,"lesson_version":3,"material_id":83,"expected_version":5,
  "source":"translation","target":"homework","due":"2027-01-15",
  "words":[{"id":14,"version":2}]
}
```

Only the teacher can access the 200 response.

```json
{"preview":[{"prompt":"How do you say the Russian verb “otkryvat’” in English? ___","accepted":["open"]}]}
```

To confirm with `POST /vocabulary/exercise-batches`, the client sends the same selection with `confirmed` set to the `preview` array and a new key. Under lock, the server checks the lesson’s `lesson_version`, the material’s `expected_version`, the versions of 1–20 distinct active words, ownership, visibility and the target. It recomputes unique questions and all accepted answers across the entire vocabulary visible to the student, including second examples and unselected words. If the result has changed, it returns `409 vocabulary.preview_changed` without a partial write. For `warmup`, the blocks are hidden and have no deadline. For `homework`, the material must be published. Creating revisions, homework assignments when applicable, batch membership and the receipt is atomic.

The 201 response contains stable `id,created,material_id` values and the current `lesson_id`. When the teacher retries, first check access to the receipt for this student. Return the original lesson if it is still outside the trash and contains the same material. Otherwise, choose the first accessible lesson in `(start,id)` order for the same student and material, excluding lessons in the trash. If none qualifies, return `lesson_id=null`. The UI shows confirmation without a navigation button. A previously accepted request never assigns the work again, even after a topic swap.

## Conflicts and retries

`Idempotency-Key` is required for POST operations with lasting instructional or financial effects, messages, whiteboard actions, classroom changes and draft PUT requests. Sign-in, initial confirmation, single-use secrets, call tickets, preview computation, searches and reads work without it. For other PUT, PATCH and DELETE requests, compare the version or previous field value. For DELETE, send the numeric `expected_version` in the query string. There are two exceptions. Sign-out via `DELETE /session` acts on the current session without a version. Revocation via `DELETE /connections/{id}` requires only the ID once the server verifies the owner. After an ambiguous network error on a request without a key, the client reads the current state first. Recovering a lost secret requires explicit reissuance and revocation of the previous secret. External MCP calls use their own `request_id`, which the server checks within the caller’s scope.

1. Authenticate the caller and check CSRF, the role and current permissions on the target or accessible receipt. A key grants no access to a hidden object. For new commands, load and lock the current target. The [backend design](backend.md) covers lock order and concurrent retries.
2. Compare `(actor_id,operation,key)` and the command fingerprint, including the target, initial version, semantic values and attachment data. Reusing the key with a different payload returns `409 command.key_reused`. On a match, return the authorized result before checking for a stale version. Never repeat a charge, send another notification or create another attempt.
3. For a new key, check the state and version. Change domain data and record the receipt in one transaction. A rollback leaves no result and publishes no event. Keep raw requests and responses out of application logs.

```json
{
  "code":"assignment.version_conflict",
  "message":"Answer changed in another tab",
  "details":{"expected_version":7,"actual_version":8}
}
```

| Status | Client behavior |
| --- | --- |
| 400 / 413 / 415 / 422 | Correct the syntax, size, format or fields, respectively. Exclude the submitted value from the error |
| 401 / 403 / 404 | Sign-in required, action forbidden or object missing or hidden, respectively. Remove private data and stop retries |
| 409 | For a stale version, fetch the current state and let the user compare versions. For a key mismatch, never create a new attempt automatically |
| 429 / 503 | Honor `Retry-After` and limit retries with the same key. If Redis fails after commit, preserve the successful write result |

Application errors in JSON must use `{code,message,details}`. Restrict `details` to the fields of the specific schema. A proxy may return an empty body or HTML, so the client keeps a localized fallback message. Handle OAuth and MCP protocol exceptions, binary responses and HEAD separately. [Django Ninja](https://django-ninja.dev/guide/errors/) requires a custom handler for this envelope. Also test CSRF failures, routing errors and 500 responses outside the Ninja handler.
