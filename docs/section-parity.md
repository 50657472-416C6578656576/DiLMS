# Checking each section after migration

[Design system](design-system.md) · [Initial review](ux-review.md) · [Comparison with V1](ux-parity.md)

Use the task a person performed in V1 as the baseline, including rarely used actions within a card and behavior after a failure. In Vocabulary, a page-load check alone overlooked four problems. A suggestion had disappeared, getting a translation took an extra step, a column was blank on wide screens and an error remained after a successful retry.

## How to repeat the review

1. List entry points from menus, cards, notifications, dialogs and legacy links. Compare the list with the table below. Each new route needs an owner, a list of permitted roles and a check for returning to the previous screen. You can check a nested action within its parent section.
2. Assign different roles and tasks to independent reviewers who start without prior findings. Start with V1 and fictional data. Record what is visible without scrolling, how many actions it takes to reach the result, which data users enter only once and where cancellation takes them. Repeat the workflow in V2 before reading other reviewers’ findings.
3. For each workflow, test empty and populated states, long text, first use, a narrow screen, keyboard access, errors and retries. For editing, test a lost server response, stale data after changes in another tab, switching students and returning to the screen. Check the other participant’s screen separately and verify that the API withholds restricted data.
4. For each difference, record the role, initial state, actions, V1 result, V2 result and risk. Prioritize data loss and delivery to the wrong recipient, followed by unavailable actions, hard-to-find features and extra steps. Document a specific reason for each difference you keep. A screenshot of an empty list tells you nothing about a populated one.
5. Turn the reproduction steps into a regression test at the appropriate level. Test navigation, visibility and focus in the browser, retries and drafts in components, and permissions and data changes on the server. After integration, a new reviewer repeats the workflow from a fresh sign-in. Record the version, commands, results and limitations in the stage log.

### Paired screenshots

Use only local demo studios with fictional teacher, student and admin profiles, a student and a lesson both with ID 1. In the example below, both demo studios run from the same project checkout on ports 5180 and 5184. For separate checkouts, specify the path to each demo studio’s own password file. Install the frontend dependencies and Chromium for Playwright first. You can set `V2_CHROMIUM_PATH` to the executable path.

```sh
cd frontend
V1_PASSWORD_FILE="$PWD/../legacy/.local/playground/password.txt" \
V2_PASSWORD_FILE="$PWD/../legacy/.local/playground/password.txt" \
V1_PORT=5180 V2_PORT=5184 node tools/compare-ux.mjs
```

The [comparison script](../frontend/tools/compare-ux.mjs) opens only localhost subdomains. It creates a local gallery at `work/section-comparison/index.html`. Click a screenshot to view it at its original size. Pages available only in V2 have one screenshot per viewport width. The script fails on unexpected redirects or if a V2 page overflows the viewport horizontally. Screenshots and demo studio data stay out of Git.

Use the commands from [CI](../.github/workflows/ci.yml) to rerun the checks. The [browser tests](../frontend/tests) include workflows against a real server with a separate database and isolated checks of frontend states using mocked responses. Real cameras, system voices and gestures require a separate run on a device.

## What to check when repeating the migration

