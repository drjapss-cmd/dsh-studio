/* What a person saw when LOOKING at the tour images. Only images that were actually viewed have an entry; every other image stays "NOT REVIEWED" in the README
   (the generator prints the count). Reviewed by the lead on the final bundle 2c5d13fb8e5687a2, 2026-12-13; 6 of 35 images. */
export const VISUAL_REVIEW = {
  note: ' (by the lead, on bundle 2c5d13fb8e5687a2; the other images were NOT looked at)',
  entries: [
    { file: '03-work-items-tree-light-desktop.png', defects: 'Correct: Epic > Story > Task, task-11 muted as "Cancelled (not Done)" with its rationale, counts Active 13 / Done 1 / Blocked 1 / Cancelled 1. DEFECT (framing only): the page is cropped mid-scroll, so the project header and tab bar are not in frame.' },
    { file: '06-move-menu-refusal-light-desktop.png', defects: 'Correct: every option explains itself ("Moves it to Pending Clarification.", "Blocked by 1 card(s) that are not Done: task-14", the Done refusal names the human release approval). DEFECT: the menu opens inline and pushes the column down, and the Done explanation is a very long paragraph.' },
    { file: '08-board-phone-column-tabs-light-phone.png', defects: 'DEFECT: the active column text reads "Done covers Done (completion conditions met: ...)", repeating the word. DEFECT: the "Preview state (development only)" box is cut by the sticky header at the top. The Review tab is scrolled out to the left (expected: the active tab is kept in view).' },
    { file: '13-card-task-11-cancelled-light-desktop.png', defects: 'Correct: Save buttons and inputs now look disabled, banner says "Cancelled - not Done ... Evidence and history are kept". DEFECT: "Cancelled - not Done" is said twice (a one-line banner AND the detail block) and the title appears in both the drawer header and the detail heading.' },
    { file: '14-new-project-dialog-light-phone.png', defects: 'Correct: Create project is disabled with the visible reason and a link to Workspace Settings. DEFECT: the four project-type rows show a blank gutter where a radio indicator should be (selection is shown only by the tinted row).' },
    { file: '15-board-table-view-light-phone.png', defects: 'Correct: the wide table became a card list (no horizontal scroll), ids copyable, Sort by control present. DEFECT: each card has large empty gaps and the "More" row looks inert; the selected Table button is blue while the rest of the page uses indigo.' },
  ],
}
