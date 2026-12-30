# DiLMS studio interface

[Review of 26 workflows](ux-review.md) · [Product acceptance checks](../acceptance.md)

The design builds on V1. The dashboards share a warm paper background, white work surfaces, a dark green cover for the next lesson and the familiar pandas. The layout depends on what the user wants to do.

## Visual language

The [design tokens](../frontend/src/shared/ui/tokens.css) and [shared theme](../frontend/src/app/theme.css) define the studio’s styles. Change studio-wide values there. Keep screen-specific rules in the styles for that screen.

| Purpose | Variables | How to use them |
| --- | --- | --- |
| Separate content from the background | `--bg`, `--paper`, `--line` | Place a white card on a warm background. Use lines to separate rows within a list. |
| Highlight the main action | `--accent`, `--hover`, `--mint` | Use green for the primary button. Highlight the selected item with a mint background and indicate selection through text or control state as well. |
| Highlight a lesson | `--cover`, `--cover-ink`, `--sun` | Show the topic, time, participant and a button to open the lesson. Use a light button on a dark background. |
| Explain consequences | `--private`, `--error`, `--error-bg`, `--focus` | State who can see the entry. Explain each error and how to fix it. Use an outline to indicate focus. |
| Set typography | `--font-ui`, `--font-display`, `--ink`, `--soft` | Use a 16 px system font with a line height of 1.5. Use a serif font on covers and the secondary text color for times and explanations. |
| Space elements | `--space-1`…`--space-6`, `--gutter`, `--card-padding`, `--target` | Use 4 px increments. Side margins and card padding vary with screen width. Allow 44 px for primary buttons and fields. |
| Round corners | `--radius-control`, `--radius-card`, `--radius-cover` | Use 11 px for fields, 19 px for cards and 22 px for covers. |

## Shared components

- [Form, Field and Note](../frontend/src/shared/ui/index.tsx) handle labels, pending requests and errors together. After an error, restore focus when the field becomes available again. Explain the consequences before replacing an invitation, publishing content or assigning work.
- The same module contains Remote, Waiting, Problem, Empty and Private. Distinguish loading, errors, empty results and restricted visibility. Retrying a request should preserve the user’s context.
- [MonthPicker](../frontend/src/shared/ui/MonthPicker.tsx) offers arrows and direct month selection. Pass a URL builder for the calendar and reports, and a selection handler for the local payments filter.
- The [header](../frontend/src/app/shell/Header.tsx) links to the main sections for the current role. Counts supplement accessible names. On phones, the main navigation for teachers and students moves to the bottom. In the classroom, leave space for materials and communication controls.
- The [illustration](../frontend/src/app/shell/Illustration.tsx) and [panda](../frontend/src/app/shell/Panda.tsx) use V1 artwork. Reserve space for the mascot. Keep the target size stable on hover. All actions remain available when the mascot is disabled.

## Navigation and input

The teacher selects a student in the [panel below the header](../frontend/src/app/shell/PupilNavigation.tsx). Suggest the student in the current lesson first, then the student in the next scheduled lesson. If there are no scheduled lessons and only one active student, select that student. If there are several students and no scheduled lessons, prompt the teacher to choose a name. A manual selection persists across in-app navigation until the teacher selects “Automatic”, reloads the page, signs out or archives the student. A deep link opens the student it specifies. The start of the next lesson never changes the recipient of an open form.

For teachers, “Vocabulary”, “Progress” and “Payments” appear next to the student’s name. “ChatGPT and MCP” applies to the whole studio and appears in the header. For students, “Progress” is in the main menu. On phones, all five student sections are available in the bottom navigation.