| # | Workflow | Success criteria |
|---|---|---|
| 01 | First sign-in, studio creation and invitation | After an error, focus returns to the relevant field and the form retains the input. The student checks their time zone. An invalid time zone leaves the invitation code usable. |
| 02 | Teacher’s day | The schedule distinguishes a cancellation from a day off. The teacher can restore a lesson to the plan, open the payment summary without selecting a student and see priority, skill, overdue status and use of help in the review queue. |
| 03 | Student’s day | The banner for the current or next lesson links to the external call. The old URL disappears after rescheduling. A cancellation appears separately from the next four lessons. |
| 04 | Students and invitations | The teacher can enter a private note when creating a student. The card shows the student’s local time, assignments and “Discuss”. The archive retains the search query and retrying an operation is safe. |
| 05 | Teacher’s schedule | A lesson inherits the meeting link from the profile until someone explicitly replaces it. Drafts are separate for each student. The teacher can show the student the monthly goal from the planning dialog while retaining prepared dates and topics without creating lessons. Before reusing a topic, the teacher sees who will gain access. If publication status changes between selection and creation, the server asks the teacher to recheck the data. Rescheduling a series shows affected dates and exceptions across month boundaries. The trash lists the student’s name and the impact on the balance. |
| 06 | Study plan and copying | The teacher can select several lessons, adapt titles and plans, and verify duration and the time in the recipient’s time zone. Changes to the original require another check. Copies remain hidden from the student until publication. |
| 07 | Builder | Table cells and answer order survive editing. Reshuffling matching pairs or ordering exercises preserves the correct answers. Users can play audio. A lost response leaves the prepared command unchanged. |
| 08 | Materials and library | “From chat” and “Library” each have their own URL. Search covers type and skill. The teacher can preview content before adding it and see the destination lesson on retry. |
| 09 | Teacher’s classroom | The header shows the student and a control for editing the lesson. Preview shows the student’s local time. The plan distinguishes homework from time spent in class. A warning explains that unpublishing will close the classroom. |
| 10 | Student’s classroom | The visible portion of the lesson contains the plan, the assignment and a link back to the original screen. The plan omits inaccessible and unpublished items. |
| 11 | Call, chat and whiteboard | Users can join without devices, enable them later, see camera status and resume playback. Canceling the action to leave preserves chat text. Check the whiteboard for breaks in strokes and verify event order. |
| 12 | Assigning work | The skill, priority, due date and files are clear. The teacher can change priority without reissuing the assignment. Switching students never carries the command over to another student. |
| 13 | Student answer | Students can arrange individual words in order, change a pair, check readiness and see an available hint. An attachment alone counts as an answer. If a conflict occurs while a draft is still available, the files and recording are preserved. |
| 14 | Review | The teacher can see the full queue, homework and warm-ups, including future ones. Opening history preserves feedback in progress and the teacher can copy stale edits. The teacher can compare and remove grades. Selecting a student preserves priority, topic, the help indicator and navigation to the next page of the queue. |
| 15 | Vocabulary and questions | Users can add an entry without a translation and complete it later. Only pressing the button triggers an external request. Retrying pronunciation clears the error. The teacher retains the answer to a withdrawn question. Users cannot select an unavailable lesson. |
| 16 | Practice and word sets | A quick round shows the current step, a hint, “I don’t know”, an explanation and follow-up practice. Free practice omits empty cards and records no results. A lost server response preserves the latest explanation and causes no duplicate review. Before assigning a batch, the teacher sees the hint source, changed words and recipient. |
| 17 | Report and mistakes | The teacher can insert an outline into an empty draft, compare it with the published text and preview it before sending. The log shows the date and lessons with warm-ups. From a student’s monthly progress, the teacher can open the relevant answer and grade it. Older revisions are read-only. The server checks access to the draft and log. |
| 18 | Payments | The overview shows each active student’s balance and separates amounts by currency. Retrying after a failure creates no duplicate ledger entry. |
| 19 | Notifications | The bell opens a dialog over the current screen. On phones, the list scrolls. Users can mark one item or all items as read, retry after a failure and open the specific assignment or report month. |
| 20 | Admin dashboard | On phones, the studio name is legible, password and sign-out controls are visible and the panda retains its proportions. If session revocation fails, the filter stays in place, the result is checked and focus returns to the relevant entry. |
| 21 | Profile | Users can distinguish their username from their display name. They can preview a multiline tagline, check a link and get time zone suggestions. A separate action completes the password change. |
| 22 | Connections | The wizard provides the local MCP URL and a list of connections. On retry, users can check permissions and the date. The support administrator can see when their tunnels last connected. Secrets are shown only once. |
| 23 | Drafts from chat | The interface provides a prompt template, file and clipboard import, list refresh and multiple block selection. After a lost acknowledgment, choosing the same file again creates no duplicate. The support administrator cannot assign work. Once a draft has been applied, its old link provides read-only access to authorized users. |
| 24 | Saved | Each item shows the source and topic. Users can return to the assignment, word or excerpt. The teacher sees only items shared with them. The data disappears when consent is withdrawn or the block is hidden. |
| 25 | Student lessons | The month view shows the goal. The selected day shows lesson times and statuses. Long goals expand on demand. Students can open the full month from an empty day. |
| 26 | Student progress | The published report appears first. Only automatically graded answers count toward the percentage correct. The screen shows multiple-choice and written vocabulary results, homework statuses and canceled lessons. The skills view compares first automatically graded answers given without hints across two months. Opening history requests detailed answers, grades and attachments. |
| 27 | Independent practice | The screen shows one assignment at a time. Hints appear on request and count separately from the lesson grade. Students can retry just their mistakes. When no assignments are active, submitted work is immediately visible. |
| 28 | Navigation between sections | Canceling browser “Back” navigation preserves the entered text and the list URL. A legacy homework link resolves by revision after both assignments are checked. Test bookmarks for Vocabulary, an individual word and a draft. |

## What to reconsider before copying existing behavior

- An external dictionary lookup sends a single word only on request. Statistics do not require loading answer text. Users can inspect an individual attempt through a list with server-side access checks.
- The ChatGPT wizard uses the connection methods configured for V2. Offer legacy dynamic OAuth registration only if the corresponding server route exists. Users can paste materials manually even without a connection.
- Teachers add shared materials from a specific lesson. Assigning work, financial transactions, access changes and publication each require separate confirmation. Saving a private note keeps it private.
- Quick practice retains typed answers as the default. Multiple choice is one step away. Follow-up practice at the end leaves the review interval unchanged.
- Screen sharing alone does not transmit tab audio. Check the warning about this limitation and the microphone state when comparing versions.

For the next pass, record the row number, role, entry URL, viewport width, initial data, action and expected result. Include the steps to reproduce the issue before the fix, a link to the test, a screenshot after the fix and the independent review result. Keep the item open until you have evidence. Add new routes to both the table and the [list of page pairs](../frontend/tools/compare-ux.mjs).
