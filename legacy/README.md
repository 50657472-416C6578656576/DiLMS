# DiLMS — V1

This is the archived version of the studio. Its interface remains in Russian. The V1 documentation translates control labels into English for reference. Start in the repository root and run `cd legacy` before using the commands below. [The main V2 release](../README.md) runs separately.

[![DiLMS V1](https://github.com/50657472-416C6578656576/DiLMS/actions/workflows/legacy.yml/badge.svg)](https://github.com/50657472-416C6578656576/DiLMS/actions/workflows/legacy.yml)

DiLMS is a personal LMS for one-to-one English lessons. Each installation serves one teacher. Students join by invitation. A separate support administrator account has no access to learning materials. In settings, the teacher can change the studio name, sign-in page tagline, profile, time zone and lesson duration, and turn off the panda.

![Teacher dashboard with the schedule and next lesson](docs/screenshots/today.png)

[Teacher's view of the classroom](docs/screenshots/lesson.png) · [Exercise on a student's phone](docs/screenshots/homework.png)

These screenshots were captured in Chromium during the [browser test](infra/browser_cycle.py) using fictional accounts.

[What works and what comes next in the 17-part roadmap](docs/roadmap.md)


[Adaptive homework](docs/roadmap.md) supports hints, an explanation, two or three teacher-reviewed examples and a warm-up based on mistakes. Students can start with one priority exercise on the home page.

## A lesson from start to finish

1. **Preparation.** Add a student, send a one-time invitation and schedule a lesson. For a series, choose a month and weekdays. The calendar checks for conflicts.
2. **Class.** In a published lesson, click **Open classroom**. Use the built-in call, whiteboard and chat, or an external link. Build the lesson from text, links, images, PDFs and exercises. Reveal blocks one at a time. In class, the teacher sees the student type an answer.
3. **Homework.** Assign an exercise as homework with a due date. Only the student can now see the draft. Gap-fill and choice questions support automatic grading. For an open answer, the teacher can leave feedback and return it for revision.
4. **Next meeting.** Save the shared summary separately from private notes. Flag a difficult question for the warm-up. The history retains attempts and hint usage.

In the student profile, you can schedule up to 52 weekly lessons and move future meetings together. Review the date list first. In the classroom, the teacher has a timer that can be paused. Notes save automatically. If the connection drops, wait for save confirmation before leaving. The bell shows reminders within the studio.

In the student profile, open **Curriculum → Lesson plan**. Only the teacher sees the goals, grammar, vocabulary, skills, materials, expected outcome and homework plan. To transfer topics, choose **Copy curriculum**, a student and a month. Select the lessons, adjust dates, topics and plans, click **Check curriculum** and confirm creation. Copies stay hidden until publication. The monthly goal is copied only if selected and becomes visible to the student immediately. You can transfer learning blocks separately through the library. Answers, attachments, call links, grades, private notes and payment history stay in the original profile.

To remove one meeting, click the trash icon next to the lesson or **Delete lesson** in its settings. Check the date and choose **Move to trash**. The other meetings in the series stay in place. To bring it back, open **Calendar → Trash**, find the lesson and click **Restore**. If the time slot is occupied, free it first. Linked words and questions reappear with the lesson.

To start tracking payments, set a rate in the profile. Enter the amount received and the number of lessons paid for. Completing a lesson deducts one lesson from the balance. Canceling it returns the credit. Lessons completed before the rate was set incur no retroactive deductions. An adjustment changes the lesson count. **Payments** shows monthly receipts by currency. The service performs no banking transactions.

To compare two pieces of work in a month, tag different assignments with the same skill, such as Reading. Open **Progress** in the profile. You can grade an individual attempt from 0 to 100 and flag a test. Below, save a report draft, review it and publish it. The student gets a notification and finds the report in **My progress**. Under **Practice**, students can repeat assignments they have already completed.

This is a pilot release. For calls over a network, configure the [virtual classroom and TURN](docs/virtual-class.md). Running the LMS requires no paid API keys.

### Changing a password

Teachers and students open **Settings → Change password**. The support administrator uses **Change password** in the support panel. Enter the current password and the new password twice (10 to 128 characters). The session in this browser stays active. All other sessions for the account end. Revoke MCP connections separately under **Materials from chat**.

### Time differences

In the teacher dashboard, the label next to a student's name shows the difference from your time zone. For example, **+2 h** means that when it is 10:00 for you, it is 12:00 for the student. The student list and profile show the current difference. The schedule shows the difference at the start of the lesson. If it changes during the month, check each selected date in the plan. The browser estimates offsets for new dates. Profiles and saved lessons use the server's time zone rules.

### Builder and library

You can assign a hidden exercise in a published lesson directly as homework. Click **Assign homework**, set the options and select **Reveal and assign**. The student sees the exercise only after you confirm.

Open a lesson and click **Add block**. Text supports subheadings, lists, bold, italics and color highlighting. Set the time for a block in minutes. The plan totals in-class exercise time, shows time remaining or over budget and counts blocks without estimates separately.

- **Multiple answers** checks the entire set of selected options. **Put in order** shuffles the entered parts of a phrase or text. Use the arrows between selected parts to swap them. **Correct the mistake** accepts any correction specified by the teacher.
- **Table** displays learning material. Enter 2 to 6 headings and up to 19 rows. In **Match pairs**, enter 2 to 12 pairs. The student matches values from a shuffled column. A **True / False / Not Given** preset is available for single-choice questions.
- **Listening with questions** accepts up to 10 minutes of audio. The browser prepares the recording from a file such as WAV or MP3. Enter 1 to 8 questions and separate accepted answers with `|`. Grading ignores case. All pairs or all answers must be correct to pass. You can assign these exercises as homework and students can repeat them independently.
- **Voice answer** lets a student record up to 10 minutes in class or at home. In **Settings → Voice answer, min**, the teacher sets a limit of 1 to 10 minutes. Imported audio files can be up to 32 MB. Allow the browser to use the microphone or select an audio file. Listen, record again if needed and click **Submit recording**. Until submission, the recording stays in this tab. The teacher can listen, leave feedback and return the assignment. Previous recordings remain in the history.
- In a lesson, **Copy** opens a single block and **Library** lets you select several. Save a lesson template or add an exercise to the bank. Open **Materials → Library** to search, edit and reuse materials. Check the text, answer keys and recipient. Remove personal details from the wording manually. The new lesson receives hidden blocks without previous answers, notes, recordings, due dates or feedback. Add files, links and listening exercises separately.

Attach materials under **Assign homework → Assignment files**. Students can select **Answer files** and can submit files alone for an open answer. For a voice answer, the student submits a recording. Each submission accepts up to five PDF, JPEG, PNG or WebP files totaling up to 10 MB. Files are sent when the teacher assigns the work or the student submits it. The draft saves only text. After resubmission, earlier files remain visible in the attempt history.

On the server, attachments and voice answers use [private S3 storage](docs/storage.md). When upgrading an older installation, first back up and migrate the files as instructed. The local studio uses disk storage.

### Personal vocabulary

Students open **Vocabulary** from the main menu. The teacher opens it from the student profile. During a lesson or homework, the **Vocabulary** button opens a window over the assignment. Words added there are linked to the lesson. Entries from a draft lesson become visible to the student after publication.

Enter an English word and choose **Fill in translation** for an empty field. **Dictionary reference** shows available meanings, phonetic transcriptions and examples. The student's own definitions and examples remain their work. The sources and update procedure for the [local dictionary](docs/lexicon.md) are documented separately. **Search external dictionary** sends only the entered word or phrase to the [Free Dictionary API](https://dictionaryapi.dev/). Click the speaker to hear the pronunciation. You need a local English voice and a modern browser running on HTTPS or localhost.

1. Add a word or phrase, translation, accepted answers and topic. Different meanings of a word can have separate entries.
2. The student writes a definition in English and up to 20 related examples. Both participants can edit them. The example history lets you compare the revised wording with the original.
3. Filter words by topic, lesson, search term or missing fields. If you are unsure of the English equivalent, select **How do I say this?** and enter the phrase in Russian. The teacher sees the question in the student list and adds the answer to the vocabulary. You can withdraw an unanswered question.

**Review words** starts scheduled practice. Choose 5, 10 or 20 words, a translation direction and a format. Mixed practice alternates typing and selecting an answer from the vocabulary. For English answers, students can also work from a definition or fill a gap in their own example. Choose a single format or open self-assessment flashcards.

The first answer determines the next review date in the student's time zone. After a mistake, hint or multiple-choice selection, the word returns tomorrow. Correct answers typed independently gradually increase the interval to 60 days. If two words share a translation, a valid synonym is accepted and the other word returns tomorrow. Results show selections, typed answers and assistance separately. Answer statistics exclude self-assessments. **Free practice** and the teacher's **Practice preview** leave the schedule and statistics unchanged.

**I have five minutes** opens the priority unfinished assignment. If the teacher has not selected one or the student has already completed it, the student can review up to five words. If there are no eligible new words or scheduled reviews, free practice opens.

Students can move their own entries to the **Vocabulary archive** and restore them with their examples and review schedule. The teacher can do this for any of the student's entries. If the teacher archived an entry in a hidden lesson, only that teacher can restore it, even after publishing the lesson. If the same word and translation were added again in the meantime, both entries keep their histories.

**Create assignments** lets the teacher select up to 20 words and a lesson. Review the questions and accepted answers, then confirm the homework assignment or create a hidden warm-up. If examples match, the service tries other examples from the vocabulary. It merges any remaining duplicate questions. Later vocabulary edits leave the generated assignments unchanged.

Other students, the support administrator and MCP clients have no access to the vocabulary itself. Material transferred to a lesson follows that lesson's material permissions.

### Saved for later

Students can bookmark a word or assignment. The highlighter next to an assignment lets them select the first and last words of a passage and refine the text. Under **My work → Saved for later**, they can open the source material, share an individual entry for discussion and revoke access. The teacher opens the list through **Students → Profile → Discuss**. Private bookmarks stay with the student. If the source material is hidden, the student can still revoke previously granted access after refreshing the page.

### Changes during lessons

- When setting the duration, you can see planned minutes, any overrun and the number of blocks without time estimates. The calculation excludes homework.
- If work on an exercise has already started, choose **Correct assignment** in the lesson. The due date and priority stay in place. The student gets a blank field. Earlier answers, feedback and grades remain under **Previous versions**. Answer keys can be edited only in a new version. Adaptive exercises support gap-fill and choice questions and retain reinforcement tasks.
- If the assignment changes during recording, the microphone stops. Download the recording from the open tab and attach it to the new assignment. Wait for the save to finish before moving to another section.

- In the student profile, click **Where we left off…**, **Review**, **Private notes** or **Learning goal**. Save with the button or Ctrl/⌘ + Enter. Escape cancels the edit. The first three fields are hidden from the student. Profile edits leave the lesson history intact.
- Only future unpublished topics without answers or homework can be reordered. When two tabs edit the schedule concurrently, the server rejects stale changes.
- You can change or remove a homework due date independently. The student keeps the entered text and attempt history. Starting a correction returns the assignment to drafts until the next submission.
- Archiving a student ends their sessions and cancels future scheduled meetings. After restoring the profile, you can schedule them again. The history stays in the student profile.

## Preparing materials with ChatGPT

Ask the chat to choose exercises for a lesson and save them in DiLMS. Under **Materials from chat**, you can check answer keys, select exercises and add up to 30 blocks to a lesson or assign homework in one action. The teacher confirms the assignment. The support administrator can suggest a set of exercises. Access to student answers and private notes requires separate permission from the teacher.

The support administrator can [manage OpenAI tunnels](docs/deployment.md#openai-tunnels) in the support panel. For a public studio, use an [OAuth connection](docs/ai.md#remote-connection). If ChatGPT cannot discover the server settings, open **Connect ChatGPT** to [copy settings and get a Client ID](docs/ai.md#manual-oauth-setup). The local studio has two MCP profiles. Without a connection, you can copy the prompt and [import JSON](docs/ai.md#when-mcp-is-unavailable) from the clipboard or a file.

## Running locally

### Three roles in one browser

For everyday development, the demo includes fictional accounts, a café lesson, homework and a follow-up lesson. You need Python 3.13, uv, Node.js 22 and npm. Run these commands from `legacy/`.

```sh
uv sync --locked --python 3.13
npm --prefix apps/frontend ci
npm --prefix apps/mcp ci --ignore-scripts
.venv/bin/python infra/dev.py
```

| Tab | Username | What to check |
|---|---|---|
| [Teacher](http://teacher.localhost:5180/) | `teacher` | Reveal an assignment, watch the student's input and review homework |
| [Student](http://student.localhost:5180/) | `student` | Enter an answer, check the result and submit the work |
| [Support administrator](http://admin.localhost:5180/) | `admin` | Check service health and sessions |

The initial test password for all three accounts is generated on this computer in `.local/playground/password.txt`. Changing a password affects only the selected account. The file stays unchanged. Separate hostnames isolate browser cookies. Users sign in normally and the account determines the role. Chromium opens all three addresses without changes to the hosts file. The servers listen only on 127.0.0.1 on ports 5180, 8010 and 8011. Direct links to the first lesson appear in the terminal after startup.

The client and server reload when you edit the code. Subsequent launches apply migrations and preserve existing lessons and changes. The SQLite database, files and a separate key stay in `.local/playground/`, which Git ignores. Events use the memory of a single process. Press Ctrl+C in the terminal to stop. For an automated check, stop the playground and run `.venv/bin/python infra/test_playground.py`. The test uses a temporary copy.

### Empty studio with initial registration

You need Python 3.13, uv, Node.js 22 and npm. Local single-process operation uses SQLite and in-memory events. Start in `legacy/` in two terminals.

**Server**

```sh
uv sync --locked --python 3.13
source .venv/bin/activate
export SECRET_KEY="$(openssl rand -hex 48)"
export SETUP_TOKEN="$(openssl rand -hex 32)"
export CSRF_TRUSTED_ORIGINS=http://127.0.0.1:5173
python apps/backend/manage.py migrate
printf 'http://127.0.0.1:5173/#setup/%s\n' "$SETUP_TOKEN"
uvicorn config.asgi:application --app-dir apps/backend --host 127.0.0.1 --port 8000 --lifespan off
```

**Client**

```sh
cd apps/frontend
npm ci
npm run dev -- --host 127.0.0.1 --port 5173 --strictPort
```

Open the link from the first terminal and create a teacher account. From then on, sign in on the [home page](http://127.0.0.1:5173). The setup link stops working when the studio is created. To test both roles, open the student invitation in a different browser profile.

### Support administrator

Open the home page in a separate browser profile and choose **Create administrator account → Request access**. In the server environment with the same `SECRET_KEY` and database, run `python apps/backend/manage.py approve_admin CODE`, replacing CODE with the request number from your tab. Click **Check access** and choose a username and password. The support administrator can register before or after the teacher.

The panel shows database and Redis health, student and lesson counts, usernames, last sign-in times and session counts. You can end all sessions for a selected user. Before the studio is created, the support administrator can get a link for the teacher's first sign-in. See [VPS setup](docs/deployment.md#first-sign-in).

## Architecture

```mermaid
flowchart LR
    Teacher[Teacher] --> Web[nginx + React]
    Support[Support administrator] --> Web
    Student[Student] --> Web
    Web -->|HTTP and WebSocket| API[Django ASGI]
    Chat[Chat] -->|HTTPS| Web
    Web -->|/mcp| MCP[Node.js · MCP SDK]
    MCP -->|User token| API
    API --> DB[(PostgreSQL)]
    API <--> Events[(Redis)]
    API --> Media[Private attachments]
```

The client and server build separately. Django handles permissions, scheduling, lessons and assignment review. WebSocket sends a change notification. The client reloads the data it can access over HTTP. Saved answers remain in the database if the connection drops.

## Verification

Stop Uvicorn, then run these commands in the first terminal with the environment active and `SECRET_KEY` set.

```sh
ruff check apps/backend
ruff format --check apps/backend
(cd apps/backend && python manage.py test studio.tests)
(cd apps/frontend && npm run lint && node --experimental-strip-types --test test_time_difference.mjs && npm run build)
npm --prefix apps/mcp test
```

GitHub Actions checks migrations and runs tests with PostgreSQL and Redis. In a separate temporary studio, MCP clients run over stdio and HTTP to check OAuth, permissions and key revocation. Playwright opens four independent browser contexts to verify support administrator setup, teacher invitations, session revocation, student isolation, synchronization, reconnection and homework submission. A separate job starts Docker Compose, checks HTTPS, MCP and WebSocket through nginx and restores a test database backup with current and previous attachments. Server deployment runs separately from CI.

## Documentation

- [Deployment, HTTPS and recovery](docs/deployment.md)
- [Architecture and service boundaries](docs/architecture.md)
- [DiLMS 2.0 technical design · R0](../docs/architecture/overview.md) — target architecture and transition plan that leave the live installation unchanged
- [DiLMS 2.0 implementation · R1–R11](../README.md) — separate installation, automated checks and migration rehearsal
- [Pilot plan and acceptance criteria](docs/mvp.md)
- [Dashboard and lesson design](docs/experience.md)
- [Materials from chat, MCP and JSON import](docs/ai.md)

Use fictional profiles for tests and demos. Never publish student data, invitations, lesson materials, backups or files containing secrets.
