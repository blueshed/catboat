# Fable's view: keeping open docs in step, with nothing fixed

Asked by Peter on 13 Dec 2026 for an unconstrained opinion ("don't limit us by my ignorance"), after the research in
[research.md](research.md) and Fable's addendum there. Fable's words, as it gave them; its scripts were kept in the
session's scratchpad (`fable2/`), on stores in memory.

I read README, the spec, research-12 whole, `catboat.ts`, `delta.ts` and `touched.ts`. The prototype worktree is
still at `12.patch`, with no thing-level code in it yet, so what I say about it is about the plan as described to me.
My scripts ran on stores in memory and touched nothing in the repo.

## What I measured first, because it changes the question

One ask of the shared list for one person takes 38.4 ms. Of that, 36.9 ms is its 999 `a-share` things and 0.4 ms is
its ten items. So the 38 s is a doc of 1,010 things remade for 1,000 people, about a million things, to find one
tick. The cost is that the unit asked is the whole doc; who is in the query is not what costs.

Asking only the changed thing, for everyone who has the doc open, in one query (`where kind = ? and key = ?`, joined
to what is open), took 1.6 ms for all 1,000 people. That is 38 s down to about 2 ms, before the publish.

I did not derive who or doc to get that: SQLite pushed kind and key into the view itself. On Northwind's twelve
`doc_` views, one thing asked by kind and key across every who and doc took 0.00 to 0.76 ms, including `doc_sales`
with its `group by` (0.10 ms, against 1.8 ms whole).

## What I would build

1. **The thing is the unit, everywhere.** What is kept is a temp table with a row per (who, doc, kind, key) and its
   hash, in place of a JSON blob per doc. A view already answers rows of things; today catboat glues them into one
   text, then parses it apart again in JS.
2. **One asking per view for everyone.** After a write, each candidate (kind, key) is asked once across all open
   (who, doc), compared by hash, and published. A thing asked and not answered is gone.
3. **Reach gives only kind and key.** SQLite works out who and doc, so visibility cannot be got wrong by a reader of
   SQL; only the list of candidates can be short. Where the reader has no rule for every clause, the view is asked
   whole, as now, but as rows and once for everyone.
4. **The full recompute keeps running in the app, off the write's path.** This is the item under "missed" below.
5. **A large delta is cut into slices that writes interleave with.** The delta is state-based (kept against now), so
   ten writes can share one pass. An agent adding fifty items in fifty writes is catboat's ordinary case, and today
   each pays the whole delta while every other write waits.

This is right for small groups because the usual write (one thing in one doc) becomes one indexed ask, whatever is
open. It is also right for SQL written by agents, because nothing depends on a reader having seen that shape before.

## What I would change or drop, and what each costs

- **rev** becomes a combination of the thing hashes rather than the hash of the doc's JSON. The spec loses "the
  JSON's text is what is compared, hashed and published"; that sentence becomes per thing. Apps change nothing.
  `delta.ts` is rewritten, and nested things need care.
- **Order becomes something a thing says**, not the order rows arrive in. Today a pure reorder tells nothing, and a
  renamed item in a sorted list stays where it was on open pages; I ran `delta()` on both. Order is only held for new
  things. A sort value the view gives (an optional sixth column) makes a move an ordinary change. The cost is real:
  the views that say `order by` (Northwind's, the assemblies') gain a column, and the page sorts by it.
- **"Done, once what it changed has been published"** becomes done once the write's own doc is published; other docs
  follow within a moment. That gives less than the spec's rule allows. I would still take it, because a 38 s write
  that blocks every other write is worse.
- **"Known from the queries and their JSON alone" stays**, read as "by asking the queries". Peter was right to undo
  reach written by the app.
- **Everything else stays**: who inside the view, views with triggers, one process, Bun and SQLite only. I found no
  dependency worth having.

## The prototype

It is on the right track in reaching things, asking once for everyone, and keeping rev from thing hashes; the 1.6 ms
says so. I think it is wrong in three places:

- **If it derives who and doc itself, drop that.** It is the hardest part of `reach.ts` and SQLite does it.
- **It still stands on a reader of SQL with no check at runtime.** Turn the reader round, as my addendum said: fall
  back unless every clause has a rule.
- **Order.** Things asked singly have none; settle it as above before the prototype settles it by accident.

My addendum was wrong to put 122 first as a whole-doc asking. At thing level its 1.5 s and 75 MB go, and its order
fault goes with them.

## What I would not do

- **Split who from the doc, or work out which people a view answers alike.** Who costs 1.6 µs per person per thing,
  and the split puts visibility in two places.
- **A replica in the browser, or a query language of catboat's own** (Zero's route). Security is the view.
- **An incremental-view engine, in or out of process.**
- **Chase the reader's long tail** (recursive `below`, windows). The fallback and the audit cover it.
- **A worker with a second connection.** Slices do the job.
- **Tune for the thousand-page list as such.** It is outside what the README says catboat is for; it was useful only
  for showing the unit was wrong.

## The one thing I think we all missed

The oracle is treated as a test tool. The views that matter are written by agents after the tests have run, and a
reach that misses one leaves a page stale, silently, until it reloads.

So run the oracle in the app. When idle, ask one open (who, doc) whole and compare it with what is kept. A difference
is told then, reach for that view and table is turned off from then on, and the agent is told so in words where it
reads its trial.

It is about thirty lines. It turns a miss from a broken rule into a short delay, which lets the reader stay small. The
same pass also picks up views that read the clock and writes by another connection, which today's design misses or
pays for in full. I have not built or measured this pass; the numbers above are for the asking only.
