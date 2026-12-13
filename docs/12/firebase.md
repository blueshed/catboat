# Views compute what Firebase apps stored twice

Over fourteen years, Firebase developers built the same few kinds of app: chat, social feeds and inboxes, games
and leaderboards, ratings, and collaborative editing. They met its limits with the same few moves: flatten the
tree, copy data to wherever a screen reads it, fan writes out to every copy, keep counters and averages as stored
fields, shard hot documents, send search to Algolia or Typesense, and shape data by audience because neither
database's rules can filter a read. Each move does at write time work that a join, a count or a filter would
otherwise do at read time, and the price shows up as copies that drift, repair scripts, second permission systems
and bills that grow with reads. catboat reverses that trade. Each copy, count, feed and visibility rule is a branch
of a `doc_` view, worked out when the doc is asked, so the store stays normalized and nothing drifts. The cost comes
back after a write, as asking open docs again. On correctness, the Firebase record backs Peter's hypothesis
strongly. Even in December 2026 Firestore cannot keep an aggregation or a join live, and Northwind keeps a
recursive visibility rule, joined order totals and grouped monthly sales live, with no change missed in 1,000
random writes. On cost the record shows the limits: who-dependent visibility, docs that many people have open, the
clock, free-text search and pages of history are where both systems struggle. Those shapes should decide which
examples come next (chat, inboxes, leaderboards and polls first) and which strategies a build-time classifier
pre-bakes.

## Fourteen years of Firebase moved work from reads to writes

