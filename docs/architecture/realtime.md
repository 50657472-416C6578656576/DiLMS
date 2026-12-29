# Lesson synchronization and calls

[R0 overview](overview.md) · [Client](frontend.md) · [HTTP API](api.md) · [Access control](authorization.md)

PostgreSQL stores the confirmed state in DiLMS 2.0. Clients read and update lessons, answers, the whiteboard and chat over HTTP. A room notification tells the client to fetch the state it can currently access. The teacher and student use a second, bidirectional channel for WebRTC negotiation. Saving and automatically checking answers both work without an open video classroom.

## From student input to the teacher’s screen

```mermaid
sequenceDiagram
    participant P as Student
    participant H as Django Ninja
    participant D as PostgreSQL
    participant W as Channels and Redis
    participant T as Teacher
    T->>W: Subscribe to the room
    W-->>T: ready after access checks and subscription
    T->>H: GET room
    H-->>T: Teacher view
    P->>H: PUT draft, version 6, key A
    H->>D: Check access and version, save draft and receipt
    D-->>H: COMMIT, version 7
    par Write acknowledgment
        H-->>P: Version 7 and status
    and Notification after commit
        H->>W: Rooms sharing the material have changed
        W-->>T: changed
        T->>H: GET room with current permissions
        H-->>T: Classwork answer at version 7 or later
    end
```

This is the `classwork` flow. For `homework`, every subsequent read by the teacher returns only accessible submitted attempts, even after the teacher returns the work for revision. The teacher never receives the new homework draft text or files selected on the student’s phone. Check access to earlier work separately. The [access matrix](authorization.md) defines the fields in each view.

## Editor state machine

The queue is keyed by the current user and `assignment_id`. Only one write can be in flight per queue, even when two components on the page display the same assignment. Tabs work independently. Each assignment has a server-side `version`. For an additional step, the same queue tracks `step` and a separate `adaptation.version`. Saves and submissions through `/assignments/{id}/steps/{step}/…` send that version as `expected_version`. Use the receipt to advance the confirmed branch version. The room has no overall version. The classroom `epoch`, chat cursor and whiteboard revision are independent of the answer version.

| State | Action and transition |
| --- | --- |
| Saved | The editor knows the confirmed value and version. Typing updates the local text immediately. Selecting an option triggers an immediate write. Save text after 300 ms of inactivity or at most 650 ms after the first keystroke in a burst. Wait for keyboard composition to finish before sending |
| Unsaved changes | Start `flush` immediately on blur, when the tab goes into the background and before submission. While offline, show “Offline” and keep the latest value in memory |
| Saving | Freeze the target, `expected_version`, typed `answer` and a new UUID for `Idempotency-Key`. Call `PUT /assignments/{id}/draft`. Subsequent keystrokes update only local input. On receipt, advance the confirmed baseline and send any remaining edits with the new version and a new key. Show “Saved” when the queue is empty and the visible input is confirmed |
| Submitting | “Check” and “Submit” wait for `flush` to finish all writes. Capture the value to submit and the selected files. `POST /assignments/{id}/attempts` sends this answer, the current `expected_version` and a separate UUID. A second click joins the same operation |
| Outcome unknown | A timeout, disconnect, unread response or 5xx error may have occurred after commit. Keep the exact snapshot and key. Check access, fetch the assignment again and allow the same command to be retried. Wait for confirmation before starting a new command |
| Conflict | On `409 assignment.version_conflict`, fetch the assignment again. Show the local and server versions. “Load from server” discards the local change. “Keep my version” is available only if the same assignment is still editable. It creates a new command based on the displayed version |

When connectivity returns, wait for the pending request to finish or time out. Retry text drafts automatically with a bounded delay between attempts. For a submission with an unknown outcome, show “Checking submission” and offer a retry button after reconciliation. The error `409 command.key_reused` means the same key was used with different content. Stop automatic retries, request fresh data and show the error. On `422`, let the user correct the field. On `429` and `503`, honor `Retry-After` and limit the number of retries. Handle access errors before conflicts.

### Lost acknowledgments and concurrent tabs

