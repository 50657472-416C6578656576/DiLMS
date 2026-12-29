# From the first exercise to the pilot

> This is the original pilot plan and its acceptance criteria for real lessons. The estimates below date from the design phase. The [README](../README.md) lists current features. See also the [17-part roadmap](roadmap.md).

**Success criterion.** A teacher runs two consecutive lessons with the same student. Between lessons, the student submits homework from a phone. At the start of the second lesson, the teacher can see what the student did independently, where they needed help and which question to start with. The LMS covers the entire cycle except for video calls.

## Scope of the first release

| Task | Pilot scope | Deferred work |
| --- | --- | --- |
| Personal dashboards | Private invitation, sign-in, a profile with level, goal and time zone, history and archive | Self-registration is unnecessary. An extended profile and import can follow later |
| Calendar and curriculum | Monthly goal, ordered topics, meetings on selected weekdays for a chosen month, one-off lessons, rescheduling, cancellation, status and durations of up to 120 minutes | Open-ended series, complex exceptions, notifications and Google Calendar synchronization |
| Builder | Formatted text, links, images or PDFs, single and multiple choice, gap-fill, sentence building, error correction, open and voice answers. Block timing, selection and copying, lesson templates and an exercise bank | A large media library, listening exercises, a role-play builder, dictation and drag and drop |
| Collaborative lesson | The teacher reveals a block, the student answers and the teacher sees the changes. The teacher writes the shared lesson notes and both participants can read them | Simultaneous editing of the same text, chat and drawing |
| [Personal vocabulary](../README.md#personal-vocabulary) | The student and teacher add words, definitions, accepted answers and examples with history. The student asks questions and practices. The teacher sees the results and builds exercises for warm-ups or homework | Pronunciation audio, automatic translation, phonetic transcription and collocation suggestions |
| Homework | Create an assignment or continue an exercise from class, set a due date, save a draft, review the work, leave feedback and return an individual answer | Complex learning paths, pronunciation assessment, email and push notifications |
| Teacher panel | Answer key, private note, “Continue from…”, “What to review” and student preview | A timer for each block, aggregate analytics and reports |
| Call | A link in the student profile with an optional meeting override. The button opens a new tab. The lesson remains usable without a link | A built-in media room, screen sharing with audio and recording |

A small addition to the pilot is a manual “Add to warm-up” flag linked to the original answer. This lets us test the value of review before developing an adaptive engine.

## Work breakdown

Each stage ends with a browser demo. The estimates below are in working days for one developer covering both parts of the application, including tests. They assume hosting is ready, the initial release supports one interface language and there are no existing courses to migrate. Revisit the estimates after the first stage.

| Stage | Demo outcome | Estimate |
| --- | --- | ---: |
| 1. Two browsers, one exercise | In a test installation, the teacher and student sign in with separate accounts. The teacher reveals a prepared gap-fill exercise. The student types, closes the tab and returns. The answer is saved. Another student receives neither the lesson nor the event | 4–6 days |
| 2. From invitation to meeting | The teacher configures the studio profile, invites a student, plans the month and reschedules one lesson. Both participants see their local time and open the same link | 4–6 days |
| 3. Preparing and running a lesson | The teacher builds a lesson without developer assistance. Block versions, files, preview, block reveal and two separate notes areas work. The teacher saves where the lesson ended | 5–8 days |
| 4. From answer to warm-up | The student continues the classwork at home, sees the automatic grading result and submits an open answer. The teacher returns it for revision and selects an example for the next lesson | 5–8 days |
| 5. Pilot installation | Set up HTTPS and backups, perform a trial restore, check permissions and request retries, verify the mobile layout, rehearse a lesson and fix blocking issues | 3–5 days |

**Total of 21–33 working days** to reach a pilot installation under these assumptions. Allow extra time for feedback between real lessons. If the schedule gets tighter, first replace file uploads with links and date generation with meeting copying. Preserving answers and checking permissions remain mandatory.

## First development task

Build one end-to-end workflow from the teacher's click to a saved answer. The starter data includes a teacher, two fictional students, a lesson and one hidden question, *The app doesn’t ___ after the update.*

1. Set up the repository structure, migrations and a repeatable way to load demo data. Start PostgreSQL and Redis. Use the same services for tests in CI.
2. Implement sign-in and separate lesson responses for the two roles. Until the teacher reveals the block, the student must not receive even the question text. The second student cannot subscribe to events.
3. Connect block reveal, autosave and teacher notifications. The UI distinguishes “Saving”, “Saved” and “Offline”.
4. Using two independent Playwright contexts, verify that the teacher can see the student's input without refreshing the page. Verify access denial in a third context. Then disconnect, reconnect and compare the values with the database.

This stage tests the highest-risk part of the workflow. The builder replaces the preloaded question in stage 3.

## Pilot acceptance criteria

| Test | Expected result |
| --- | --- |
| Eight lessons on Tuesdays and Thursdays in February 2027 | On February 9, 12:00 in Almaty appears as 10:00 in Moscow. Moving one lesson to a free slot and extending it to 120 minutes leaves the other seven meetings unchanged. The homework due date changes separately |
| Two topics swap places | The order of future lessons changes. Past lessons, attempts and published materials stay in place |
| Three accounts, including an unrelated student | Another student's materials are inaccessible through direct links, lists, search, files and WebSocket. Network responses for the assigned student contain no private fields. Archiving the student also terminates an existing subscription |
| The student types during a lesson | On a healthy network, the target latency from input to display on the teacher's screen is less than one second for 95% of changes. Reloading shows the last confirmed version |
| The teacher adds a phrase during the lesson and the student writes two examples on a phone | After reloading, both participants see the examples and can edit them and view the previous version. Another student and the support administrator have no access to the vocabulary |
| The teacher assigns an exercise as homework | “Continue” keeps the existing input. “Start fresh” leaves the answer blank and keeps the original work history available to the teacher |
| The student finishes on a phone and taps “Submit” twice | Once saved on the laptop, the current text is available on the phone. Repeating the request with the same identifier produces a single submission. A stale tab cannot overwrite a newer answer |
| The student enters `  open  ` and then checks an open answer | Leading and trailing spaces do not affect grading. The open answer appears as awaiting review. Returning one answer leaves the others intact |
| A mistake is followed by a hint and another attempt | The first attempt is stored separately. The teacher sees when the student received help and can move the example to the warm-up. The student can finish the work even when no hint or additional exercises are available |
| AI is off and the call link fails to open | The lesson, notes, answer entry, automatic grading and submission remain available. The teacher can replace the link |
| The installation is restored on a clean server | User logins, material associations, file privacy, attempts and notes are preserved. A subsequent launch with different settings exposes no data from the first installation |

## After two lessons

Ask the teacher which tasks required other services, how long preparation took and where they lost the thread of the lesson. Ask the student whether they could continue on a phone and whether it was clear exactly what the teacher could see. Use the answers to prioritize the next steps.

1. **Prepare faster.** Templates without personal data, an exercise bank organized by skill, two additional examples after a mistake, a brief summary and [AI-assisted drafts](ai.md). If lessons regularly require manual annotation, build the whiteboard first.
2. **Work in one window.** Start with a whiteboard that saves its contents, then add built-in video calls with a fallback link. Test audio, devices, network quality and call duration separately. [Setup instructions](architecture.md#media).
3. **Track progress.** Add a mistake log, independent practice beyond vocabulary, audio and more advanced exercises. Compare independent attempts at the same skill at the beginning and end of the month.
4. **Reduce administrative work.** Reminders, recurring calendar events, export, a report, interface localization and a dark theme. For payment tracking, keep a ledger of credits, debits and adjustments by student and currency. Marking a meeting as completed twice must never deduct a second lesson.
