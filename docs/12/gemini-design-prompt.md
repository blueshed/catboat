# A review for Gemini: the trial knows its queries

You reviewed catboat's research on todo 12 before. Your fifth point was to put query health and change-testing in the
trial. This is the design that came from it. Please review it.

The files are on branch `claude/fervent-turing-dq2wvd` of github.com/blueshed/catboat, commit 0e84e79. Please read
them in this order. If you can't reach the branch, they are attached.

1. `docs/12/design.md`: the design to review.
2. `docs/spec.md`: catboat's two loops, the runtime and the building, with their phases and words. The design names
   which of them it changes.
3. `docs/12/research.md`: the brief, the findings with measurements, and Fable's addendum.
4. `docs/12/fable-view.md` (Fable's unconstrained view) and `docs/12/gemini-reply.md` (your earlier reply).
5. `docs/12/firebase.md`: how people have modelled apps in Firebase, and what that means for catboat's examples.
6. Code, if you want to check a claim:
   - `src/catboat.ts`: `changed()` and `tell()`, today's delta.
   - `src/touched.ts`: which tables each view reads.
   - `src/delta.ts`: per-thing hashes.
   - `src/assemblies.ts`: `tried()`, today's trial.
   - `examples/*/*.sql`: the views.

## In short

Each doc is a SQLite view, `doc_<name>(who, doc, kind, key, fields)`, with visibility inside the view. Today, after
every write, catboat asks each open (who, doc) whole again and compares a hash.

The design moves that work to build time. When an assembly is tried on its copy of the store:

1. Sort each view's branches into shapes the trial knows.
2. Give each shape a pre-baked strategy for what a changed row reaches.
3. Prove each strategy against the whole-doc answer (the oracle) on that copy.
4. Measure each query's plan and cost.
5. Show a person the result before they approve.

Runtime trusts what the trial proved. A shape the trial doesn't know keeps today's answer.

## What I'd like from you

Be blunt. Peter has said "don't limit us by my ignorance": don't let the spec's present words stop a better idea. Say
which of its words the idea would change.

1. **The shapes.** Are the eleven in `## The shapes` the right ones? What is missing, merged wrongly, or not a shape
   at all?
   - Check them against the examples (lists, northwind, cafe, spec, blank) and the ones the design plans to add: chat
     and inbox, poll and leaderboard, booking calendar, FTS5 search, and reminders.
   - Is the clock shape (asking again at the next time a `now` comparison turns) sound?
2. **The proof.** Can a proof on the trial's copy of the store be trusted at runtime, once the data grows and its
   distribution changes?
   - What would the trial have to generate or mutate to make the proof worth something?
   - When should runtime stop trusting it?
3. **The boundary.** Is "the trial proves, runtime trusts" right, or should the app also check, sampled and when idle,
   as Fable proposed? What does each cost, and what does each miss?
4. **Order of work.** `## In order` puts todo 155 first, then 156 and 157 (the page), then the thing as the unit, then
   the classifier, then the examples. Would you change the order?
5. **The decisions left for Peter** in `## Decided elsewhere, for Peter`: the order column, rev from thing hashes, the
   writer's doc first, and app-side checking. Which would you choose, and why?
6. **What is wrong.** Any claim in design.md that the code or the measurements in research.md don't support.

Please answer in markdown, with a heading for each of the six points. Keep it so it can be saved as
`docs/12/gemini-design-review.md`.
