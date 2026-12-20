# Review request: compute rebuilt inside catboat (`fcc7743`)

Review commit `fcc7743` on branch `compute-trial` in this worktree, against `9dd8d16` (the commit reviews 081 and
082 looked at) and, for the whole of compute, against `c90fa19`, where the branch leaves `main`. Follow
`.claude/skills/reviewing-catboat/SKILL.md`, with the `approach` and `diff` lenses. Read `docs/spec.md`, then
`docs/guide.md`'s Compute, then the code.

What `fcc7743` does: compute no longer runs beside the doc loop as a copy of shinko. A cell is a row of
`catboat_cell`. A member's cells are the `cells` doc, another member's shared ones `cells/<id>`, their credentials
the `credentials` doc, all with INSTEAD OF triggers (`src/compute.sql`). Each cell a write changes is marked, and
`settle` (`src/compute.ts`) works out every formula that reads it before the write commits. Sources
(`src/sources.ts`) are cells under `sources/`; credentials (`src/credentials.ts`) are given at the member's page,
never by an agent, and checked by writing `check` on one. It also mends what reviews 081 and 082 found; what is open
is `compute-todo.jsonl`.

Look hardest at:

1. **Who reads what.** Can a member, an agent (`agent/<id>`), a source reading as `compute/<id>`, a guest, or Preview's
   copy read a cell, a formula or a credential's value it shouldn't, through a view, a delta, a refusal's words, the
   undo trail, or a formula reading `/*/…`?
2. **`settle`'s work inside the write.** Is it right (every reader worked out, and none twice for nothing), bounded
   (`MOST`, `ROUND`), and what does a write that reaches many members cost? Measure it.
3. **Sources and credentials over time**: starting, changing, stopping, a server started again, a snapshot store
   fenced, a member taken away.
4. **What could go.** What is still kept that the rebuild made needless.

The review is read-only: change no file but your own review, and run anything that writes on a copy (`:memory:`, or a
temporary folder you remove). Never open `examples/lists/lists.sqlite`. Write the review as Markdown, naming
yourself as reviewer and the commit, each finding with where it is, how you know (run, measured, or reasoned), and
what would mend it.