Consider a separate homework assignment with an incorrect answer. The phone has version 7 after saving the draft with key A. The letters A and B represent different UUIDs.

1. The phone submits an attempt with key B against version 7. The server records the attempt, version 8 and a `CommandReceipt` in one transaction. The connection drops before the response arrives. The student types a correction in the meantime.
2. On recovery, `GET /assignments/{id}` returns `attempts[].receipt` to the student who submitted the answer. A match with B confirms the submission even if a newer version already exists. Remove only the submitted set of files from the form. If our attempt was the only change, the version advanced to 8 and the server allows corrections, save the new input as a draft based on version 8. An additional change in another tab requires reconciliation. A closed assignment cannot be submitted again.
3. If the read returns no matching receipt, the outcome is still unknown. Retry B with the original target, version 7, answer and the same attachments. After checking current access, the server looks up the receipt by actor, operation and key and compares its contents **before** checking the expected version. On a match, it returns the previous result. Two simultaneous submissions with B produce one attempt. A lost PUT follows the same sequence with key A. Matching text alone cannot confirm submission.
4. If the laptop independently wrote a different version 8 and B never ran, retrying B results in a conflict. Never change `expected_version` automatically. If the teacher assigned the work as homework or corrected the prompt, the old ID remains in history. Stop its queue and offer to save any available local text separately. Load the new assignment independently.

When navigating away with unconfirmed changes, warn the user about potential data loss, including when navigating back through browser history. Saving when the tab becomes hidden is a best-effort operation. A phone may unload the page without firing a close event. On restart, restore the server-confirmed draft and history without automatically creating an attempt. The browser keeps no persistent log of answers, files or submission keys.

## Room notifications

**The connection** at `/ws/v2/rooms/{lesson_id}` requires WSS, an allowed Origin and a valid Django session. Before subscribing, the server checks access as it would for `GET /lessons/{id}/room`. The teacher can prepare an unpublished lesson. Students need their own active profile and access to a lesson with published material. Other students, support administrators and MCP clients cannot connect. The preview uses a separate HTTP read.

The server subscribes the connection to internal groups for the lesson and the account and rechecks access before sending. Exactly four messages may be sent to the browser. The client sends no application messages. Attempting to write closes the connection with code `4400`.

| JSON | Recipient action |
| --- | --- |
| `{"type":"ready"}` | Perform the initial read after subscribing or reconcile data after reconnecting |
| `{"type":"changed"}` | Fetch the room again. Compare assignment statuses and refresh dependent lists as needed |
| `{"type":"board"}` | Fetch whiteboard changes since its last confirmed revision |
| `{"type":"chat"}` | Fetch outstanding chat changes, including deletions of older messages |

Publish through `transaction.on_commit` with a timeout. Rollbacks and retries resolved from a receipt generate no events. For a shared change to material or an assignment, include all lessons linked before and after the change. Whiteboard and chat events belong to a single lesson. Saving private homework input without a status change generates no event. Send `changed` for a status transition visible to both participants. Saving a private note sends no notification to the student. Notifications contain no block IDs, text, keys, grades, names or links. The revocation event is internal to Channels.

### Reconciliation and revocation

- **First 100 ms.** If `ready` has not arrived by then, start a fallback GET. When a late `ready` arrives, reconcile again to close the gap between the read and subscription. While a GET is in flight, additional signals set a single flag to request another read. Let the current read finish even during continuous input.
- **Ordering.** Before a local write, mark reads already in flight as stale. Discard late results from a different route, mode or session generation. Run deferred reconciliation after the write. Never roll back the answer version for a given ID. If an assignment disappears from the latest authorized room response, that takes precedence over an older cache entry. If a read conflicts with a pending command, resolve the command’s outcome first while preserving local input.
- **Redis or socket failure.** A saved answer remains confirmed. While the tab is visible and the network is available, poll over HTTP every 2 seconds without a WebSocket and reconcile every 20 seconds with a WebSocket. This handles lost, duplicated and out-of-order signals. Reconcile open chat and whiteboard views as well. Reconnect with increasing delays from 1 to 30 seconds and random jitter. Check the session and data immediately on `online` and when the tab returns to the foreground.
- **Revocation.** After sign-out, a password change, student archival, hiding material or deleting a lesson, the server notifies affected connections and rechecks the current session and permissions before delivery and periodically while idle. Loss of access closes the subscription with `4403`. A rejection before the WebSocket handshake completes may look like a network failure to the browser. When reconnecting, first check `/me` and room access over HTTP.
- **Check results.** If an account change is suspected, pause submissions and close the private view until reconciliation. A `401` ends the local session. On a `403` or `404` during a read, remove the inaccessible resource, related data, editors, temporary files and subscriptions. If only the operation is forbidden, fetch the authorized view again. Restored access requires a fresh GET. When the server is unreachable, it cannot instantly revoke data already displayed.

