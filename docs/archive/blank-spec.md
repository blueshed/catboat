# Blank — what runs, and what a person approves

Design proposal for Blank, based on CatBoat 0.3.15. The [building loop](../spec.md#the-building-loop)
describes the current runtime. This proposal changes how it presents an assembly for approval and
how a page starts. It leaves the choice of who approves with the app.

**A person approves the change they were shown against the app they were shown it on.**
For that resulting app, Try, an open page, a fresh page and a page after a server restart must agree
on the styles in force and the order in which scripts run. People can still be looking at different
docs, and the contents of those docs can change.

## Two stories that can fail today

### The calendar disappears on refresh

An approved `workings.js` creates the desktop. Later, `calendar.js` registers a calendar on it
through a shared global. On a page already open, Workings ran first. A fresh page receives
`calendar.js` first by name. The registration can fail before there is a desktop. A similar problem
arises if a newly appended stylesheet sorts before an old one when the page is loaded again.
Removing a script is worse. Removing its element leaves its registrations and listeners behind.

If Calendar needs Workings it should say so, for example with
`import { desktop } from "./workings.js"`. We also need a predictable order for independent
scripts. Two tools registering themselves in a menu leave an observable order even when neither
imports the other.

### Two good proposals make one wrong approval

The first PDB assembly and Workings each propose a `home-page.js` for Blank. They are alternatives.
One person tries the first. A second person approves Workings. The first draft has exactly the
same text as before. Approving it now would replace the desktop the second person just accepted.
Both proposals might pass every automatic check.

There is a similar case with no filename in common. A proposed migration can meet a table already
altered by another approval. Comparing filenames alone cannot tell us whether the proposal still
means what its author intended.

## What 0.3.15 does

| Question                                  | Current answer                                                                                                                                                                                       |
| ----------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Which proposal comes first in Assemblies? | The lower draft id. An edit increments its version in place.                                                                                                                                         |
| Which proposal may go next?               | Any eligible pending proposal with a successful store trial. A person can approve from the list without opening Try.                                                                                 |
| Which approval came last?                 | The greatest committed `turn`. Approval assigns it in the transaction. Neither draft id nor the clock settles this.                                                                                  |
| Which files survive?                      | One supplier per live filename in `assembly_live`. An empty file removes the name. One-time steps stay in history.                                                                                   |
| What does the page receive?               | The code view orders styles before scripts, each by filename. The loader runs a script once its imports are available. It can run a later arrival immediately.                                       |
| What does an open page do?                | It updates an existing style in place, appends a new style and reloads for changed JavaScript under a name already run. Disconnecting a script does not undo its effects.                            |
| What happens to waiting proposals?        | Approval clears their trial results and discards trial stores. Blank then tries the waiting drafts again. The approval write checks the draft version and trial result. It carries no reviewed turn. |

See [the two views](../../src/assemblies.sql), [approval and take-back](../../src/assemblies.rules.sql),
[the store and its copies](../../src/assemblies.ts), [the frame](../../src/an-assembly.ts) and
[the browser loader](../../src/code.ts). The loader reads a subset of module syntax (`src/script.ts`).
The browser does not schedule these files as ordinary script tags.

## What order means in Blank

### 1. Presenting a proposal

Keep waiting proposals in the order they were first written. Show the draft id, version,
the turn it was written against and the turn on which it was last tried. Show approved history
in turn order. Give each pending proposal a plain account of what it adds, replaces and removes,
including the previous supplier of a replaced file and any steps that will run once.

A place in the list implies no dependency. A person can choose Workings before the first PDB
proposal. Forcing the first proposal through would make choosing between alternatives impossible.
Trying a proposal means applying just that proposal to a copy of the approved app. Never silently
include earlier drafts. If a change needs another pending change, combine them in one assembly or
wait until the prerequisite is approved and try again.

### 2. Trying and approving

Use the last committed approval turn as the edition of the app. Blank starts at turn zero.
Give each proposal a stable identity that cannot be reused after withdrawal. Bind the trial,
the frame and the approval request to the same three values.

| Value             | What invalidates it                                            |
| ----------------- | -------------------------------------------------------------- |
| Proposal identity | Withdrawal, replacement by another proposal, or prior approval |
| Draft version     | An edit to the proposed files or description                   |
| Reviewed turn     | Any intervening approval, including a take-back                |

When a proposal is written, record the turn the writer read. Keep that fact even when the
automatic trial runs again. An explicit revision against a newer turn establishes a new base for that version.
If the app has moved on, show which names changed since the recorded turn.
Mark direct overlaps, including removals. Let the author revise the draft or the approver
explicitly accept the replacement after reviewing it on the new app.

After an intervening approval, mark an open preview out of date immediately. Disable its Approve
button and offer **Try again**. Discard the old copy and ignore late messages from it. Explain
that trial edits are temporary before replacing the frame. A passing automatic retry cannot
stand in for the person's review. For a stale proposal, require a fresh Try on the new turn
before approval from either the list or the frame. Bind that review to the approving person.
For a current proposal, keep approval from the list after the store trial passes. Show the
difference between “checked on a copy” and “tried by you”.

The button submits the values shown to the person. Never substitute a newly arrived version
or turn into a click on an older presentation. In the approval transaction, check that the
person still has permission, the proposal is pending, all three values match, and the matching
store trial passed. Check any required fresh review and replacement acknowledgement there too.
Reject a stale request even if the client missed the notification. An old client lacking the
reviewed turn must refresh. If two people approve against the same turn, at most one succeeds.

Assign the next turn, apply the files, run steps, rebuild the SQL and invalidate waiting trials
atomically. Publish only after commit. A failed migration leaves the turn, live files, data and
other trials unchanged. A normal edit to a person's data does not advance the turn. Approval runs
the migration on the data then present, never by copying back trial rows. A migration that depends
on a particular value must check it in the transaction and refuse if it changed.

### 3. Drawing the resulting app

Build one ordered list of the effective files for a turn. Send enough information for the browser
to know when the list is complete, including removals. The order a socket, query or DOM update
happens to deliver individual entries must have no effect.

For new stores, keep separate lists for CSS and JavaScript. Give a new filename a position
in the turn that introduces it. Within a turn use binary filename order. Replacing a file keeps
its position, as editing a script or stylesheet in its place in an HTML document would.
Removing a file retires the position. Reintroducing it normally gives it a new position.
Keep position separate from the turn supplying the current contents.

1. Put all effective styles in position order before starting application scripts. Normal CSS
   cascade rules apply. A later sheet can decide a tie.
2. Visit scripts in position order. For each, visit its imports recursively in source order,
   including imports for side effects, then run its body once. Skip completed modules.
   CatBoat's own modules are available first. Reject missing imports, missing exports and
   cycles on the copy. Report the filenames involved.
3. A script can rely on its imports having run. It cannot assume every custom element is
   already defined, every doc has arrived, or an asynchronous operation has finished. An
   entry point which needs registrations before drawing must import them. For example,
   `home-page.js` can import `./calendar.js` for its side effect before opening the desktop.
4. Show the resolved sequence in Try. A browser failure names the file and stops its dependants.
   A successful SQL trial by itself makes no claim about browser execution.

For example, if the positions are `home-page.js`, `workings.js`, `calendar.js`, and Home imports
Calendar which imports Workings, execution is Workings, Calendar, Home. If Home has no imports,
adding Calendar cannot make an already completed Home read the new registration. Either Home
listens for new registrations or the assembly changes Home to import Calendar.

Keep SQL's existing rules separate. Within the approved assembly run its nonempty
`*.step.sql` files once in binary filename order. Then rebuild from all effective repeatable
SQL in filename order, as at startup. Never replay old steps to reconstruct a page.

### 4. A page already open

Compare the complete new plan with what ran. Install styles in their intended positions even
when a sheet arrives late. A style-only change needs no reload. If the executed JavaScript
sequence is an unchanged prefix of the new one, run only the remaining suffix, once, provided
the page can accept those additions. Otherwise start a fresh page. This includes removal,
replacement, or a changed dependency order. When uncertain, reload once for the committed turn.
Never run half a new sequence and then discover the rest requires a reload.

A reconnect that missed turns must obtain the complete current plan. Do the same for a person
opening a page by a link, without exposing member-only SQL. Try uses the same planner on the
candidate app, with the proposed next turn, without reserving it.

### 5. Existing stores and taking a change back

At upgrade, preserve the existing fresh-page file order as the initial positions. Check the
resolved execution order against the previous loader before switching an existing app over.
If it differs, report the affected scripts and offer a trial first. Approval history alone
cannot recover the order an old browser happened to observe.

Taking the last approval back is another proposal. Restore the previous contents **and positions**
of affected files. Show which table changes remain. Steps already run are not reversed.
A folder of named files alone cannot preserve positions. Extend export and import to carry
the ordered names, and retain filename order for legacy folders. A fresh import still needs
a way to create any tables or data previously established only by steps.

## Stories to prove before changing the runtime

| Story                                                                     | What someone must observe                                                                                               |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| A and B are proposed in that order. B is approved first.                  | Only B is live. A is still waiting and marked for review. Its old approval fails even after the automatic retry passes. |
| A replaces B's home page.                                                 | Try names B's file and shows the replacement. The person can decline it and keep B.                                     |
| A writer edits a draft, or withdraws it and creates another.              | An older frame cannot approve either new proposal.                                                                      |
| Two approvers click together.                                             | One turn commits. The other sees what changed. No step runs twice.                                                      |
| A person adds a record while a proposal is being tried.                   | The record survives approval. A trial-only record never appears. A failing step rolls back the entire approval.         |
| Approve z.js, then a.js, both independent.                                | An execution log shows z then a on the open page, in Try, on refresh and after server restart.                          |
| Two modules import the same helper.                                       | The helper runs once before both. Missing and circular imports fail with the names involved.                            |
| A new stylesheet sorts before an old one by name.                         | Equal-specificity declarations give the same computed style on a live page and a fresh page.                            |
| Replace a script, remove a listener's module, then take the removal back. | No old listener survives removal. After restoration it fires once, in its original position.                            |
| Miss two turns, reconnect, and export into a fresh Blank.                 | The same ordered styles and execution log are observed by a member and a permitted page-link visitor.                   |

Use real browser pages for ordering, custom element registration, listener lifetime and computed
style. Compare their observations with the trial frame. A test of the rows in the store alone
cannot establish what the person saw.