- [AutoNote](../frontend/src/shared/ui/AutoNote.tsx) saves private notes on the student card and in the lesson, as well as the report draft. The save status appears next to the field label. Users can keep typing while a save is in progress. On error, retain the text in the open tab. On conflict, show the available options.
- Changes that students see immediately require an explicit action. Use `Form showOnEdit` in existing forms for shared notes, the monthly study plan, settings, assignment due dates, the mistake log and template options. The button appears when a field changes. Users always confirm creation, assignment, publication, payments and access changes.
- [Vocabulary](../frontend/src/features/vocabulary/ui/Words.tsx) uses a single list of words. Each entry displays the word and examples side by side, stacking them on narrow screens. Translation suggestions use a local database. Only the “Search external dictionary” button sends the displayed word or phrase to an external service. Pronunciation uses only a local English voice.

## Forms on small screens

- Give text, date, time and select controls the same minimum height of 44 px. Keep editable text at 16 px or larger. Align the controls even when a label wraps, and place help text below them.
- Reserve space inside the field for a password toggle, calendar icon or dropdown arrow. Keep long file names and answer choices inside their container. Make the whole checkbox or radio label clickable.
- Keep keyboard focus visible above the fold and below sticky dialog headings. Check both Tab and Shift+Tab. On a 320 px screen, test a long time zone, a full month and year, a long file name and a wrapped answer.

## Interface language

The [language switch](../frontend/src/shared/ui/Language.tsx) shows **RU** and **EN** together on the sign-in screen, in settings and on the admin dashboard. The active button stays highlighted and exposes `aria-pressed`. The control checks for pending edits, saves the account preference and reloads the same route. A reset arrow restores the studio default. The separate radio group in **My studio** uses the same visual treatment and saves with the other studio settings. A guest choice lasts only in the current tab until sign-in. Other open tabs keep their current language until reload so a change on another device cannot interrupt an edit.

Use [tr](../frontend/src/shared/i18n.ts) for labels, hints, accessible names and messages. Add the English text to the [catalog](../frontend/src/shared/locale/en.json). Keep placeholders such as `{0}` intact and pass names and other dynamic values as arguments. Use the interface locale for display and the account time zone for lesson times. Keep date-only deadlines independent of time zones.

The [server catalog](../backend/shared/language.py) covers API messages, notification labels and OAuth consent. Keep error codes, routes, permission names and event keys stable across languages. Never translate student responses, account names, vocabulary entries or free-form notes. The direction of a vocabulary exercise is independent of the interface language.

## Dialogs and returning to work

The [shared Dialog](../frontend/src/shared/ui/Dialog.tsx) opens short tasks over the current screen. Vocabulary and lesson tools use a side panel that slides up from the bottom on phones. The close button is always accessible. The dialog takes focus, prevents interaction with the background and returns focus to the button that opened it when it closes. A nested dialog closes first.

- When closing a draft, retain it for as long as the user stays on that screen or explicitly offer to continue editing. If a request changes data, wait for the result. Keep errors next to the input.
- On desktop, the bell opens a compact list next to the button. Escape returns focus to the button. Clicking outside the list lets the user resume work immediately. On phones, use a standard modal dialog.
- Name the affected item and describe the consequences in each confirmation. If the outcome is uncertain, retry the same command with the original key. A brief status message can confirm success after the form closes.
- The [comparison with V1](ux-parity.md) explains when to preserve a direct URL and when to open a separate tab.

## Screen acceptance checks

1. At widths of 320 and 360 px, check long text, headings, dates, the fixed menu and access to the first action. On wide screens, check the reading order across columns.
2. Use the keyboard to move from navigation to the action and back. Check that focus is visible after navigation, errors and cancellation.
3. Test the empty, pending and failure states, then save successfully and reopen the screen. Preserve the selected student, month or block where it matters.
4. Check both sides of each action. For example, the teacher sees a report draft while the student sees the published text. The server determines which data each user can access.

For automated examples, see the [student](../frontend/tests/pupil-ux.spec.ts), [teacher](../frontend/tests/teacher-ux.spec.ts) and [support administrator](../frontend/tests/admin.spec.ts) workflows.