## Classroom for a single lesson

Classroom and call HTTP paths are relative to `/api/v2/lessons/{id}`. For users with classroom access, the `classroom` field contains `open, epoch, until, relay`. The preview omits this field. After the classroom closes, participants can still read confirmed chat and whiteboard data while the same published lesson remains accessible outside the trash and the profile stays active.

The teacher opens or closes the classroom via `POST /classroom` with the lesson’s `open, epoch, expected_version` and the `Idempotency-Key` header. Opening it requires `planned` status, published material and an active student. A session lasts up to 135 minutes. A new session changes `epoch`. Rescheduling, a status change, hiding material, archiving a profile or deleting a lesson ends the session. The server checks expiration on every write, even without a background job. One participant leaving the call keeps the classroom open. Closing the classroom neither marks the lesson as completed nor charges for it.

Chat and whiteboard commands require `epoch`, `expected_role` and a UUID in `Idempotency-Key`. Under lock, the server rechecks the session, the teacher–student pair and the lesson state. An old session or a role change prevents a delayed command from taking effect. On conflict, the client fetches the state again and asks the user to decide again. Retrying a confirmed command adds no action to the log.

| Resource | Reading and recovery | Writing |
| --- | --- | --- |
| Chat | `GET /chat` returns the latest messages, `cursor` and `more`. Page through history with `?before={id}` without changing the cursor. Use `?after={revision}` to fetch changes in revision order until `more` is false. Merge by ID, keeping the higher revision | `POST /chat` accepts up to 2000 plain-text characters in `text`. The author and teacher may call `POST /chat/{message_id}/delete`. Deletion advances the revision and leaves `text=null`. Neither a retry nor a late history page can restore deleted text |
| Whiteboard | `GET /board?after={revision}` returns `revision, generation, reset, changes`. The revision is the ID of the last action on this whiteboard. The generation is the ID of the last clear action. Both start at 0. On `reset`, replace the canvas with the snapshot. Otherwise, apply changes in order | `POST /board/actions` takes `after, generation, kind, payload` in addition to the common fields. Send `stroke` when the stroke ends and `text` when input is complete. `undo` targets the caller’s latest visible action. The teacher can use `clear` after confirming the current revision |

Capture the cursor for the first chat page before querying messages. Advance the cursor for a batch of changes only through processed revisions. For the whiteboard, use the same upper bound when fetching actions and undo operations. Two new strokes in the same generation can share a base revision. Reject a late stroke after a clear and a repeated undo that would remove a different mark based on a stale view. If the server does not recognize the cursor, start with a full read.

## WebRTC signaling

1. Only a user action can prompt the browser to request device access or join without devices. Acquire an exclusive Web Lock across tabs sharing the same origin and browser profile for calls, recording or playing a private draft. Without the lock, the corresponding actions are unavailable. The lesson and the external HTTPS link remain usable.
2. A CSRF-protected `POST /calls/join` request with `epoch` returns a `ticket` and `config` with short-lived ICE settings. The temporary ticket requires no `Idempotency-Key`. Rejoining replaces an unused ticket. If the seat for the same role is occupied, the server returns `409`. Each pair has two seats, one per role.
3. The browser opens `/ws/v2/calls/{lesson_id}` with Origin and session checks. The first frame contains only the `ticket` field. The ticket is valid for 45 seconds and bound to the user, session, role, lesson and `epoch`. The database stores hashes of the ticket and session ID. Redeem the ticket once under lock. Keep it out of URLs, caches and logs.

