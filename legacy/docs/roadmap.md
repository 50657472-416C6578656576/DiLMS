# Remaining work for the full lesson workflow

This roadmap compares the product with the requirements for one-on-one lessons, the LMS brief and the lesson and homework demo. The table follows the numbering of the original list. It distinguishes working features from acceptance criteria for future releases. Findings from real lessons may change the technical decisions and the order of the stages.

The shortlist for the initial launch contains seven items. Teachers can already invite a student, outline the month, build a lesson, work with the student on one page, assign and review homework, keep private notes and open an external call. After the first mistake, the student can receive a hint and a chance to correct the answer. A repeated mistake can trigger an explanation. These assignments already support separate reinforcement exercises and a follow-up check in the next lesson.

## Upcoming releases

### 1. Student question → vocabulary → review · implemented

This workflow comes from sections 10 and 16 and page 6 of the brief.

1. The student selects “How do I say this?” during a lesson or in their vocabulary during the week. They can withdraw the question until the teacher answers. The student list shows the teacher who is waiting for a reply.
2. The teacher enters a natural English equivalent. A single action adds the pair to the vocabulary and closes the question. The link to the lesson stays intact. Repeating the answer with the same pair and lesson preserves the examples and review schedule. A conflict leaves the question open.
3. Both participants can edit definitions and examples, compare earlier versions of sentences and add accepted answers. They can combine topic, lesson and text searches with filters for missing fields.
4. Practice modes include choosing an answer, typing, working from a definition, filling a gap in an example, mixed practice and flashcards. The first answer of the student's local day determines the review interval. At the end, the student can practice difficult words in writing. Free practice and the teacher's preview leave the schedule unchanged.
5. The summary distinguishes recognition, written recall and assistance. These results exclude flashcard self-assessments. Changing a word's meaning starts a new schedule.
6. The teacher selects up to 20 words, reviews the exercises and creates homework or a hidden warm-up. The system merges identical questions. Confirming the same request again creates no duplicates.

Tests cover read and write permissions, hidden lessons, visibility changes while a form is open, network request retries, scheduling and local date changes. The support administrator, other students and MCP clients have no access to the vocabulary. Vocabulary features require no paid APIs.

### 2. Builder and library · implemented

The teacher copies blocks and saves lesson templates and exercises to the library. Copies exclude answers, private notes and feedback. The builder supports text formatting, time planning, multiple choice, sentence building, error correction and voice answers in class and at home. Media files go into private S3-compatible storage that supports cloud migration and restoration from backups.

### 3. Adaptive homework · implemented

In the “Assign homework” form, the teacher can select one priority assignment per lesson. While it is unfinished, “I have five minutes” appears on the student's home page and under “My work”. Changing the priority leaves the answer intact. The “Skill or topic” field accepts entries such as Past Simple. Exercises created from vocabulary entries automatically receive the “Vocabulary” tag.

Gap-fill and choice exercises include a “Reinforcement after a mistake” checkbox. The teacher enters an explanation, two or three new questions and, optionally, a separate exercise for the next lesson. Material can come from the exercise bank. The system saves the selection when the teacher assigns the work. Editing the template leaves existing assignments unchanged.

1. The student first answers independently. A correct answer ends the exercise. After a mistake, the student sees a prepared hint. A repeated mistake triggers an explanation.
2. Once the student gets the answer right, the examples appear one at a time. The work list still shows a single assignment. Only the student can see drafts. The teacher can leave feedback on any submitted attempt.
3. Mistakes detected by automatic homework grading go into the teacher's private mistake log. It supports manual entry of spoken mistakes, categories, recurring topics, corrections, status and a review date. The “Warm-up based on mistakes” selection for the next lesson accounts for existing assignments and due dates. The new example becomes visible after the teacher reviews it. A successful independent check leaves the original entry intact.

Automation requires no paid API. The teacher controls the difficulty, which student interests to consider, the wording of the rule and the answer keys. The system does not diagnose the cause of an incorrect open answer or use a server-side model to generate new assignments.

### 4. Teacher workspace

The teacher allocates time to blocks and starts a timer in the classroom. Notes, the profile fields for where to resume and what to review, and lesson records save automatically. When two tabs change the same field, the author must resolve the conflict. When rescheduling a series, the teacher reviews every date and decides whether to include meetings that were rescheduled individually.

In-app notifications cover meetings and homework activity. Only the teacher can access the rate and payment ledger. Changing a meeting's status to “Completed” deducts one lesson from the balance. Reversing the change restores the credit. Repeating the same action leaves the balance unchanged.

### 5. Student progress

The student's time zone determines the month. The progress page shows lessons, hours, attendance, homework statuses, vocabulary practice, results, skill trends, recurring mistakes, grades and tests. A comparison requires two different assignments on the same topic, both with first attempts in the selected month. The teacher saves a report draft, reviews it and publishes it. The student receives a notification. In independent practice, students can repeat up to five completed exercises without changing their work history.

### 6. Virtual classroom · implemented

The virtual classroom includes chat, a shared whiteboard and a built-in video call for one teacher–student pair. Participants control their microphone, camera and screen sharing. See [relay deployment and limitations](virtual-class.md). The fallback link opens separately.

### 7. End-to-end lesson checks · implemented

