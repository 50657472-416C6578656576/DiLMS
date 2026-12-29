# Lesson interface

> This design concept describes workflows for upcoming iterations. See the [frontend](../apps/frontend/src) for the screens already implemented.

The proposed design treats the service as a personal workbook. The phrase under discussion takes center stage. The controls around it reflect what the current role needs at that point. The teacher's primary device is a laptop. For students, give equal attention to testing on laptops and phones.

## Getting to a lesson

**Teacher.** The home page starts with the next meeting, the student's name, the time and an “Open lesson” button. Today's schedule and work awaiting review appear below. If there are no lessons today, show work awaiting review or the next meeting date first. The navigation needs just four items — “Today”, “Students”, “Calendar” and “Review”.

**Student profile.** Two short lines at the top read “Where we left off…” and “Review…”. Alongside them, show one example from previous work with an indication of whether the student used a hint. Below, list the month's topics with dates, visibility and status. Rescheduling and changing the topic are separate actions. Keep private notes in their own section.

**Student.** The home page answers two questions — when is the next lesson and what should I do now? Show the local date and time, a button to join and the next homework assignment with its due date and last saved answer. The next sections are “Lessons” and “My work”.

**Contacting the teacher.** Under “Settings” → “My studio”, the teacher can enter an HTTPS link to a messaging app. Signed-in students then see a message icon next to their profile. Selecting it opens the chat in a new tab. To remove the icon, clear the field and save the settings.

## Classroom layout

| Area | Teacher | Student |
| --- | --- | --- |
| Header | Student, title, local time, connection status, “Open classroom”, “External call” and preview | Topic, time in the student's time zone, connection status and call options |
| Contents | Block order and visibility. A “Show to student” button | Only visible blocks, with the current one highlighted. The student can return to a previous block |
| Workspace | Sees what the student selects and types, can offer a hint or assign homework | Enters an answer, sees the save status and a “Your teacher can see what you type” notice during the lesson |
| Side panel | Separate area with a lock icon, answer key, private note and next warm-up | No side panel. The assignment uses the available width |
| After the lesson | Record where the lesson ended, choose what to review and confirm the homework | Shared lesson notes, exercises, due date and a link to the assignment |

When a lesson contains two or more blocks, a row of numbers stays pinned above them. Select a number or use the opening words of an exercise to find it in the “Blocks” menu. With a keyboard, use the arrow keys to select a number and press Enter. Teachers see a dashed outline around hidden blocks. Students see only the blocks the teacher has revealed, so the numbers on the two screens may differ.

On wide screens, allocate about two thirds of the workspace to the assignment. Keep the call control and connection status visible. An external meeting opens in a new tab. For screen sharing, provide a clean lesson page without notes. Open “Whiteboard” or “Chat” in the [virtual classroom](virtual-class.md) panel. Switching between them keeps the call active.

On phones, use a single column, a large English phrase, tappable options and a primary action next to the answer. Provide “Move up” and “Move down” buttons as an alternative to dragging. The teacher's private panel opens separately and closes on entering preview mode. The keyboard must leave the input field and save control visible.

## Four states of one question

1. **During the lesson.** The screen shows *The app doesn’t ___ after the update.* The student selects *opens*. The teacher sees the current selection. Until the student selects “Check”, the answer remains a draft and does not count as a mistake in the statistics.
2. **After checking.** The system has saved the first attempt. “Remember which word already marks the third person.” The student can change the answer. The teacher can see that the student received help before trying again.
3. **At home.** “Assign homework” offers a choice between continuing from the saved position and starting over. Continuing is the default. The interface shows what will carry over and when the work is due. After submission, the teacher can return just the open answer and leave the checked items closed.
4. **In the next lesson.** “Add to warm-up” saves the original example in the teacher's private queue. The new question has no answer options — “How would you tell a colleague that the page won't load?” Compare the independent answer with the first attempt.

## Visual design

| Element | Design direction |
| --- | --- |
| Background and text | Warm paper `#F6F6F0`, a white page and dark ink `#18312C`. Thin dividers and minimal shadows |
| Actions | Pine green `#175B49` for the primary action, mint `#E0F2E9` for the current selection. A label and icon also convey the state |
| Private area | Pale yellow paper `#FFF2CA`, a lock icon and an “Only me” label. Hints for the student have a distinct appearance |
| Typography | System sans-serif with Cyrillic support. Use 14–16 px for the UI, 18–22 px for learning materials and up to 32 px for the key phrase. Left-align long passages |
| Motion | Hints appear with a short transition. Keep page changes manual and respect the reduced motion preference |

**The panda is a small Easter egg.** The teacher's panda wears glasses and carries a book. The student's panda holds bamboo, and the support administrator's panda wears a headset. On desktop, the panda peeks out from the bottom right corner. On a phone, it has a dedicated spot in the bottom menu or in the support panel header. Tap the panda to make it wave.

When automatic grading accepts a new answer, the panda celebrates for a second on both participants' screens. It stays still when the answer is incorrect or someone is viewing the history. If the system has reduced motion enabled, the panda simply smiles. The teacher can disable it for the entire studio in settings.

The initial proposal uses a Russian interface with English exercises. From day one, keep strings in a translation catalog and colors in theme variables. Before the pilot, test keyboard navigation, focus visibility, 200% zoom, a width of 360 px, a long topic title and a window alongside a video call. Use the pilot results to decide when to release the full English interface and dark theme.
