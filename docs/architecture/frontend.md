# Studio web client

[R0 overview](overview.md) · [HTTP API](api.md) · [Permissions](authorization.md) · [Synchronization](realtime.md)

DiLMS 2.0 design. Keep the [lesson interface](../../legacy/docs/experience.md) and familiar transitions between lessons, homework and review. The key requirement for phones is that a student switching devices sees the last confirmed answer. If an open tab contains newer input, the application shows its status and lets the student resolve the conflict.

## One question across two lessons

| Action | What the participant sees | Client behavior |
| --- | --- | --- |
| The teacher schedules a lesson, adds the gap-fill exercise *The app doesn’t ___ after the update.* and a separate open-ended question | The Today screen shows the time in the teacher’s time zone. The editor shows the time budget in minutes, the answer key and a dashed outline around the hidden block. The question is still absent from the preview | Distinguish the lesson, material and block revision. Revealing a block and opening the video classroom are independent actions |
| The teacher publishes the material and reveals the gap-fill exercise. The student enters *opens* | The classroom shows “Your teacher can see what you type” and the save status. The teacher sees the current answer once saved | The student edits an `Assignment` in `classwork` mode. Saving a draft leaves the attempt count unchanged. The result and help indicator arrive after the student selects “Check” |
| The teacher selects “Assign as homework” | For the unfinished gap-fill exercise, the teacher can set a due date and priority and choose “Continue” by default or “Start over”. Completed work can only start from scratch. One confirmation can reveal and assign the hidden open-ended question | The server carries over the last saved value and whether the student received help, or starts with a blank answer. The classwork assignment moves to history. The homework assignment has its own `assignment_id` and version. For a homework draft, show “Only you can see your answer until you submit it” |
| The student opens “My work” on a phone, changes the gap-fill answer to *open* and submits the open-ended answer | The due date appears in local time. The gap-fill exercise shows the result, and the open-ended answer awaits review. Tapping again never creates a second submission | Drain the save queue for this assignment before submitting. If the acknowledgment is lost, check the receipt. “I have five minutes” leads to unfinished priority work or, if there is none, a review of up to five words |
| The teacher returns the open-ended answer and marks an example for a warm-up | The graded gap-fill exercise stays closed. The next lesson shows the first attempt, help received and the correction. The student’s profile card shows “We stopped at…” and “Review…” | A comment belongs to a specific attempt. If the target changes while the teacher types, offer to copy the text. A new warm-up exercise requires teacher confirmation |

The student can also ask “How do I say this?” while working. Once the teacher replies, the pair appears in the vocabulary list. Examples and their history survive a reload. The server returns the schedule and the result of the first answer for the local day. Previewing a training session and practicing freely leave the review interval unchanged.

To assign exercises from vocabulary, the teacher selects up to 20 words and checks the result of `POST /vocabulary/exercise-previews`. After confirmation, `POST /vocabulary/exercise-batches` sends the original selection and the `confirmed` array with the reviewed `prompt` and `accepted` values. The server rechecks the entire vocabulary available to the student. If even an unselected entry changes the result, `409 vocabulary.preview_changed` triggers a fresh preview and a request for confirmation. If the response is lost, retry the original command with the same key. Open the current lesson using the returned `lesson_id`. If it is `null`, confirm creation without showing a navigation button.

## Client structure

`frontend/src` uses React and strict TypeScript. The application assembles pages from modules. Each arrow points from the importing code to its dependency.

```mermaid
flowchart TD
    app["app · Routes, session, QueryClient"] --> page["app · Lesson page"]
    page --> room["classroom · Room, whiteboard, chat, call"]
    page --> content["content · Blocks and library"]
    page --> practice["practice · Answer, attempts, review"]
    page --> words["vocabulary · Question and vocabulary list"]
    room --> common["shared · UI, transport, time and devices"]
    content --> common
    practice --> common
    words --> common
    common --> generated["shared/api/generated · OpenAPI types"]
```