| Scenario | Result |
| --- | --- |
| Busy student | “I have five minutes” opens the priority unfinished assignment. If there is none, the student can review up to five words. |
| Unclear word, assignment or passage | The student can create a private “Saved for later” bookmark, explicitly share it for discussion and revoke access. The system checks whether the source is available and lets the student open it. |
| Time planning | The teacher sees minutes per block, total time and any overrun. Before changing the meeting duration, the teacher can compare the new limit with the plan. |
| Correcting an assignment | The new version keeps the due date and priority. Previous answers, grades, assistance, audio and feedback stay in the history. The next answer applies to the revised wording. |
| Notes and comparison | Autosave guards against stale edits. The teacher can compare two assignments for the same skill in a month and view independent attempts separately. |
| Student examples | The teacher can edit examples while preserving the originals. Restoring an entry from the archive brings back its review schedule and history. |

Django, Node and browser tests cover multiple suitable examples for different words. The browser also tests retrying a lost request after an incorrect option is hidden and returning work that was correct on the first attempt. The browser test defines these scenarios in `check_dictionary_retry`, `check_continuity`, `check_builder`, `check_adaptive` and `check_progress`.

## All 17 sections

[Findings from the everyday workflow review and remaining gaps](usability-review.md)

| No. | Section | Available now | Remaining work |
| --- | --- | --- | --- |
| 1 | Dashboards | Invitations, level, goal, history, private notes, profile archiving and restoration, occupation, interests and preferences | — |
| 2 | Schedule | One-off meetings or a monthly schedule generated by weekday, durations up to 120 minutes, local time, time difference next to the student's name, statuses and rescheduling of individual meetings. Student call link with a per-lesson override. Weekly series, rescheduling history, reminders and a trash folder for restoring individual meetings | Google Calendar synchronization |
| 3 | Curriculum | Monthly goal, topics and publication. The teacher can swap two future unpublished topics for the same student if neither has answers or homework. Private lesson plan, selective copying of topics and plans with a preview of dates and recipient | — |
| 4 | Builder | Formatted text, links, static images, PDFs, tables, listening activities, exercises, ordering, copying, corrected versions and time planning | GIFs, video and embedded media, documents and presentations, reusable cards |
| 5 | Exercises | Single and multiple choice, gap-fill, open answers, voice answers with a studio-configurable limit of up to 10 minutes, sentence building with word rearrangement, sequencing, error correction, hints, matching, True/False/Not Given and listening with questions | Categories, translation, dictation, role-play dialogues and rule explanations |
| 6 | Online lesson | Built-in audio and video calls, screen sharing with audio where supported by the browser, whiteboard and chat, an external link, live answers and the teacher's lesson notes | Collaborative text editing and testing across devices and networks |
| 7 | Teacher panel | Answer keys, student preview, private notes, fields for where to resume and what to review, vocabulary, timer, autosave and logging of spoken mistakes | Teaching tips and additional questions for each block |
| 8 | Homework | Assigning a hidden exercise directly as homework, continuing from class or starting a new attempt, due dates, answer autosave, review, feedback, returns for revision, history, priority, voice answers, submission and review notifications, PDFs and images attached to assignments and attempts | — |
| 9 | Adaptive practice | Automatic grading of closed-ended exercises, a hint, a rule, 2–3 new examples, a summary and a scheduled follow-up check | Personalized selection through an approved draft |
| 10 | Vocabulary | Shared words and phrases, English definitions, student examples, topic, link to the lesson, archive, search, questions, practice, review schedule, results, exercises generated from words for homework and warm-ups, local pronunciation audio, [dictionary suggestions](lexicon.md) and a button for external lookup | More teaching examples, collocations, synonyms and antonyms |
| 11 | Mistake log | Manual entries and homework imports, attempt history, category, correction, recurrence and next review | Automatic classification of open answers |
| 12 | Assistant | External chat, a prompt and JSON import, MCP and teacher review of drafts. Separate permissions for submitted answers and private notes | Workflows for preparing materials from attachments, planning a curriculum, analyzing work and producing summaries and reports. Automatic vocabulary access is outside the plan |
| 13 | Progress | Hours, attendance, homework, exercises, vocabulary, recurring mistakes, tests and work comparisons. Trends for skills and topics tagged by the teacher. Monthly reports | Long-term comparisons across several months |
| 14 | Library | Lesson templates and exercise bank, search, folders, tags, level and exercise type, hidden copies that retain the skill after review | Reusing attachments after checking for personal data |
| 15 | Payments | Transaction ledger, rate and currency per student, one-off payments and lesson packages, balance, adjustments, notifications and monthly income by currency | Ledger export |
| 16 | Independent practice | Lesson notes and manual selection for warm-ups, “How do I say this?” questions, spaced review and free vocabulary practice, practice on completed assignments with repetition of difficult ones, “Saved for later” bookmarks and a five-word review | Automatic summary, an extended 5–10 minute warm-up and workplace role-play scenarios |
| 17 | Interface and reliability | Responsive Russian-language web interface with a light theme, synchronization, answer autosave, versioning for some data, access controls, backup and restore tools | English interface, dark theme, restoration of other deleted materials, PDF export of lessons and reports, verifiable off-site backups |

[Original pilot plan](mvp.md) · [Architecture](architecture.md) · [AI-assisted preparation](ai.md) · [Operations](deployment.md)
