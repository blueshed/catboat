# When closing a page changes who's present

Design and measurements, 17 December 2026, todo 202. [Review 035, finding 4](../../feedback/archive/035-8504949.md#4-a-writer-shut-out-with-someone-elses-page-there-before-this)
concerns [the websocket](../../docs/spec.md#7-the-websocket) and [the publish](../../docs/spec.md#10-the-publish).
The fault was reproduced on 0.3.12 and with the provider before the change below.

## How a writer lost their new link

Sam replaces her own link. The store has kept the replacement. The page that asked must hear it
so the browser can sign in again. Other pages on the old link must close before they hear it.

1. In [`tell`](../../src/runtime/catboat.ts), Sam's page is known as `by`. The server checks open pages in the order they opened.
2. It reaches Fred first. His link has expired, so it closes his page. It was his last one.
3. The close handler removes Fred from `present` and calls `tell()` inside the first call.
4. The inner call has no `by`. It closes Sam's page on the old link before the outer call can give it the new one.

Moving the writer's page to the front of the checks would mend this case. It would still leave each
departure free to start another check of every page.

## Running the bench

Run [the live page cases](presence.ts) with `bun run bench presence`. The default
sizes are 16, 64 and 256 pages. Run `bun run bench presence --people 33,34` to see where delivery
of one view starts to follow the answer. Only the 34-page run includes departures during that
delay. Each page belongs to a different person except in the tabs case. Where half leave,
the number leaving is rounded down.

Each case runs five times on a fresh store with a stand-in provider. The bench starts counting
and timing after all the pages and their docs have opened. **Checks now** counts calls to the
provider up to the return of the server call or the socket's message handler. **Checks later**
counts further calls through delivery. The counts must agree across runs. Times are medians.

With no docs, **answer** times `s.changed()`. With one view it times the round trip to the writer's
page. With ten views it times the server's `s.write()`. **Last change** runs from the same start
until the last expected change arrives at a page. The local clients and server share one thread,
so this includes parsing and checking the messages. The bench checks the surviving people,
the closes and the changes on each socket. It leaves drawing the page to the Lists bench.

## How much work a group of departures makes

Measured on macOS arm64, Bun 1.4.5. Both columns used work on top of `8504949`. **Before** had
the browser provider and the recursive call to `tell` on close. **After** also had the two flags
below. The first measurement predates the bench. The commit alone has neither the provider
nor the bench. The zero-view rows of `bun run bench presence` repeat the same workload.

Each run used a fresh in-memory store with a `present` table and real local websockets, one per
person, with no docs open. After opening all pages, reset a counter in the provider, have it
refuse half the people, then call `s.changed()` once. Repeat with the other half opened first
and with everyone still admitted.

| Open pages | All stay, either version | Half leave, before | Half leave, after |
| ---------: | -----------------------: | -----------------: | ----------------: |
|         16 |                       16 |                 80 |                24 |
|         64 |                       64 |              1,088 |                96 |
|        256 |                      256 |             16,640 |               384 |

The two opening orders gave the same counts. With 128 leaving, each of the 128 who stayed was
checked 129 times before the change and twice after it. Each departing page was checked once.
All closes had run by the time `s.changed()` returned. [The test](../core/runtime/who/presence.test.ts)
holds the 256-page case to 384 calls.

## Let the caller finish checking the pages

The page already keeps [each outstanding write by its mark](../../docs/spec.md#6-the-write).
The server can combine requests to check who's present without queuing each departure. Every
close must still release its docs and any trial, and remove the person from `present` only when
their last page goes.

[`checkPages`](../../src/runtime/catboat.ts) uses two flags per store, `telling` and `pending`.

1. Keep the writer's page (`by`) and the work this call came to do. Set `telling` while checking the pages.
2. A last page closing during those checks updates `present` and sets `pending` in place of calling
   `tell()` again. A close outside the checks still starts its own update.
3. Finish the pass. If `pending` was set, remember that presence changed, clear `pending` and check
   the surviving pages again. Repeat until a pass ends with no further departure. An app's `link`
   view can read `present`, so someone checked before Fred left may have to go too.
4. Keep `by` throughout. Only the page that replaced its own link may follow it. A provider's
   refusal stands. Clear the flags in `finally` so an error cannot suppress later updates.
5. Work out the delta and publish it once the checks have settled. Preserve the writer's answer
   after publication and the synchronous result of `s.write()` that [the door](../../src/features/door/mcp.ts) uses.

Where each departure causes another, several passes may still be needed. The counts above also
exclude the work of `hasPage`, which scans pages to tell whether a person has another one open.

## What the change tracker can do

[`touched`](../../src/store/sqlite/write/touched.ts) records which tables changed. Asking `since()` consumes the notes
that `mark()` needs, and `still()` reports unrelated changes too. The `pending` flag says whether
anyone's last page closed during this pass.

- **After a write**, `tell` checks the live set of pages before `changed(writer)` calls `mark()`.
  The ordinary calculation will pick up Fred's departure alongside the write.
- **When a doc is behind**, `join()` can ask `again(docs)` with earlier stamps and
  docs chosen before the checks. (`drain()` now checks the pages once a turn before it chooses its docs: see
  [a write seen through ten views](#a-write-seen-through-ten-views).) Suppose a list is behind and a separate members doc is up to date.
  Fred leaves during the checks for the list. Looking for docs behind using the old stamps will
  miss the members doc. If presence changed in any pass, refresh the stamps with `mark()` first.
  Check the selected docs against the live open docs and arrange for any other docs now behind
  to be told through `drain()`. A page joins only after the existing pages have caught up and
  only if it is still open. Nobody has to write again to make Fred's departure visible.

## A write with a doc open

Measured separately after the change, on the same machine. Each of 256 local sockets opened
one shared note. Its view said the text and the count of people present. The first page changed
the text with a marked write. At that write the provider stopped accepting the departing pages.
Times are medians of five runs, from sending the write to receiving its answer and to the last
surviving page receiving the change. Each run checked the text and the count.

| Pages open at the start           | Provider calls | Writer's answer | Last change received |
| --------------------------------- | -------------: | --------------: | -------------------: |
| 256 people, all stay              |            513 |         0.41 ms |              3.88 ms |
| 256 people, 128 leave             |            513 |         2.70 ms |              3.86 ms |
| One person, 128 of 256 tabs close |            257 |         2.22 ms |              2.39 ms |

When half the people leave, the 513 calls include the incoming message, the 384 checks above and
128 checks before delayed delivery. With one person's tabs there is only one open doc for that
`who`, and the person stays present. These timings include local delivery and use a stand-in
provider. A provider that reads another store will have its own cost.

## Departures during delayed delivery

With more than 32 other people, the bench also tries refusing half the pages just after the
writer's message handler returns, before the first delayed publish. At 256 pages the writer
heard the edit with 256 present, then heard the count fall to 128. The 127 other survivors
heard the edit with the final count. The 128 departing pages heard neither change.

That took 257 checks up front (the message and every page) and 512 later: the delayed publish
checked all 256 pages, then the 128 survivors, and catching up the writer's doc checked the 128
survivors again. Since todo 206 the turn checks the pages before it chooses its docs, so the writer's
doc is among them: 384 later, and the last change at 10.78 ms where it was 13.25 (with `--file`, below).
The bench waits for all 129 changes, including the writer's second one.

## A write seen through ten views

With 256 people each watching the same note through ten views, a single server write made 256
checks before it returned and 2,560 more as the views caught up. All 2,560 changes arrived.
On 17 December, `bun run bench presence` measured 0.60 ms to return and 26.55 ms to the last
change on the same machine. The 2,816 checks are one pass over the pages during the write and
one more per view during delayed delivery. Nobody left.

Nothing runs between the views of one turn, so nobody can leave there: since todo 206, a turn checks
the pages once, before its views, and marks what changed if anyone left. A turn gives way after
10 ms, so the checks later are the pages once for each turn delivery takes. Measured on 18 December
with `bun run bench presence --people 256 --file`, where the provider reads a file at each check
(review 046, finding 21), medians of five runs:

| Ten views, 256 pages              | Checks later | Total checks | Last change received |
| --------------------------------- | -----------: | -----------: | -------------------: |
| Before (a check per view)         |        2,560 |        2,816 |             54.82 ms |
| After (a check per turn, 3 turns) |          768 |        1,024 |             35.00 ms |

With the stand-in provider the same delivery took two turns: 512 checks later, 23.76 ms to the last
change. All 2,560 changes arrived each time.