| Message | Direction and validation |
| --- | --- |
| `ready`, `peer` | The server confirms entry and sends the other seat’s temporary ID in `peer`, or `null` when the peer leaves. A peer change closes the previous `RTCPeerConnection` and clears the ICE queue |
| `offer`, `answer` | The teacher creates one offer and the student answers. Both messages use `peer, sdp`. Before forwarding, the server checks the role and verifies that the sender and recipient both hold active seats. On receipt, `peer` identifies the sender |
| `ice`, `media` | Both participants send `peer` and either an ICE candidate in `candidate` or the flags `mic, camera, screen, sound`. Until the remote description is set, candidates wait in a queue specific to their connection. Discard delayed signals from a previous seat |
| `ping`, `pong` | Every 8 seconds the server checks the session, access, `epoch` and seat, and the client replies. If the ticket or a reply is missing by the next check, close with `4408`. The seat lease lasts 26 seconds. A stale disconnect handler can remove only its own seat and channel |

Accept only JSON of the specified shape, up to 32 KiB and at most 96 frames per 10 seconds per connection. Close with `4400` for a format violation, `4429` for exceeding the rate limit and `4403` for loss of access. On revocation, signaling failure or 20 seconds without a sign of connectivity, the standard client closes the connection, stops all tracks and releases the devices. The user must rejoin to return. Screen sharing must be restarted manually. Stopping it restores the prior camera state.

Only signaling passes through Django. Keep audio, video, SDP and ICE out of logs and the database. If TURN is mandatory, a relay failure must never allow direct transmission. Once modified WebRTC clients have connected, the server cannot guarantee that it can forcibly stop their media stream. The [virtual classroom guide](../../legacy/docs/virtual-class.md) describes limitations and device checks.

## How to verify the implementation

**The classroom target is p95 latency below 1 second from student input to display on the teacher’s screen under healthy network conditions.** Use two visible Playwright contexts on one host. Use a shared test clock to record when input occurs and when the corresponding change appears on the rendered screen. Type synthetic text with a progressively longer prefix. If several changes are coalesced, assign each change the time of the first displayed snapshot that includes it. Count losses and timeouts as violations and measure recovery after disconnection separately. The [engineering plan](engineering.md) specifies test conditions and repeatability. On a deployed installation, measure write, notification and reread latency and count conflicts, disconnects and switches to polling. Exclude text, files and frame contents from metrics.

| V1 reference | What to repeat in V2 with the new URLs and schemas |
| --- | --- |
| [Events](../../legacy/apps/backend/studio/tests/test_events.py), [lesson cycle](../../legacy/apps/backend/studio/tests/test_cycle.py) | Test two authorized clients, an unrelated student, a support administrator, a disallowed Origin and session expiration. Add a Redis failure before notification, duplicate events and revocation while idle |
| [Versions](../../legacy/apps/backend/studio/tests/test_versions.py), [voice answers](../../legacy/apps/backend/studio/tests/test_voice.py), [profile fields](../../legacy/apps/backend/studio/tests/test_student_fields.py) | Test concurrent input and changes to the assignment and permissions during upload. The student keeps the local correction and the teacher receives no homework draft |
| [Classroom](../../legacy/apps/backend/studio/tests/test_class_access.py), [chat](../../legacy/apps/backend/studio/tests/test_chat.py), [whiteboard](../../legacy/apps/backend/studio/tests/test_board.py), [call](../../legacy/apps/backend/studio/tests/test_calls.py) | Check a stale session, delayed clear and undo operations, deletion outside the current page, a role change, a second seat, an expired ticket, stale ICE candidates and a disconnect after rejoining |
| [Browser cycle](../../legacy/infra/browser_cycle.py) | In `check_toolkit`, test saving after a disconnect and reload, a lost response after a commit with files and typing before the receipt arrives. In `check_virtual_class`, test rejoining and stopping devices. Separately reproduce a network change and a tab unload on a phone |
