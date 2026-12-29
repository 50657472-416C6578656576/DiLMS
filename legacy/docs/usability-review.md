# Reviewing everyday workflows in DiLMS

## Review method

We assessed functionality and usability independently. The first review compared the requirements in all 17 sections, the LMS brief and the lesson demo with the code and tests. The second traced teacher and student actions, tab switches, waits for responses and request retries. We used test profiles to reproduce the workflows. This was an engineering review. We still need to observe a teacher using the system in practice.

All seven workflows requested for the initial launch are available. They cover dashboards, the calendar and monthly curriculum, the builder, collaboration, automatic homework grading, private notes and a call link. The [table covering all 17 sections](roadmap.md#all-17-sections) lists the outstanding features separately.

## Obstacles during lessons

| Scenario | Observation | Change and verification |
| --- | --- | --- |
| Scheduling error | Canceling left an extra row, and deleting a meeting could affect shared materials | Added a button in the row and in settings, a confirmation step and a calendar trash folder. Test deleting a single meeting from a series, access via an old link, an occupied time slot, the original price and a repeated request. |
| Long spoken answer | From the initial implementation in commit `2554c61`, the timer and WAV size check allowed only 120 seconds. The original requirements did not specify a duration | Added a studio setting from 1 to 10 minutes, with a default of 10. Test submitting exactly 10 minutes, exceeding the limit by one sample, lowering the limit and viewing history. |
| Planning | Switching months lost the goal entered in the form. Preparing notes for a future meeting could interfere with updates to the current profile | The form stores each goal separately by student and month. A warning appears before other drafts are lost. Changes to lesson notes are independent of progress updates. |
| Homework | The teacher had to reveal a hidden exercise before assigning it. Revising an answer could erase feedback the teacher was still typing | Publish and assign the exercise in a single operation. The teacher can copy feedback for an outdated attempt. The system never attaches it to another attempt. Unsaved text stays in the current tab. |
| Review and reports | Archived students remained in the active queue. Reinforcement exercises could appear complete once the main answer was corrected. Copies lost the skill | Archived students are excluded from active review. The report shows unfinished reinforcement exercises as in progress. The skill appears during review and carries over to templates and copies. |
| Long lesson | Users had to scroll to reach the microphone. Putting the first few words in the wrong order meant rebuilding the sentence | Microphone controls and a shortcut back to the call appear on scroll. Users can swap adjacent words, including in sentences with repeated words. |

## Performance

When the classroom opened, several events triggered reads of the same data. The first read now runs when the event stream connects. A fallback HTTP request fires if the connection takes 100 ms. When the stream connects late, the client must check the state again to catch any changes it missed. We observed one classroom GET request when a student joined locally. This test did not measure load time over a mobile network.

The dashboard used to load every attempt from the database to obtain the first answer, an indicator of help received and the latest attempt number. The query now selects those three values for the relevant type of work. With synthetic data in an in-memory SQLite database, the median `dashboard` call time fell from 85.5 to 36.0 ms and the SQL query count fell from 11 to 10. We measured before and after this optimization with the trash folder already in place. Each measurement used nine runs after warm-up, 10 students, 200 meetings, 1,000 assignments and 6,000 attempts. The response content was identical. These figures apply only to the server function on the local machine.

## Open product questions

1. Preparing an entire month requires curriculum copying and separate fields for goals, vocabulary and expected outcomes. Saving blocks in the library helps with individual lessons.
2. Working from a textbook requires answer attachments, listening exercises, matching tasks, tables and embedded media.
3. The demo lets the student skip reinforcement exercises after an explanation. The current workflow requires students to complete every assigned step. Any change to that rule should include corresponding changes to submission criteria and statistics.
4. Pronunciation audio and suggestion selection remain open for vocabulary. Further work includes calendar synchronization, PDF reports and preparing materials from attachments. External AI access to data still requires separate approval.
