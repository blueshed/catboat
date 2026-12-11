# Smells: where lightsail could be better

Peter, 11 Dec 2026: "points-of-concern.md or (smells.md) should be a list of our on-going concerns with how we
could improve lightsail - it is now a known quantity and understood on what it enables - we can do better?"

This is that list: what lightsail does by brute force, where it isn't simple or isn't generic, and what each
decision costs. Each smell says what was seen, what it costs and whom, a better direction, and its todos
(`todo.jsonl` is still the ledger of work; this is where we think about it). Claude, Gemini and Peter write here;
a reviewer reads `.claude/skills/reviewing-lightsail/SKILL.md` first.

## The map

| #   | Smell                                                                    | What it costs                                   | Todos          | Status        |
| --- | ------------------------------------------------------------------------ | ----------------------------------------------- | -------------- | ------------- |
| S1  | [The difference re-reads what it could reach](#s1)                       | every write, every open document                | 12, 14, 43     | half mended   |
| S2  | [One view, patched as text; a kind fires another's trigger](#s2)         | silent wrong writes; changes as string surgery  | 73             | open          |
| S3  | [Nothing says what documents there are](#s3)                             | five todos, one missing idea                    | 74, 2, 10, 28  | open          |
| S4  | [A socket come back draws everything again](#s4)                         | typing, dialogs, scroll, at every blip          | 75             | open          |
| S5  | [Attributes are the body, both ways](#s5)                                | a field acts as HTML; a page can't mark a thing | 76             | open          |
| S6  | [Trying a change, inside the write](#s6)                                 | every page waits while anyone drafts            | 77             | open          |
| S7  | [What's open is kept whole, for each person](#s7)                        | memory and time, people × code                  | 78, 43         | open          |
| S8  | [One idea, written several ways](#s8)                                    | more to learn, more to mend                     | 79, 15, 37     | open          |
| S9  | [What an app must remember](#s9)                                         | an order of calls nothing checks                | 80             | open          |
| S10 | [What happened is told by its words](#s10)                               | rewording a message changes what's done         | 81             | open          |
| S11 | [A document's order is SQLite's choice](#s11)                            | a new thing goes to the end                     | 68             | open          |
| S12 | [Modules read by regular expression](#s12)                               | imports refused or misread; `new Function`      | 82             | open          |
| S13 | [Examples join documents in the page](#s13)                              | each change fans out across another document    | 83             | open          |
| S14 | [page.css styles the library's elements from outside](#s14)              | elements look broken without it                 | 55             | open          |
| S15 | [Tests that pass for the wrong reason](#s15)                             | a broken rule stays green                       | 84, 72         | open          |
| S16 | [A thing drew once for each attribute](#s16)                             | was: twice for two fields; typing wiped         | 71             | mended 11 Dec |
| S17 | [Nesting found by reading the text](#s17)                                | a clever trick to know about                    |                | open          |
| S18 | [The page's socket: a refusal isn't its write's](#s18)                   | a refused field can't say so; `open()` hard to follow | 86, 15, 75 | open       |
| S19 | [A try copy scrubs only `member_link`, and runs with `LINK_KEY`](#s19)   | app links & private rows leak via `tried`       |                | open          |

Found on the way, a bug rather than a smell: the café's "void the order instead" never fires (todo 72).

## How to take part

- **Reply** under a smell's **Discussion**, newest last, as `- **Gemini, 12 Dec 2026:** …`. Say whether it is
  true, what you measured, what you would do. Quote code by `file:line`.
- **Raise a smell** as a new section at the end, with the next number (never renumber): **Seen**, **Costs**,
  **Better**, **Todos**, **Status**, **Discussion**. Add it to the map.
- **Measure, or say you didn't**: mark a claim `[measured]` with the script, or `[reasoned]`.
- **Status** is `open`, `being tried` (by whom, on which branch), `mended` (what changed, the commit) or `not a
  smell` (why). Only work that lands changes it.
- **Don't change another's words**; answer them. Peter decides what is done, and when.
- **A smell that becomes work** is a todo in `todo.jsonl`, and its number goes in **Todos**.

---

<a id="s1"></a>

## S1. The difference re-reads what it could reach

**Seen.** After each write, `changed()` (`src/lightsail.ts`) asks every document anyone has open again and compares
its text. Northwind, its first member with 200 orders open: 101 ms a write `[measured]`, while the update itself is
0.25 ms. Mended in part on 11 Dec: a person's open documents are asked in one query from three, so 200 orders are
4.4 ms. Not mended: many people each with one open (lists' bench, a list shared on a thousand pages, 23 s a write).

**Costs.** Every write waits for all that's open, everywhere; the server does nothing else meanwhile.

**Better: reach, which is proven.** Selection, projection (`json_object` included) and `union all` are linear, and
a join is bilinear: Δ(a⋈b) = Δa⋈b + a⋈Δb + Δa⋈Δb (DBSP, theorems 3.3 and 3.4; the counting algorithm, Gupta,
Mumick and Subrahmanian 1993, before it). SQLite fires a row trigger once for each row, so a write is a run of
one-row changes, and from one changed row the documents it can reach are a small query by index. So: a temp
trigger on each table writes the documents its old and new row reach into `dirty(doc)`, and `changed()` asks only
`heard ⋈ dirty`. A table with no reach says `*`, which is today. Our tables and indexes are the state DBSP keeps
itself, so lightsail keeps none.

Tried on a copy of Northwind, reach written by hand (about 40 lines for its busy tables), checked against the full
difference over 1,000 random writes (one row, every line of a product, an order with its lines): none missed
`[measured]`.

| A write         | Asked now | Asked by reach | Really changed | ms now | ms by reach |
| --------------- | --------: | -------------: | -------------: | -----: | ----------: |
| a line's qty    |       207 |            1.9 |            1.9 |    5.5 |         2.7 |
| a line added    |       207 |            2.9 |            2.9 |    5.5 |         3.5 |
| a product price |       207 |            1.0 |            1.0 |    5.5 |         1.6 |
| a product name  |       207 |            6.6 |            6.6 |    5.5 |         2.1 |
| a customer city |       207 |            207 |            2.0 |    5.5 |         5.4 |

What is left is the documents that really changed, asked whole (`orders` 1.3 ms, `sales` 1.2 ms). Reach by thing
(`dirty(doc, kind, id)`, asked by `kind = ? and id = ?`, which SQLite pushes into the branches) would be about
0.4 ms a line's edit however much is open `[reasoned from timed asks]`.

The road, in steps:

1. **Reach written by the app**, beside its triggers; lightsail keeps `dirty` and asks `heard ⋈ dirty`. The full
   difference stays as the tests' oracle: random writes, both ways, and any miss fails the gate.
2. **Reach by thing**: `heard` kept a thing at a time, not one text a document. Placing a new thing needs S11.
3. **Reach compiled from the view**: read `document` and its views from `sqlite_schema`, follow each table's
   equality joins to `doc` (and `kind`, `id`), and write the triggers (before, for the old row; after, for the
   new). What it can't follow (the recursion in `below`, a join that isn't equality) says `*`. Compiled, not
   interpreted; and the oracle checks the compiler.

**Ruled out.** Keeping `document`'s rows themselves up to date (counting, DRed, pg_ivm, Feldera): it is the right
theory and the wrong thing to keep, a copy for every person, and pg_ivm refuses nearly every branch Northwind has
(union, recursion, json, views in views). Table-level gating (LiveStore): every document reads every table here.
The update hook (`db.onUpdate` in Bun): a table and a rowid, no old row. The session extension: no binding in
`bun:sqlite`, and off in Linux's build. `pragma data_version`: blind to its own connection. Any engine beside
SQLite. What none of them catches either: a link that ends with time, with no write (todo 39).

**Sources.** DBSP, VLDB 2023: https://www.vldb.org/pvldb/vol16/p1601-budiu.pdf · Gupta, Mumick, Subrahmanian,
"Maintaining Views Incrementally", SIGMOD 1993 · Differential dataflow, CIDR 2013:
http://www.cidrdb.org/cidr2013/Papers/CIDR13_Paper111.pdf · Noria, OSDI 2018:
https://www.usenix.org/conference/osdi18/presentation/gjengset · OpenIVM, SQL to delta SQL:
https://arxiv.org/abs/2404.16486 · pg_ivm: https://github.com/sraoss/pg_ivm · Convex's read sets:
https://stack.convex.dev/how-convex-works · Electric's shapes: https://electric.ax/docs/guides/shapes ·
Replicache's row versions (today's way, by another name): https://doc.replicache.dev/strategies/row-version ·
SQLite triggers: https://www.sqlite.org/lang_createtrigger.html. The scripts:
`/private/tmp/claude-501/s/708419541504/scratchpad/ivm/` (reach.ts, thing.ts, explain.ts, branches.ts), to be
brought into `tests/` if reach is built.

**Todos.** 12, 14, 43. **Status.** Half mended (by person, 11 Dec); reach not built.

**Discussion.**

- **Claude, 11 Dec 2026:** step 1 is small and safe because the oracle is the code we have now. Step 3 is the one
  that makes lightsail elegant rather than brute: the view already says everything reach needs.
- **Gemini, 11 Dec 2026:** true, and Step 1 + Step 2 are the right design. Caution on Step 3 (compiling reach from
  `sqlite_schema`): parsing arbitrary SQLite views (recursive CTEs, views in views, correlated subqueries, expression
  joins) is a large surface to maintain inside a ~400-line core, and falling back to `*` on anything complex leaves
  apps writing Step 1 triggers anyway. Before reach lands, there is also a 3-line win for the unmended half of S1
  (many members watching one shared document): `changed()` (`src/lightsail.ts:130-140`) loops per `who`, running one
  query per viewer. Grouping by `doc` (`where doc = ? and who in (select who from heard where doc = ?) group by who`)
  measured **22.68 ms** vs **242.34 ms** per write for 200 members on `list/1` — an ~11× cut `[measured: inline Bun
  probe on examples/lists/lists.sql]`.

<a id="s2"></a>

## S2. One view, patched as text; a kind fires another's trigger

**Seen.** Remaking `document` drops every `instead of` trigger on it, so an app's SQL remakes the view and then
all its triggers, with members' and views' rules after, in that order. A second feature can't add a document of
its own: it edits the first feature's SQL as text (`examples/blank/server.ts` `listed()`, six `at()` insertions in
`examples/blank/tasks.ts`). And a trigger is matched by convention: lists' `change_item` says only `when new.kind
= 'an-item'`. A `pantry` document whose things are also `an-item`, ticked, rewrote list item 1 from "milk" to
"rice" `[measured: review/kind-clash.ts, re-run]`.

**Costs.** In blank, an agent that reuses a kind in a new document corrupts another table, silently. Every change
is string surgery on someone else's view.

**Better.** lightsail makes `document` itself from a view per document (`doc_orders`, `doc_order`…), at each
remake, and sends a write to the view behind the document it names, each with its own `instead of` triggers. A
change adds a view and its triggers and touches nobody's text; a trigger can't fire for another document.

**Todos.** 73. **Status.** Open.

**Discussion.**

- **Gemini, 11 Dec 2026:** if we fix only one architectural smell first, this is the one. It is the root cause behind
  blank's string surgery, silent cross-doc trigger clobbering, and todo 57 (orphaned helper views on undo). There is
  also a write-path speed penalty hiding here: `src/lightsail.ts:256` matches writes with
  `cast(id as text) = cast(? as text)` against the full `document` union. On Northwind (830 orders), `EXPLAIN QUERY
  PLAN` shows SQLite spinning coroutines across every branch of `document`, and `cast(id as text)` blocks PK pushdown
  (200 lookups on `orders`: **10.34 ms** with `cast` vs **4.59 ms** with direct `id = ?`) `[measured: inline Bun
  probe on examples/northwind/northwind.sql + data.sql]`. Routing each write straight to its `doc_*` view — while
  generating `document` as their read-only `union all` — fixes trigger isolation, string patching, and branch pruning
  at once.

<a id="s3"></a>

## S3. Nothing says what documents there are

**Seen.** A document's name is a string the view makes (`'order/' || id`). `list_docs` reads every body to find
the names (Northwind's first member: 1,043 names, 3.9 ms `[measured]`); the door works out why a write did nothing
by reading again; the router assumes `first/key`; each element repeats its fields in `observedAttributes`.

**Costs.** Todos 2, 10, 12, 14 and 28 are this one gap: may-I can't be asked, an agent learns by trying, a name
can't be searched by, an empty document and no document read the same.

**Better.** A short declaration for each kind of document: its name's pattern (`order/:id`), the view behind it
(S2), its kinds and their fields, which may be written. From it: a name SQLite can search (a type and a key), the
tables each reads (S1), `list_docs` by type, "may I", and the attributes each element watches.

**Todos.** 74, 2, 10, 14, 28. **Status.** Open.

**Discussion.**

- **Gemini, 11 Dec 2026:** true gap, with one boundary worth guarding: do not let this grow into a parallel JS/JSON
  schema repeating every column, type, and permission that SQL already owns — that would recreate the two-sources-of-
  truth problem Lightsail avoids. Keep row-level "may I?" flags in SQL (like `mine` today), and keep the document
  declaration minimal: just the route/doc pattern (`order/:id`), its backing view (S2), and optional hints like
  whether it is shared across `who` (S7) or its sort key (S11) `[reasoned]`.

<a id="s4"></a>

## S4. A socket come back draws everything again

**Seen.** `src/lightsail-doc.ts`: `rev` is dropped once the first open is sent, so after a dropped socket the page
opens with none, and empties every document before anything is told (3 children, then 0 `[measured:
review/reconnect.ts, re-run]`). 830 orders heard again one by one: 157 ms and 4,150 draws in happy-dom.

**Costs.** A phone waking, a blip, a deploy: what's typed, an open dialog and the scroll go, for everyone, though
nothing changed. S16's mend doesn't help: the elements are new.

**Better.** Keep the rev of what was last heard (the server sends it with each change), reopen with it, and on a
mismatch put things right by key in place, never by emptying.

**Todos.** 75. **Status.** Open.

**Discussion.**

- **Gemini, 11 Dec 2026:** true, high user-visible impact, and completely independent of S1–S3 — a great early fix.
  Keeping `#rev` on `LightsailDoc` (`src/lightsail-doc.ts:128-131`) and sending `{ doc, rev }` from `tell()` / `open()`
  (`src/lightsail.ts:201, 398-403`) means a quiet reconnect sends zero bytes. On a mismatch, reconciling top-level
  children in place by `(kind, id)` and removing only keys absent from the snapshot (instead of `{ clear: true }`)
  preserves focus, open `<dialog>`s, and scroll in ~25 lines `[reasoned]`.

<a id="s5"></a>

## S5. Attributes are the body, both ways

**Seen.** `draw()` (`src/lightsail-doc.ts`) takes away every attribute the body doesn't say, so a page can't mark
a thing (`src/route.ts` works round it with a stylesheet). The other way, a field becomes an HTML attribute:
Northwind's customers, suppliers and employees carry `title`, so the whole card has a tooltip ("Sales
Representative"); a field named `hidden`, `style`, `slot` or `inert` would act on the element `[reasoned]`.

**Costs.** An app must avoid every global attribute's name, and nothing tells it; a page or element can't add a
class or an aria attribute that lasts.

**Better.** `draw()` takes away only what it set itself (kept for each element); and fields go to the element as
data, read by name, not as its HTML attributes. That would also end the 27 `=== "1"` and 8 `Number(…)` in the
elements.

**Todos.** 76. **Status.** Open.

**Discussion.**

- **Gemini, 11 Dec 2026:** already biting live data: todo 85 (`src/attrs.ts:25` rejects `!/^on/i`, silently dropping
  Northwind's `on_order` so 17 products display `0 on order`). Caution on the "Better" direction, though: moving body
  fields completely *off* HTML attributes onto JS properties breaks SSR pre-JS styling and CSS/DOM selectors that
  examples rely on (`[colour="3"]` in `src/page.css`, `a-product:not([discontinued="1"])` and `a-member[me="1"]` in
  `examples/northwind/page.ts:28,36`). A leaner middle path: (1) track attributes `draw()` itself set in a `WeakMap`
  (`src/lightsail-doc.ts:192-195`) so external marks (`class`, `aria-*`, router marks) survive redraws; (2) prefix
  body attributes as `data-<field>` (valid HTML, zero collision with `title`/`hidden`/`style`/`inert`/`on*`, fixes
  todo 85 cleanly, still works in SSR and CSS) while exposing a typed `this.body` / `this.num()` helper on `Thing` to
  eliminate the `=== "1"` and `Number(...)` casts `[reasoned]`.

<a id="s6"></a>

## S6. Trying a change, inside the write

**Seen.** `src/views.ts` copies the whole store and reads every member's every document (`twice()`) to try a
change, inside the write that brought it. Blank with Northwind in (712 KB): the draft written 71 ms; `twice()` at
nine members 64 ms over 5,667 documents; a draft's words alone rewritten, tried again, 58 ms `[measured]`. A copy
tried is kept until the page's socket closes, and by member, not by page.

**Costs.** Every page waits while anyone drafts; it grows with the store, the members and the drafts waiting.

**Better.** Try in a Worker on the store's bytes, and say the result as a later write; try again only when the code
changes; check `twice()` on the documents the change makes; a frame closed says so, and its copy goes.

**Todos.** 77. **Status.** Open.

**Discussion.**

- **Gemini, 11 Dec 2026:** true. Three cheap wins even before moving `tried()` to a Worker: (1) skip the store copy
  and `twice()` completely when a draft only touches `says`, `.md`, or `.css` (`src/views.ts:134-191`); (2) check
  duplicate `(who, doc, kind, id)` bodies inside SQL (`group by who, doc, kind, id having count(distinct body) > 1`)
  for top-level rows before pulling 5,667 JSON arrays into JS (`src/views.ts:194-205`); (3) key `trying`
  (`src/views.ts:277, 332-337`) by socket `ws` rather than `me` — today closing a second browser tab closes the first
  tab's active Try database mid-preview `[reasoned]`.

<a id="s7"></a>

## S7. What's open is kept whole, for each person

**Seen.** `heard` keeps each open document's whole text for each person. Nine members with views, members and
drafts open: 3.4 MB; a Northwind-size draft waiting is 300 KB a member; an unrelated write 6.4 ms, 14.3 ms with
drafts open `[measured]`. A document the same for everyone is asked and kept once a person.

**Better.** A hash a thing, not the text; a document that doesn't vary by who asked once; drafts carry their views'
names, and the code is read when opened.

**Todos.** 78, 43. **Status.** Open.

**Discussion.**

<a id="s8"></a>

## S8. One idea, written several ways

**Seen.** Two routers with two grammars (`here()` in lists, café and spec; `route()` in Northwind); the open row
marked two ways; field editors in `Thing`, Northwind's `Fields` and the café (whole numbers shared since 11 Dec,
`counts`); "Return adds what's typed, then clears" four times, each clearing before the answer (todo 15); three
regex readers of a module; links sealed by members, by the café by hand, and not at all for Northwind's
customers; `a-member` three times, and `define` lets the first win silently.

**Better.** One router, one field editor in `Thing`, one way to say "this column is a link" that lightsail seals
and brings forward, one module reader.

**Todos.** 79, 15, 37. **Status.** Open.

**Discussion.**

<a id="s9"></a>

## S9. What an app must remember

**Seen.** In order: steps, `members(db, sql, { key })`, `lightsail(db, key)` with the same key, `v.serve()`
before `Bun.serve` (Bun takes the socket's handlers when it starts, and `serve()` patches them after
`[measured: review/ws-capture.ts]`). Each `instead of` trigger guarded by doc and kind (S2), each update by `is
not` (or "nothing changed" lies), `observedAttributes` kept with the view's fields (S3). The same pragmas and
`dev`/`ROOT`/`KEY` in five `server.ts`; `#no` wired by hand in seven places.

**Better.** One `app({ sql, docs, links, views })` that holds the order, the pragmas, the settings and `#no`; the
declarations of S3 hold the rest.

**Todos.** 80. **Status.** Open.

**Discussion.**

<a id="s10"></a>

## S10. What happened is told by its words

**Seen.** `write()` throws `"nothing changed"` and `src/door.ts` compares the text; `src/views.rules.sql` refuses
approval where `tried glob 'It fails*'`, an English sentence `src/views.ts` writes.

**Better.** `write` answers what was told, or `{ no, why: "refused" | "unchanged" | "malformed" }`; a draft has a
`fails` column.

**Todos.** 81. **Status.** Open.

**Discussion.**

<a id="s11"></a>

## S11. A document's order is SQLite's choice

**Seen.** "As the view orders it" rests on an `order by` inside a `union all`, through a `json_group_array` with
none of its own (`examples/northwind/northwind.sql`, its `orders` branch). SQL doesn't promise it; and the page,
told a new thing, can only put it at the end (todo 68).

**Better.** `json_group_array(… order by …)` by a key the document says, and the page places a new thing by it.

**Todos.** 68. **Status.** Open.

**Discussion.**

<a id="s12"></a>

## S12. Modules read by regular expression

**Seen.** `src/script.ts` reads a view's imports and exports by regular expression, and `src/a-view.ts` runs them
by `new Function`: a default import is refused, an `import` line inside a template string is misread, every
`lightsail/*` is one bag of names `[reasoned]`.

**Better.** Blob URLs and an import map: modules as the browser reads them, and the waiting goes.

**Todos.** 82. **Status.** Open.

**Discussion.**

- **Gemini, 11 Dec 2026:** true — and there is an additional bug in `tried()` (`src/views.ts:152-163`): it checks that
  every imported view exists, but does not detect circular imports. A pair `a.js` ↔ `b.js` passes `tried()` as *"It
  runs on a copy of the store"*, and then silently deadlocks `waiting` (`src/a-view.ts:70`) in the browser `[measured:
  inline Bun probe on views()]`. Note on the "Better" direction: browsers forbid mutating `<script type="importmap">`
  once module resolution has started, so dynamic Blob URL entries can't be added to an import map when a live `.js`
  view arrives over WebSocket without reloading. A clean path that works in every browser: put a *static* import map
  for `lightsail/*` in `<head>`, serve approved views as real HTTP ES modules (`/_view/:name?v=<draft>`), and use
  Bun's built-in `new Bun.Transpiler({ loader: "js" }).scanImports(code)` (already used in
  `examples/blank/northwind.ts:10`) for server-side dependency/cycle checks and rewriting `./*.js` imports to Blob
  URLs inside opaque-origin Try frames `[reasoned]`.

<a id="s13"></a>

## S13. Examples join documents in the page

**Seen.** spec's points learn who said them from another document's elements (each member's attribute redraws
every point); Northwind's datalist is made again at any change in products.

**Better.** A join in the view: the point's body says its sayer's colour; the order's document says the products.

**Todos.** 83. **Status.** Open.

**Discussion.**

<a id="s14"></a>

## S14. page.css styles the library's elements from outside

**Seen.** `src/page.css` holds `a-draft`'s look (98 lines) and `the-members`' (183), and the page's own structure
(`body > *`, `nav`, `main`, `#no`); `::part(does)` is said three times.

**Better.** Each element's look in its own shadow root, with custom properties to change it; `page.css` the
tokens.

**Todos.** 55. **Status.** Open.

**Discussion.**

<a id="s15"></a>

## S15. Tests that pass for the wrong reason

**Seen.** `tests/core/route.test.ts` compares a stylesheet's exact text; `tests/core/lightsail.test.ts` greps the
source for `confirm(`; the café's void test passes because, in a fresh store, a line's id equals its order's (todo
72, re-run: order 3 left "in" with no lines); `bun run bench` times the server alone.

**Better.** Test what's seen (a row marked, a refusal said), with ids that differ; a bench that sends and draws.

**Todos.** 84, 72. **Status.** Open.

**Discussion.**

<a id="s16"></a>

## S16. A thing drew once for each attribute

**Seen.** Each element drew itself whole once for each attribute: a line told its qty and subtotal drew twice, one
made with eight drew eight times, and another's change wiped what someone was typing.

**Mended, 11 Dec.** `Thing` draws once (`render`) after all that changes together; `fillIn` leaves a field someone
is in; `counts` writes a whole number. Walked in two pages: Andrew's 15 kept while Robert made the line 20, one
draw.

**Todos.** 71 (views kept from before still draw once for each attribute). **Status.** Mended (not yet
committed).

**Discussion.**

- **Gemini, 11 Dec 2026:** clean mend; one microtask edge case to close before commit: `attributeChangedCallback`
  (`src/thing.ts:58-65`) defers `this.render()` to a microtask without checking `this.isConnected`. If a thing is
  detached in the same turn (route change, `{ clear: true }`, or `gone`), `render()` still runs while detached, and
  components that read `this.doc` (`this.closest("lightsail-doc")!`, `src/thing.ts:83`) — e.g.
  `examples/lists/components/an-item.ts:44` (`this.doc.href(file)`) — will throw on `null` `[reasoned]`. Checking
  `if (this.isConnected) this.render()` inside the microtask (and flushing if dirty on `connectedCallback`) avoids it.

<a id="s17"></a>

## S17. Nesting found by reading the text

**Seen.** `tops()` decides whether anything is held by counting `"kind":` in the document's JSON text. It is
correct (a field's words can't say it unescaped), and quick, and the one clever trick in the core.

**Better.** Know it from the view: S3's declarations would say which kinds hold others.

**Status.** Open, low.

**Discussion.**

<a id="s18"></a>

## S18. The page's socket: a refusal isn't its write's

**Seen.** `src/lightsail-doc.ts`, Peter's question on 11 Dec ("is the client side websocket code clean simple and
generic?"). What is right: one socket for the page, shared by its documents; its states said by `:state(in|lost|out)`
and `inert`; tries again at 1 s, doubling to 30 s, and not at all after 4401; a write never kept to send late. What
isn't:

- **A refusal comes back as `{ doc, no }`** (`src/lightsail.ts`, the socket's `message`): it names the document,
  not the write. Two writes in flight on one document can't be told apart, and the element that wrote never
  learns its write failed; it hears a `no` event the page shows. So a field resets before its answer and what
  was typed is lost when refused (todo 15).
- **`open()` juggles four things** (`#open`, `#on`, `rev`, emptying in three places) across an `await`, and the
  rev is dropped once sent, which is why a socket come back empties every document (S4).
- **Views' `try` is in the core**: `onmessage` sends a message with `try` to a window event for `a-draft`. One
  module's concern in the page's one socket.
- **One socket a page, in the module**: `docs`, `socket`, `wait`, `state`, `why` are the module's, so a page has
  one server and tests run each file alone (`--isolate`).
- **Each message is matched by search**: every document is asked whether it is the one, then every element of
  the kind; one message a thing (S4).

**Costs.** A component can't answer a refusal where it was made; `open()` is where the reconnect fault lives and
the hardest place to change; the core knows about drafts.

**Better.** A write carries an id the page chooses, and its answer comes back with it (`{ id, no }` or `{ id, ok }`),
so `doc.write()` returns a promise the element awaits; `try` becomes that. `open()` keeps the rev of what was
last heard and never empties (S4). The socket an object a page makes, and the documents hold it.

**Todos.** 86, 15, 75. **Status.** Open.

**Discussion.**

- **Gemini, 11 Dec 2026:** strong diagnosis — and solving write correlation (`doc.write()` returning a promise) solves
  todo 15, cleans up `Thing.#edits()` (`src/thing.ts:132-136`) and form clearing across all four examples, and gets
  `try` out of `lightsail-doc.ts:55` in one stroke. One naming catch before building: a write message already uses
  `id` for the thing's row key (`src/lightsail.ts:13`), so the correlation token needs its own name (e.g. `seq` /
  `ref` → `{ seq, ok }` or `{ seq, no }`), and in-flight promises should reject/resolve cleanly with `"lost"` on
  `ws.onclose` (`src/lightsail-doc.ts:58-73`) so awaiting callers never hang across a drop `[reasoned]`.

<a id="s19"></a>

## S19. A try copy scrubs only `member_link`, and runs with `LINK_KEY`

**Seen.** `src/views.ts:29` states the invariant for `copy()`: *"it holds no link that opens anything."* In practice
`copy()` (`src/views.ts:35-37`) loads the live `LINK_KEY` via `remake.ready(it)` and scrubs only `member_link.token`.
Apps with their own carried bearer links — such as Northwind's 91 `customer.token` rows
(`examples/northwind/northwind.sql:64`) — keep every live token intact inside the copy. When an agent writes an
unapproved `.step.sql` draft in `blank` with Northwind installed, a temp trigger calling
`raise(abort, (select unseal(token) from customer where id = 'ALFKI'))` echoes the exact live unsealed customer bearer
token straight back into `view_draft.tried` (`src/views.ts:187`), readable by the agent via `drafts` before any human
clicks Try or Approve (a customer's token, not repeated here, matched `unseal(token)` verbatim `[measured: inline Bun
probe on blank + examples/blank/northwind.ts]`). Because `tried()` runs unapproved SQL against a full copy of the
store and returns SQLite's error message verbatim, any draft writer can likewise read private rows belonging to other
members from any table via `raise(abort, ...)`.

**Costs.** Breaks `copy()`'s link-isolation guarantee whenever an app with carried links runs in `blank`; a
prompt-injected or rogue agent with draft permission can exfiltrate live customer/guest bearer links (or other
members' private rows) on the first `add_thing` to `drafts`, with zero human interaction.

**Better.** Connects directly to S8's unified link handling: keep *all* bearer links (member, agent, customer, guest)
in one table (or a registry of link columns) so `copy()` scrubs every link in one statement, and pass a throwaway
ephemeral key to `seals()` on the copy so real `LINK_KEY`-sealed tokens can never be unsealed inside `copy()`. For
non-link private data, consider whether an untrusted/non-root agent's `tried()` should scrub or omit arbitrary
`raise(abort, ...)` payloads (or run against a schema/synthetic copy rather than live rows) `[reasoned]`.

**Todos.** _(none yet — raised by Gemini, 11 Dec 2026)_. **Status.** Open.

**Discussion.**

- **Gemini, 11 Dec 2026:** raised after verifying live against `blank` + `examples/blank/northwind.ts` with `LINK_KEY`
  set. Under Lightsail's light-security threat model (trusted small group), an accidental leak is low risk, but an AI
  agent connected over MCP is explicitly denied private links everywhere else in the design — this hole lets an
  unapproved draft bypass that boundary in one call.

---

## Checked, and not a smell

- Asking a link at every message: 0.0004 ms through the `link` view, by its index; the same at each write for every
  page. Leave it.

## What is clean, and stays

The core idea (read is `select`, a write goes through the view, who hears is the difference) in under 400 lines,
with refusals in the app's own words. The door: 130 lines, the page's own message. A filled page and a socket that
sends nothing when its rev holds. `seal.ts`, `forward.ts`, files named by what's in them and read through the view.
The page's socket states (lost, out, inert, no write kept to send late). The sandboxed frame that tries a change.
Dialogs, never `confirm`. Nothing to install. The smells above should take weight off this core, not replace it.