| Directory | Responsibilities and boundaries |
| --- | --- |
| `app/` | Entry point, error screen, role-specific routes, Back navigation, creation and cleanup of `QueryClient`. A page combines data from different modules and passes typed props and handlers. Load large screens and call tools on demand |
| `features/<name>/` | `api/` holds query keys and DTO mappings, `model/` contains state transitions and hooks, and `ui/` contains components. External imports go only through `index.ts`. An exercise component receives one block and its associated assignment. It never loads the entire dashboard |
| `shared/` | `api/` configures the HTTP client, `ui/` provides buttons, fields, messages, dialogs and theme tokens, and `lib/` handles time formatting and device capture. It has no dependencies on `features` or `app` |

The page connects peer modules through their public interfaces. For example, `classroom` signals when to refetch the room, while `practice` accepts an authorized assignment and reports a changed result. Neither module can access the other’s internal stores. When two forms share code, first extract a pure component or function. Domain checks stay on the server.

Other sections follow the same boundaries. `identity` handles sign-in, the dashboard and the support panel. `planning` owns the calendar and study plan. `progress` combines mistakes, warm-ups and reports, `billing` handles payments, and `notifications` handles notifications and read status. `media` provides file selection, upload and playback. `integrations` displays permissions, connection setup and review of proposed materials. An import from chat remains a draft until the teacher explicitly decides to apply it. On the connections page, the teacher selects a shared tunnel or sets up a personal one and copies the instructions and test request. The client displays the connection and OAuth grant separately. For managed tunnels, the teacher and support administrator receive a numeric version. On an update or deletion conflict, the client refetches the list and requires fresh confirmation. Never cache an entered secret or resend it automatically.

## Server contract and isolation

1. The Django Ninja schema in `contracts` defines the types for requests, responses, exercise variants and errors. The `openapi-typescript` generator creates types in `shared/api/generated`. Never edit them by hand. The [build check](engineering.md) detects drift between the schema and the client. Handle every answer variant by `type`. An unknown format blocks submission and prompts the user to update the client.
2. A single wrapper around `openapi-fetch` for `/api/v2` uses same-origin session cookies, `AbortSignal`, disabled HTTP caching and a command key from the queue where required. `GET /session` initializes CSRF protection. Send the current `X-CSRFToken` on writes. Distinguish a `{code, message, details}` response, a network failure and an unread result. Forms map error codes to hints and mark fields using `details`. Render material and chat strings as text and allow formatting only through approved elements.
3. Read `GET /me` before requesting teaching data. Use `id` and `role` to choose the teacher, student or support administrator shell. For `support`, create no teaching queries or subscriptions, even on a direct link. Selecting a student, following an old link or changing the URL grants no permissions. Django rechecks every request.
4. To share a screen, the teacher opens a separate `GET /lessons/{id}/preview` view with `role=preview`. Fetch it from the server without filling in data from the regular room. It contains no answer keys, private panel, `call_url`, homework draft, classroom commands or subscriptions. Preview creates no student session. Refetch the regular room on return.

## State ownership

| Owner | Examples | Lifetime |
| --- | --- | --- |
| URL and browser history | Section, lesson and block IDs, month. A route adapter parses saved V1 links. If a block has moved, return to the accessible list | Across navigation and reloads. Keep text, private filters and answers out of the URL |
| TanStack Query | Last confirmed room, assignment, student work, vocabulary, balance and notifications. Separate read keys for chat and whiteboard | In memory for the current session. Never persist the cache or mutation queue to browser storage |
| Editor within a module | Original version, local input, submitted snapshot and UUID, newer server version, conflict. Track student and month for a monthly goal and attempt for a comment | Until confirmation, explicit discard or loss of access. Renders and background GET requests preserve input |
| Component and tab services | Focus, open menu, timer, selected files, recording and call streams. The lesson page owns the call controller | Switching panels keeps the call active. On exit, release capture devices, timers, Blob URLs and subscriptions |

Query keys share the prefix `[sessionGeneration, userId, role]`. The first element is a local counter of session changes. Example suffixes include `["lesson", lessonId, "room"]`, `["lesson", lessonId, "preview"]`, `["assignment", assignmentId]` and `["vocabulary", studentId, filters]`. Preview mode uses only its own key. Normalize the filters. A response for one role must never seed another role’s state.

