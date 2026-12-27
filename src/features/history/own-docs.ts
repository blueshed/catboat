// What of catboat's own docs goes no further than itself: what the trail leaves out, and what undo passes over. A doc added to
// catboat is added here, and a test (`tests/core/app/own.test.ts`) says so where it isn't.

/** Each of catboat's own docs: the fields whose values are nobody else's (`hidden`), and whether a change of it is a step
 * that can be undone. */
export const OWN_DOCS: Record<string, { hidden?: string[]; undone: boolean }> = {
  assemblies: { undone: false },
  // what a member's cell holds is theirs to share
  cells: { hidden: ["json", "formula"], undone: true },
  code: { undone: false },
  // a value is said nowhere again; and undone, it would be kept again, in words, in what undoes it
  credentials: { hidden: ["value"], undone: false },
  members: { undone: false },
  // a need set up is the cells it made, each taken away as any other
  needs: { undone: false },
  trail: { undone: false },
  undo: { undone: false },
};
