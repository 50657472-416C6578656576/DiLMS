# DiLMS V2 user workflow review

[Follow-up review of 28 workflows](section-parity.md) · [Design system](design-system.md) · [Acceptance coverage](../acceptance.md) · [Comparison with V1](ux-parity.md)

A separate reviewer examined each workflow. The table summarizes the findings we checked against the implementation and the decisions we made. We supplemented code and interface reviews with component tests, Chromium scenarios and screen inspections using fictional profiles. This was an engineering review. We conducted no user research with actual students or teachers.

| Workflow | Problem or missing behavior | Resolution |
| --- | --- | --- |
| 01. Sign-in and setup | Users had to find the affected field after an error. It was easy to confuse setup and invitation steps. | We separated the instructions, added a password visibility toggle and restored focus after errors. We brought back the illustration on wide screens. |
| 02. Teacher’s day | It was hard to reach the student’s profile from the next lesson. Teachers had to scroll unnecessarily after the last lesson. | The name links to the profile. Once there are no more lessons for the day, the review queue moves up on phones. |
| 03. Student’s day | Urgent assignments got lost among the links. | The lesson and homework with a due date come first, followed by extra practice. Quick start opens the main assignment or vocabulary review. |
| 04. Students and invitations | Reissuing an invitation could silently invalidate the first code. | We clarified access status and code expiry. A warning explains the consequences before replacement. |
| 05. Schedule | It was hard to check the dates in a series and understand what rescheduling would change. | We clarified the start date and recurrence days and showed which lessons would move and which were exceptions. |
| 06. Monthly plan | The controls for changing months and the distinction between a study plan and a series were unclear. | We added a shared month picker and planning guidance. |
| 07. Builder | Deleting a neighboring option could lose the correct answer. It was unclear who could see edits. | We placed the selector next to each option, preserved the correct selection on deletion and clarified publication status. |
| 08. Library | It was hard to find materials and tell whether they could be used in a lesson. | Search covers title, tag, folder and level. The block count is visible and users cannot add empty materials. |
| 09. Teacher in the classroom | Teachers lost their place in long lessons. Switching to or from the whiteboard cleared the text. | We added navigation by block number and highlighted the current block. The chat draft persists within the lesson. |
| 10. Student in the classroom | Navigating to the same block again could fail. | We restored scrolling and focus on navigation and added keyboard controls. |
| 11. Call controls | The selected microphone setting could fall out of sync with the device during a long permission request. | We honor the latest action, let users request device access again and check for screen-sharing support. |
| 12. Assigning work | It was easy to miss that the main assignment would change. | We clarified the due date and the warning about the current main assignment. |
| 13. Student answer | Selecting more files replaced existing attachments. Feedback was buried in the history. | Students can add and remove files individually. Limits, voice response status and the latest feedback appear next to the answer. |
| 14. Review | The decision control was far down the form. Returning to the queue reset the page. | We moved the decision control up and preserved the queue page when returning to the same filter. |
| 15. Vocabulary | A suggestion could refer to the previous word. | Users explicitly apply the suggested translation. Changing the word clears stale suggestions and consent to an external lookup. |
| 16. Practice | The result of the current attempt was mixed in with its history. | We separated the result from the history and restored focus on retry. |
| 17. Teacher’s report | After editing, teachers could try to publish an older saved version. | Publication is available only when the current version has been saved. We explained what the student will see. |
| 18. Payments | It was hard to check the sign of an adjustment and the resulting balance. | The calculation shows the rate, discount and projected balance. Zero adjustments are blocked. |
| 19. Notifications | Unread notifications became stale and navigation could lose the selected month. | We refresh counters, mark notifications as read when opened and preserve the period when following a link. |
| 20. Admin dashboard | Enabled access could be mistaken for an active session. | We separated the states and clarified the filters, the scope of each refresh and the time of the check. |
| 21. Profile | Changing the password could interrupt profile editing. | We separated security and support from the profile. When changes are unsaved, we explain the next step. Users can sign out from Settings. |
| 22. Connecting ChatGPT | The path to settings was hard to find. | We added a direct link to ChatGPT and MCP from Teaching materials. |
| 23. Drafts from chat | Assigning part of a set could look like assigning the entire set. | We moved suggestions above the library. The confirmation shows the selected count, due date and visibility. |
| 24. Saved | A long source text limited which phrases users could select. | Users can select an excerpt anywhere in the text, up to 500 characters per phrase. We clarified availability and visibility. |
| 25. Student lessons | The plan obscured the day’s lessons. | Lessons appear first. Returning to the list preserves the selected date. |
| 26. Student progress | Statistics overshadowed the teacher’s feedback. | We moved the published report above the statistics and separated unaided answers from attempts made with help. |

## Items outside the initial review

The subsequent [comparison with V1](ux-parity.md) added navigation from a bookmark to its source. We kept the action for adding shared library materials within the selected lesson so the materials reach the intended student. After reviewing an assignment, the teacher still explicitly selects the next one. A later pass added a comparison between the teacher’s report draft and the published version. The section checks now cover connecting the assistant, configuring tunnels and importing materials manually.

Some browser tests use mocked HTTP responses and synthetic media streams. Real cameras, microphones and touchscreen devices require additional checks.
