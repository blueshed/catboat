// catboat's own docs, and what history does with each. A doc that is added to catboat is added here too, and
// `tests/core/catboat-tables.test.ts` fails if it isn't.

/** For each doc: the fields that the trail doesn't record, as they are private (`hidden`), and whether a change to it can be undone. */
export const OWN_DOCS: Record<string, { hidden?: string[]; undone: boolean }> = {
  assemblies: { undone: false },
  // what is in a member's cell is theirs to share
  cells: { hidden: ["json", "formula"], undone: true },
  code: { undone: false },
  // to undo a change, its value would have to be kept as it is, and a credential's is kept encrypted
  credentials: { hidden: ["value"], undone: false },
  members: { undone: false },
  // setting up a need makes cells, and those are undone
  needs: { undone: false },
  trail: { undone: false },
  undo: { undone: false },
};