On sign-out, account change or `401`, stop subscriptions and writes, hide data, cancel reads, increment the generation and clear editors and the cache. Ignore late results from previous generations. When the session changes in another tab, send only a signal to recheck it. On returning from the background, navigating through browser history or reconnecting, verify `/me` before resuming the queue. After a password change, resume only for the same verified user and role if access to the target remains valid.

### Updating without losing input

Use [TanStack Query invalidation](https://tanstack.com/query/latest/docs/framework/react/guides/query-invalidation) by key. A stale cache entry alone never authorizes replacing local input.

- Use one subscription and one read coordinator per open lesson. After `changed`, refetch the room. After `chat` or `board`, refetch the corresponding view. Coalesce duplicate notifications. Individual blocks need no background timers.
- Saving a draft updates the confirmed version of that assignment. If the work status changes, update the work list too. Submission, review, assignment and visibility changes also invalidate related rooms, history, dashboard and notifications. Refetch progress and vocabulary summaries after commands that affect them. An operation receipt cannot replace the current room state.
- Disable TanStack Query’s default automatic retries for writes. The [individual editor queue](realtime.md) manages retries. Save notes via `PATCH /lessons/{id}/notes` with `material_id, field, previous, value`. For “Continue” and “Review”, also send the field’s `expected_profile_version` from the original `TeacherRoom.profile_progress`. On success, update both versions from the response. On an unknown outcome or conflict, refetch the note and the profile card field, keeping local input for comparison. Changes to different profile card fields save independently. When one field conflicts, show both versions. Never transfer a note automatically to a different material.
- The [note editor](../../frontend/src/shared/ui/AutoNote.tsx) starts a write after a 750 ms pause or when the field loses focus. For composition input, wait until the characters are committed. The next edit to the same field uses the version returned by the previous write. [Profile details and notes](../../frontend/src/features/identity/ui/Students.tsx) share a queue for the profile card version while retaining the original version of each field being edited. A report draft belongs to a student and month. Preview becomes available once the server confirms the text.
- Selected files and recordings stay in tab memory until submission. Show “Answer saved without files”. For submissions with files, send `multipart/form-data` with JSON in `payload` and repeated `attachments` parts. For `answer.type=voice`, use a separate `audio` part. When switching assignments while access remains valid, stop recording, let the student download their local draft and explain that they need to select the files again. Never attach them automatically to the new assignment. Playing a historical recording requires a new authorized request.

## Appearance and acceptance criteria

Start with the [V1 design](../../legacy/docs/experience.md). Use background `#F6F6F0`, a white sheet, text `#18312C`, primary action `#175B49` and a private “Only me” panel with a lock on `#FFF2CA`. Theme variables define colors and sizes. A translation catalog supplies strings. A Russian interface places no restrictions on the language of the material. On wide screens, give the exercise two thirds of the workspace and keep the teacher panel alongside it. Keep connection status and microphone controls accessible while scrolling.

At 360 px, use one column. Keep the sentence, field, save status and button together in reading order. When the keyboard opens, adjust the visible viewport and scroll the field into view. The teacher panel opens separately. Calculate visible block numbers for the current participant and navigate by stable ID. Arrow keys and Enter work in the block list. “Move up” and “Move down” provide alternatives to dragging. Closing a dialog restores focus. Use `role=status` for save status and `role=alert` for errors. Honor reduced motion preferences for the panda as well. It reacts only to a new successful attempt.

Test every migrated page with a long topic, at 200% zoom, with a keyboard, on a phone and alongside a video call. The page must avoid horizontal scrolling and keep submission controls unobstructed. Compare against the [V1 browser scenarios](../../legacy/infra/browser_cycle.py) `check_block_navigation`, `check_builder`, `check_toolkit`, `check_replaced_question`, `check_continuity`, `check_dictionary_retry`, `check_word_homework` and `check_support`. V2 adds checks for network response and cache contents on role changes, a late response after sign-out and the absence of classroom requests in preview.