The Realtime Database began as the backend of Envolve, a 2011 chat widget whose customers were already using it to
sync game state, and it launched as a general JSON-tree sync service in 2012. Google bought it in October 2014
([Wikipedia](https://en.wikipedia.org/wiki/Firebase); [Hackernoon](https://hackernoon.com/how-to-build-a-product-loved-by-millions-and-get-acquired-by-google-the-firebase-story-82dab4e3e80c);
search snippets only, and they disagree on the launch month). Its showcase uses stayed close to that origin.
Google's Lotería Doodle built its multiplayer "entirely with the Firebase Realtime Database"
([Firebase blog, 2020](https://firebase.blog/posts/2020/01/google-loteria-realtime-database), snippet), and Firepad
(2013) kept collaborative text as an operation log with a checkpoint every 100 revisions
([Firebase blog](https://firebase.blog/posts/2013/04/announcing-firepad-our-open-source/), snippet). Firebase's own
guide to structuring data teaches through a chat app. Its first lesson is that nesting is a trap: "when you fetch
data at a location in your database, you also retrieve all of its child nodes", so "listing the titles of chat
conversations requires the entire `chats` tree, including all members and messages, to be downloaded"
([Structure Your Database](https://firebase.google.com/docs/database/web/structure-data)).

From that one limit the rest of the practice follows. The guide's answer is **denormalization, defined as splitting
data into separate paths** so that rooms can be listed "by downloading only a few bytes per conversation". It keeps
many-to-many links on both sides (`users/$uid/groups/$gid: true` and the group's `members`), which it calls "a
necessary redundancy for two-way relationships", so that removing a member "has to be updated in two places"
([Structure Your Database](https://firebase.google.com/docs/database/web/structure-data); verification.md
corrects one note's "necessary cost" to these words). Queries arrived in November 2014 with **one order-by per
query**, which still holds: "Calling an order-by method multiple times in the same query throws an error"
([Work with Lists of Data](https://firebase.google.com/docs/database/web/lists-of-data)). In 2015 multi-path updates
let a client write every copy in one call, and the blog's "Client-side fan-out" post made copying a post into each
follower's timeline the house pattern
([Firebase blog, 2015](https://firebase.googleblog.com/2015/10/client-side-fan-out-for-data-consistency_73.html),
snippet). Cloud Functions (2017) moved the copying to the server, and Google's `functions-samples` became a catalogue
of derived values kept by triggers: child counts for likes, trimmed chat history, moderation, notifications
([firebase/functions-samples](https://github.com/firebase/functions-samples/), snippet).

Cloud Firestore (October 2017) fixed the download problem with documents and subcollections. Its 2017 comparison
post noted that on the old database "trying to create a query across multiple fields was a lot of work and usually
involved denormalizing your data", and recommended that new apps start on Firestore
([Firebase blog, 2017](https://firebase.blog/posts/2017/10/cloud-firestore-for-rtdb-developers)). Firestore
kept the habit of copying, though, because it **still has no joins in the edition most apps use**, and because it
bills every document read. Query power arrived one release at a time: `array-contains` (2018), collection-group
queries (2019), `in` (2019), `!=` (2020), `count()` (December 2022), OR queries (2023), `sum`/`average` (late 2023)
(dates from release-note search summaries, not fetched; see
[firestore_patterns_and_limits.md](firebase-notes/firestore_patterns_and_limits.md)).
Joins came only in April 2026, as "JOIN capabilities via subqueries" in the Enterprise edition's pipelines
([Firebase blog, Apr 2026](https://firebase.blog/posts/2026/04/firestore-pipelines-ga/)).

The limits that forced each adaptation are now documented in Firebase's own words, and several popular figures
turn out to be folklore. The Realtime Database caps a database at **200,000 simultaneous connections (100 on the
free Spark plan) and about 1,000 writes a second**, a soft limit beyond which writes "may be rate-limited"
([RTDB limits](https://firebase.google.com/docs/database/usage/limits)). Teams that outgrow it shard across up to
1,000 instances, but "Realtime Database doesn't support queries across database instances"
([Scale with Multiple Databases](https://firebase.google.com/docs/database/usage/sharding)). Firestore caps a
document at **1 MiB** ([Quotas](https://firebase.google.com/docs/firestore/quotas)). It says the rate at which one
document can be updated "depends highly on the workload" ([Best practices](https://firebase.google.com/docs/firestore/best-practices)),
and the often-quoted "one write per second per document" survives in Firebase's docs only in a sample's docstring
on the distributed-counters page ([Distributed counters](https://firebase.google.com/docs/firestore/solutions/counters)),
besides the counter extension's README ([firebase/extensions](https://github.com/firebase/extensions/tree/master/firestore-counter), snippet).
The "500/50/5" ramp rule is also gone from the current page, which says instead that throughput "can double every
few minutes" ([Understand reads and writes at scale](https://firebase.google.com/docs/firestore/understand-reads-writes-scale)).
An indexed timestamp still caps a collection at **500 writes a second**
([Best practices](https://firebase.google.com/docs/firestore/best-practices)). Each limit produced a workaround
that keeps a second copy: sharded counter documents, summary fields updated in transactions, a search index in
another service, a BigQuery mirror for reports, and CDN bundles for common reads.

The bill for those copies is the most consistent complaint in the record. A vendor guide that profits from
migrations says denormalized copies work "until one business change must update many copies of the same field",
after which teams maintain "fan-out writes, Cloud Function sync jobs, and ad hoc repair scripts"
([Render](https://render.com/articles/firebase-alternatives-production-backend), snippet, vendor). The open-source
`firestore-denormalize` tool is built around `rebuild` and `verify` commands to find what the sync missed
([GitHub](https://github.com/fire-launch/firestore-denormalize), snippet). InstantDB's founding essay names
"relations and permissions" as Firebase's two dealbreakers ([stopa.io](https://stopa.io/post/296), snippet,
vendor). The teams that left mostly went to Postgres. They gained the query and lost the client: listeners that
"just" push, and offline persistence ([Cotera](https://cotera.co/articles/supabase-vs-firebase-comparison), search
summary). The most telling move kept the listeners and changed where shape and permission live. Lovable replaced
browser `onSnapshot` listeners, whose rules "had to mirror the Go API's permissions model", with a server that
decides authorization and data shape and peaks above two million concurrent subscriptions
([Lovable](https://lovable.dev/blog/lovable-realtime-service), search summary). That is catboat's own arrangement:
the server asks the query for each who, and the page receives only what its who may see.

## Every Firebase pattern becomes a branch of a view

Firebase's rules decide whether a whole read is allowed. They never trim one. The Realtime Database docs have their
own section headed "Rules Are Not Filters": "reading at the parent location will fail completely" even if every
child is readable ([RTDB core syntax](https://firebase.google.com/docs/database/security/core-syntax)). Firestore
says the same: "queries are all or nothing", and "you must write your queries to fit the constraints of your
security rules" ([Securely query data](https://firebase.google.com/docs/firestore/security/rules-query)). So **an
app's data had to be laid out by who may read it**: per-user subtrees, `members` arrays checked by
`array-contains`, public and private halves of a profile in separate documents, and per-recipient inbox copies
written by a trigger. A query had to repeat the rule's constraint, even in the RTDB's query-based rules
(`query.orderByChild === 'owner' && query.equalTo === auth.uid`)
([RTDB rules conditions](https://firebase.google.com/docs/database/security/rules-conditions)). The cost of getting
this wrong is public. In March 2024 researchers found about 900 misconfigured Firebase sites exposing some 125
million records ([The Register](https://www.theregister.com/2024/03/18/google_firebase_cloud_security/), snippet).

catboat's query is the filter. A page names only a doc, and the server asks `doc_<name>` for that one who
([spec.md](../spec.md), phases 1 and 2). In Northwind the rule "you see the orders taken by you or by anyone
below you" is one view, `sees`, joined into every doc that lists orders
([northwind.sql](../../examples/northwind/northwind.sql)). There is no broader query a page could send, and no
second permission system to keep in step with the first. Every other Firebase pattern maps onto a view the same
way: what Firebase stored, the view works out. The table below gives the mapping, using the shapes and measurements
of the todo 12 research ([research.md](research.md); [results.json](results.json), the catalogue).
"Today" means catboat's table-level answer: every open doc whose view reads a table that the write changed is
asked again. "Reach" means the derived answer that `12.patch` prototyped.

| Firebase pattern                                 | What Firebase stores                                               | What a catboat view does instead                                                               | Shape (catalogue)                                | What a write costs after it                                                                                                            |
| ------------------------------------------------ | ------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------- | ------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| Flattened tree (chat titles apart from messages) | separate top-level paths                                           | two docs over the same tables, `chats` and `chat/<id>`                                         | selection; doc name from the row's key           | a message reaches `chat/<id>` for whoever has it open; exact under reach                                                               |
| Denormalized copy (author's name on each post)   | the name in every post, kept by fan-out or a function              | a join to the person's row                                                                     | inner join (bilinear)                            | a rename asks again every open doc that joins that person; today, every open doc of every view that reads the table; nothing to repair |
| Two-way index nodes (many-to-many)               | membership written on both sides                                   | one link table read from either side by its index (lists' `share`)                             | join; who relation                               | a share row reaches that member's `lists` and every who at `list/<id>`                                                                 |
| Fan-out on write (feeds, inboxes)                | one copy per follower, open or not                                 | a feed view joining follows to posts for each who                                              | join through a who relation                      | asks again only the feeds of followers that are open now                                                                               |
| Subcollections, collection-group queries         | nested collections; a cross-parent index                           | a table holding its parent's key; the doc name says the parent                                 | doc name from the row's key                      | exact: `('*', 'list/' \|\| r.list)`                                                                                                    |
| Counter, distributed counter, write-time average | a stored count or shards; an average kept in a transaction         | `count`, `sum`, `avg` in a correlated subquery or `group by` (`doc_suppliers`, `doc_sales`)    | correlated aggregate; group by                   | the outer row or group the row falls into; for a doc everyone has open, once per who (deferred 122)                                    |
| Rank on a leaderboard                            | a `rank` field written by a scheduled function, stale between runs | a count of higher scores, or a window                                                          | window (missed by `12.patch` when it spans docs) | the doc asked again whole; the reader must fall back                                                                                   |
| Pagination by cursors                            | nothing stored; the client passes `startAfter(lastDoc)`            | a fixed window (`limit` 50) is a view; a page chosen by the reader is not                      | `order by … limit`                               | a new row moves the window: one thing new, one gone                                                                                    |
| Search (Algolia, Typesense)                      | a second copy in another service, with keys re-imposing visibility | a per-who filter row joined into a `search` doc ([deferred.md](../deferred.md) §3.2)           | join on a who-bound row                          | every open `search` doc whose filter the changed row matches                                                                           |
| Presence (`.info/connected`, `onDisconnect`)     | a status node written by the server on disconnect                  | nothing yet; catboat's `heard`, the docs each who has open, is a temp table that no view reads | none                                             | none until the library offers a doc of it                                                                                              |
| TTL and expiry                                   | a timestamp, deleted "typically within 24 hours"                   | a comparison with `strftime('now')` in the view                                                | reads the clock: no row reaches it               | missed by today's answer and by reach alike                                                                                            |
| Rules as the visibility model                    | data laid out by audience; queries that repeat the rule            | the who relation inside the view (`asks`, `sees`, `us`)                                        | who relation                                     | broadest of all: it is most of Northwind's over-asking                                                                                 |

The table shows where each side pays. **Firebase pays per copy, at write time, whether anyone is looking.** A
fan-out writes to every follower's feed. A Cloud Function rewrites every duplicate of a renamed field. Each
listening client is then billed again, "a read each time a document in the result set is added or updated"
([Firestore pricing](https://firebase.google.com/docs/firestore/pricing)). **catboat pays per open doc that a
write reaches, and only while it is open.** A post to a thousand followers, three of whom have their feed open, asks
three docs, or one with deferred 122's single asking. When nobody has a doc open, a write costs nothing beyond the
write itself. The view never drifts either. Its oracle, asking every open doc again and comparing, is the
definition of correct, and the reach prototype missed no change against it over 1,000 writes on each of lists, cafe
and Northwind ([research.md](research.md)).

Three Firebase behaviours carry over directly. First, a live query must report things that leave it as well as
things that arrive. The RTDB already did this for a limited query: "you receive `child_added` events for items that
enter the query and `child_removed` events for items that drop out of it so that the total number stays at 100"
([Work with Lists of Data](https://firebase.google.com/docs/database/web/lists-of-data)). Firestore's `removed`
covers a document that "no longer matches the query"
([DocumentChange.Type](https://firebase.google.com/docs/reference/android/com/google/firebase/firestore/DocumentChange.Type)).
catboat's delta gives the same, things new, changed and gone, by comparing the doc's JSON
([spec.md](../spec.md), phase 9). Second, reconnecting has a cost. Firestore bills a listener that was away
more than 30 minutes "as if you had issued a brand-new query"
([Firestore pricing](https://firebase.google.com/docs/firestore/pricing)). A catboat page that returns sends each
doc's `rev`, and is sent nothing when the rev still matches and the doc's top whole when it does not (phase 1).
Third, some copies are meant to stay frozen. Firebase guides keep an order line's product snapshot as a deliberate
copy ([firebase.live](https://firebase.live/firestore-data-modeling-best-practices-for-scalable-apps), snippet), and
Northwind does the same: `order_line.price` is the price at the time of the order, copied by the `add_line`
trigger. **A normalized catboat store still copies business facts. What it never stores is a derived value.**

## Northwind proves the live join, not yet the cheap one

Peter's hypothesis is: "I hope northwind proves that a general, normalized model is realtime too." Firebase's
record answers it in two parts, correctness and cost, and gives different answers to each.

On correctness, the evidence is on catboat's side, and it is strong. Google has spent nine years widening what a
Firestore query can ask, yet the live path still accepts only what one changed document can decide. "You can't use
aggregation queries with real-time listeners and offline queries"
([Aggregation queries](https://firebase.google.com/docs/firestore/query-data/aggregation-queries)). "Pipeline
operations don't support realtime listeners", and the 2026 joins arrive only as pipelines
([Pipelines overview](https://firebase.google.com/docs/firestore/enterprise/pipelines-overview);
[Get realtime updates](https://firebase.google.com/docs/firestore/query-data/listen)). A live count, a live total or
a live joined view on Firestore therefore still needs a value that the app stores and keeps in step. Northwind keeps
every one of those live from normalized tables:

- order totals are a correlated `sum` over `a_line`, read by `doc_order`, `doc_orders` and `doc_customer`;
- monthly sales per employee are a `group by` in `doc_sales`;
- supplier product counts are a correlated `count` in `doc_suppliers`;
- each order's visibility is a join through the recursive `below`;
- a customer's own view is a second branch of the same doc, opened by the customer's link.

The catalogue's hand-written reach for all of it missed nothing in 1,000 random writes, and catboat's table-level
answer misses nothing today by construction ([results.json](results.json)). When the VP moves an employee to another
boss, every doc built on `sees` (`doc_orders`, `doc_order`, `doc_customer`, `doc_sales`, `doc_employee`) shows
the change, and nobody writes a fan-out for it. Firebase's
"denormalize, then keep copies in step" has no equivalent here, because there are no copies to keep in step.

On cost, the Firebase record predicts where a normalized model will strain, and catboat's measurements confirm the
prediction. Firestore's docs warn that "snapshot listeners that try to filter too much incoming data might be
slow even if the result set is small" ([Understand real-time queries at scale](https://firebase.google.com/docs/firestore/real-time_queries_at_scale)).
That is the who-relation shape. In Northwind a change to an employee reaches every who at or above that employee,
and the catalogue's hand-written reach counts **177,973 docs that changed against 418,733 asked by reach and 2,617,383 asked by today's
table-level answer** over 1,000 writes ([results.json](results.json)). Reach brings the cost to within about
2.4 times the minimum, against nearly 15 times today. The `12.patch` reader still falls back on `employee`,
`shipper` and `supplier`, so a line's quantity improves only from 4.54 to 3.78 ms with the VP at 200 orders
([research.md](research.md)). The second strain is the doc that many people have open. Firestore bills
one read per listener per changed document, and catboat asks one shared list once per who: **38 s a write with a
thousand pages open, 1.5 s with deferred 122's single asking**. Of that 1.5 s, 95% goes to making a thousand
answers, of which only two differ ([research.md](research.md)). Firebase answers the same problem with
bundles built once and served from a CDN ([Firestore bundles](https://firebase.blog/posts/2021/04/firestore-supports-data-bundles/),
snippet). In catboat that would be one answer for every who that the view answers alike, and nobody has yet worked
out how to tell those whos apart from the view alone.

The Firebase record also marks the edges of the hypothesis. A normalized model makes its integrity rules the
app's job. Northwind's `below` never ends if two employees report to each other (todo 154), and on Firestore that
cycle could not have been expressed at all. Normalizing alone does not make an aggregation fast. A team that moved
from Firestore to SQL found its slow aggregation page "stayed slow" ([daily.dev](https://daily.dev/posts/we-moved-off-firestore-the-slow-page-stayed-slow--4d6gl5l6z),
search summary). `doc_sales` recomputes its groups at each asking, which is cheap for 830 orders and will not be
cheap for every app. Firebase's write-time copies win where reads vastly outnumber writes and audiences are large,
which is the "public consumer sites" that catboat's README says it is not for ([README](../../README.md)). A
store has one writer ("One process holds the store, and writes are made one at a time", [spec.md](../spec.md)
§8). That rules out Firestore's per-document contention, but every write's delta then waits behind the one before
it. The fairest verdict is that **Northwind proves a general, normalized model is realtime-correct today, and that
it is realtime-cheap wherever a changed row reaches few docs**. The who relation and the doc with many open are
where it is not cheap yet, and they are todo 12's and deferred 122's.

## Chat, inboxes and leaderboards lead the missing examples

Firebase's own samples, codelabs, solution pages and blog posts show which kinds of document people build most,
though no usage survey exists and the ranking below rests on what Google chose to document and what forums keep
asking ([use_cases_modeled.md](firebase-notes/use_cases_modeled.md)).
Chat dominates: it is the founding product, the worked example of the structure guide, and the subject of the
presence, moderation and history-trimming samples. Feeds, inboxes and notifications come next, then counters,
ratings and leaderboards (the distributed-counter and aggregation solution pages, the FriendlyEats codelabs on
every platform, and a leaderboard codelab). Search is in heavy demand: an official solution page that points to
third parties, sync extensions, and Mobbin's move to Supabase over it ([Basedash](https://www.basedash.com/blog/how-mobbin-moved-from-firebase-to-supabase),
search summary). Expiry gained an official TTL in 2022. Bookings and calendars appear only in forum questions about
what went wrong: no unique constraint to stop a double booking, and no range filter on two fields to find
overlapping events ([Stack Overflow 71193312, mirror](https://kaweah.freedombox.rocks/kiwix/stackoverflow.com_en_all_2023-11/questions/71193312/combine-two-datasets-in-nosql-firestore-where-one-is-date-range-and-one-is-dat),
snippet).

catboat's examples already cover kinds that Firebase's material covers least: shared lists and grouping (lists,
aisles), orders through a workflow (the café), business data with a hierarchy and reports (Northwind),
collaborative agreement (spec) and tasks with dependencies (tasks). The ranking below orders the gaps by Firebase
evidence, then says which view shape each would test for the first time, because that is what an example adds to
the delta's tests.

| Rank | Kind of doc                  | Firebase evidence                                                                     | What it would test in catboat                                                                                                                          |
| ---: | ---------------------------- | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
|    1 | Chat with history            | founding use; structure guide; presence page; history-trimming and moderation samples | `room/<id>` keyed docs; a latest-N window (`limit`) whose things enter and leave; unread counts per who (a correlated subquery bound to who); presence |
|    2 | Inbox, feed, notifications   | 2015 fan-out post; FCM sample; feed threads                                           | fan-out as a join through a who relation: many recipients, few open                                                                                    |
|    3 | Leaderboards, polls, ratings | counters and aggregation pages; FriendlyEats; leaderboard codelab                     | an aggregate in a doc everyone has open, written often (deferred 122); a rank as a window                                                              |
|    4 | Search                       | official page names third parties only; extensions; native only in 2026 Enterprise    | the parameter wall ([deferred.md](../deferred.md) §2), worked as a per-who filter row (§3.2)                                                           |
|    5 | Reminders and expiry         | TTL (2022); "delete old nodes" sample                                                 | the clock: the one shape no changed row reaches                                                                                                        |
|    6 | Bookings                     | forums only; double-booking via deterministic IDs and transactions                    | a refusal in the app's words from a constraint or an overlap trigger; little new for the delta                                                         |
|    7 | Calendars                    | forums only; two-field range and recurrence                                           | range overlap in plain SQL; recurrence through a recursive CTE; wall-clock time and zones                                                              |

Three examples would cover all seven. **A club's chat** covers ranks 1, 2 and 4: rooms, a window of recent
messages, unread counts, a mentions inbox, and a filter-row search. **A poll and leaderboard** covers rank 3, and is
the clearest test for deferred 122 and for answering many whos alike. **A room-booking calendar** covers ranks 5 to
7: bookings refused in words when they overlap, a week view, and reminders and holds that lapse with the clock.
Presence deserves separate treatment. Firestore "doesn't natively support presence", and the official workaround
runs a second database that "might report an incorrect presence state" when the two connections differ
([Build presence in Cloud Firestore](https://firebase.google.com/docs/firestore/solutions/presence)). catboat's
server already holds what presence needs, the docs each who has open (`heard`), on the same websocket that carries
the docs. Offering presence as a doc of the library's own, as `members` is, would ask nothing of an app. That is the
shape the spec's rule allows, and it should be weighed before any app writes connection state into its tables.

## Pre-bake reach strategies the way Firestore's matcher does

Firestore publishes how its listeners are kept live. A write is committed to a changelog that "establishes a
strict ordering of changes", fanned out to subscription handlers, and run through a **reverse query matcher**:
"Instead of searching through documents to find those that match a query, it efficiently searches through queries
to find those that match an incoming document." Only after a match does "the system evaluate the database's
Firebase Security Rules". A new listener starts as a "polling query" and can move "back from a listening state to a
polling state" when the changelog is rebalanced ([Understand real-time queries at scale](https://firebase.google.com/docs/firestore/real-time_queries_at_scale)).
Five lessons follow for catboat:

1. **Inversion is the core.** catboat's equivalent is `heard` joined with what a changed row reaches. The reach
   query runs once per changed row, not once per open doc.
2. **Firestore buys inversion by narrowing its query language.** Joins, aggregates and pipelines stay off the live
   path. catboat accepts any SQL and must classify instead, keeping today's full asking as the "polling state" for
   whatever it cannot classify.
3. **Visibility cannot come after the match.** In catboat the who relation is part of the view, so the classifier
   must treat a change to `asks`, `sees` or `us` as a match in its own right.
4. **Ordering comes free.** Firestore needs a changelog to promise that "your app never receives notifications of
   updates that are out of order". A single-writer store gives that order for nothing.
5. **Big writes delay the delta.** Firestore warns that "large batches … might actually increase the notification
   time for snapshot listeners". `12.patch` measured the same thing: a bulk write runs 1.7 to 6 times slower
   ([research.md](research.md)).

Fable's review of `12.patch` gives the governing rule: **fall back unless every clause has a rule**. A miss breaks
the spec, and the fallback costs only what catboat pays today. With that rule, the classifier should recognise each
`doc_` branch's shape and attach a tested strategy. The strategies below come from the catalogue's 28 views and the
Firebase documents above. Each must be checked against the full-recompute oracle on every example.

| Shape the classifier recognises                     | Seen in                                                                     | Firebase counterpart                                                                                                                                               | Strategy: which docs a changed row reaches                                                                                                                              | Guard                                                                         |
| --------------------------------------------------- | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Keyed doc: who and doc are expressions of the row   | `doc_list` items, `doc_order` lines, a chat room's messages                 | a listener on one path or document                                                                                                                                 | compute `(who, doc)` from the old and new row; no query                                                                                                                 | the old row before the write, the new row after                               |
| Join through indexed tables                         | `doc_lists`, `doc_orders`, a feed                                           | fan-out to followers                                                                                                                                               | the branch with the row in its table's place, the others read by index; one reach for each time a table is read                                                         | every join column indexed (Northwind's "What the view joins by")              |
| Who relation (`asks`, `sees`, `staff`, `us`)        | every Northwind doc                                                         | rules evaluated after the match                                                                                                                                    | `(who, '*')` for each who whose relation the row changes, before and after                                                                                              | the broadest shape; it is most of Northwind's over-asking, so measure it      |
| Cross join with who: one doc for everyone           | `doc_menu`, `doc_tasks`, `doc_customers`, a poll                            | bundles; one listener result for many clients                                                                                                                      | `('*', doc)`, asked once for every who (122), then grouped by the who-columns that reach the fields (`mine`, `us`, `boss`) so that whos answered alike share one answer | key by `heard`'s who; a test on order through an index and `analyze`          |
| Correlated aggregate or `group by`                  | `doc_suppliers`, `doc_sales`, order totals, vote counts                     | counters, write-time aggregation (not listenable)                                                                                                                  | the outer row or group that the correlation binds to the row; drop the aggregate itself                                                                                 | a correlation bound to who reaches that who alone                             |
| Window or `order by … limit`                        | a leaderboard's top ten, a chat's latest 50                                 | RTDB `limitToFirst` `child_added`/`child_removed`                                                                                                                  | the doc whole; the delta tells what entered and left                                                                                                                    | fall back where a window spans docs unless it is partitioned by who and doc   |
| Uncorrelated subquery                               | Northwind's every shipper, every supplier, every boss                       | none                                                                                                                                                               | every open doc of the view, narrowed by the `iif` condition that guards the field                                                                                       | none needed: today's answer, narrowed                                         |
| Recursive closure                                   | `below`, `before_brick`                                                     | none (not expressible)                                                                                                                                             | the closure before and after the write                                                                                                                                  | a cycle never ends (todo 154): refuse it in a trigger, or bound the recursion |
| Reads the clock                                     | members' `ended`, `doc_code`'s day after approval; reminders, holds, expiry | TTL: deleted "typically within 24 hours", and expired documents "continue to appear in queries" until then ([TTL](https://firebase.google.com/docs/firestore/ttl)) | a timed asking: from each comparison with `now`, the next instant its answer flips (an `until`, an approval plus a day, a due time), and ask that doc again then        | no row reaches it, so without a timer it is missed, as today                  |
| Reads `sqlite_master`, or any clause without a rule | `doc_code`                                                                  | a listener falling back to polling                                                                                                                                 | table-level, and every doc on a change of shape                                                                                                                         | the default                                                                   |

The clock row deserves attention before a reminders example is written. It is the one shape the catalogue marks
"no", and today's table-level answer already misses it. Firestore's TTL shows the cost of leaving time to cleanup:
an expired document stays readable for up to a day, so every app filters `expireAt > now` itself. A timed asking,
derived from the view's own comparisons with `now`, would keep catboat's promise without asking the app for
anything. The cross-join row is where the largest saving lies. Answering a thousand whos from two distinct answers
is the same move as Firestore's bundles, made safe because the view says which who-columns reach the fields.

## Conclusion

Firebase's history amounts to a fourteen-year argument that a live query can only cover what one changed document
decides. Google kept joins, aggregations and pipelines off the live path even after building them in 2026, and
every app paid for the rest in stored copies. catboat makes the opposite bet. Any SQL is live, full asking is what
makes it correct, and classifying shapes only buys speed. Peter's hypothesis is therefore no longer a question of
whether normalized data can be realtime, which Northwind already shows, but of how much each write costs. That
cost depends on two shapes Firebase never had to face: visibility computed inside the query, and one doc shared by
many whos.

The practical consequence is that the next examples should be chosen to stress shapes, not to cover more domains.
A chat, a poll and a booking calendar would put every untested shape in the table above (a window that moves, an
aggregate many people watch, the clock) under the oracle. Presence and timed asking would then be library
additions that ask nothing of an app. The research could not settle three things: the ranking of use cases rests
on what Firebase chose to document, not on usage data; the VLDB paper describing Firestore's matcher in full was not
read; and whether Bun's SQLite build carries FTS5 for search inside the store was not checked.
