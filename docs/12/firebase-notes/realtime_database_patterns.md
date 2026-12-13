# How developers modeled data in the Firebase Realtime Database (2012 to 2026)

Method note: this session's network refused `firebase.google.com`, `firebase.blog` and `firebase.googleblog.com`
(DNS refused), so no Firebase page was fetched whole. Every claim below rests on web-search result snippets of the
cited pages, and is marked so where the wording matters. Stack Overflow answers were reached only through mirrors
(kiwix copies of `stackoverflow.com_en_all_2023-11`). A writer who needs verbatim quotes should fetch the cited
pages once those hosts are allowed.

## What was built on it, and when (the apps and their data, with a timeline)

### Takeaway

The Realtime Database began as the backend of a chat widget (Envolve, 2011) whose users were already syncing game
state through it; it was launched as a general JSON-tree sync service in 2012, and its canonical uses stayed chat,
presence, multiplayer game state and collaborative apps. After Cloud Firestore (Oct 2017) Google steered new projects
away from it, but kept it as the place for presence and low-latency shared state.

### Cited Findings

- Envolve, founded by James Tamplin and Andrew Lee in 2011, was a chat widget for websites; developers were using it
  to sync application data such as game state, not only chat, and the founders split the real-time backend out as
  Firebase — [Wikipedia: Firebase](https://en.wikipedia.org/wiki/Firebase); [Hackernoon, "The Firebase Story"](https://hackernoon.com/how-to-build-a-product-loved-by-millions-and-get-acquired-by-google-the-firebase-story-82dab4e3e80c) (snippets)
- Launch: public launch April 2012 per Wikipedia; Hackernoon says development began Sept 2011 and first customers
  built on it from Jan 2012 (sources differ on the month) — [Wikipedia](https://en.wikipedia.org/wiki/Firebase); [Hackernoon](https://hackernoon.com/how-to-build-a-product-loved-by-millions-and-get-acquired-by-google-the-firebase-story-82dab4e3e80c)
- Google acquired Firebase in October 2014; one account gives 110,000 active accounts at the time — [Y Combinator profile](https://www.ycombinator.com/companies/firebase); [Hackernoon](https://hackernoon.com/how-to-build-a-product-loved-by-millions-and-get-acquired-by-google-the-firebase-story-82dab4e3e80c)
- Google's docs describe it as for "rich, collaborative applications by allowing secure access to the database
  directly from client-side code", with local changes merged on reconnect — [Firebase Realtime Database docs](https://firebase.google.com/docs/database/index.html) (snippet)
- Multiplayer game state: Google Doodle Lotería (blog, Jan 2020) — "The multiplayer component was built entirely with
  the Firebase Realtime Database", with Cloud Functions creating random public games — [Firebase blog, 2020-01](https://firebase.googleblog.com/2020/01/google-loteria-realtime-database.html) (snippet)
- Firebase Quickdraw (Firebase blog, June 2022): the database "is the core of the multiplayer game mode", keeping game
  state synchronized across clients — [Firebase blog, 2022-06](https://firebase.blog/posts/2022/06/firebase-quickdraw) (snippet)
- In-game chat: the studio FUN-GI built guild/squad chat for House Flip on it ("a natural fit for a chat system"); clients
  attach handlers for values added, changed or removed — [Medium, firebase-developers](https://medium.com/firebase-developers/how-to-implement-a-guild-chat-with-firebase-realtime-database-64e2825dfd00); [part 2](https://medium.com/firebase-developers/guild-chat-unity-hook-up-with-firebase-realtime-database-benjamin-button-edition-part-2-6b4a66b906a5) (snippets)
- The docs' own worked example of structure is a chat app (chat metadata, members, messages under separate top-level
  nodes) — [Structure Your Database](https://firebase.google.com/docs/database/web/structure-data) (snippet)
- Oct 2017: Cloud Firestore launched, taking "inspiration from what developers liked about the Realtime Database while
  tackling its main shortcomings in data structuring, querying, and scaling"; "not a drop-in replacement" —
  [Google Developers blog, 2017-10](https://developers.googleblog.com/2017/10/introducing-cloud-firestore-our-new.html) (snippet)
- The 2017 comparison post (updated Jan 2019) calls the RTDB "basically a giant JSON tree" and recommends new apps start
  on Firestore unless they have needs that suit the RTDB — [Firebase blog, "Cloud Firestore vs the Realtime Database", 2017-10](https://firebase.blog/posts/2017/10/cloud-firestore-for-rtdb-developers) (snippet)
- Current docs (2026) still say "we still recommend our newer database, Cloud Firestore, for most new projects", and
  that both can be used in one project — [Scale with Multiple Databases](https://firebase.google.com/docs/database/usage/sharding); [Choose a Database](https://firebase.google.com/docs/database/rtdb-vs-firestore?hl=ca) (snippets)
- Firestore has no native presence; Google's official answer is to track connection state in the RTDB and mirror it into
  Firestore with Cloud Functions — [Build presence in Cloud Firestore](https://firebase.google.com/docs/firestore/solutions/presence?authuser=6) (snippet)

### Inferences

- Timeline of the modeling practice, assembled from the dated sources here: 2012–2014 the tree with no server-side
  ordered queries beyond priority (SQL-style queries were a 2013 blog series, "Queries part 1: common SQL queries",
  later marked superseded); Apr 2013 "Denormalizing your data is normal"; Nov 2014 real queries and `.indexOn`;
  Sept–Oct 2015 multi-path updates and client-side fan-out; Mar 2017 Cloud Functions (server-maintained derived data);
  Oct 2017 Firestore, after which the RTDB is positioned for presence and high-frequency small shared state; later,
  `ServerValue.increment` removes most counter transactions.
- The "kinds of app" are those whose screens are a live view of a small shared subtree: a room's messages, a game's
  state, who is online. Feeds and many-to-many social data were possible but needed the heaviest denormalization.

### Gaps

- No Firepad (collaborative text editor on the RTDB) source was surfaced by search, so collaborative editing is
  attested only by Google's general "collaborative applications" wording.
- No source found for live dashboards or notifications as named use cases, nor for usage share by app type.

## The modeling patterns Firebase recommended and developers adopted

### Takeaway

Firebase's guidance was consistent from 2013 on: keep the tree flat, duplicate data to where it is read, keep
many-to-many links as index nodes on both sides, write all copies at once with multi-path updates (from 2015), declare
`.indexOn` for the one child you order by (from 2014), page with key cursors, and use the server's special locations
and values (`.info/connected`, `onDisconnect`, server timestamp, transactions, later `increment`) for presence, time and
counts.

### Cited Findings

Flatten, don't nest

- Nesting is allowed to 32 levels, but "it's best to keep your data structure as flat as possible"; fetching a location
  downloads all of its children, and granting read or write at a node grants it on all data beneath — [Structure Your Database](https://firebase.google.com/docs/database/web/structure-data) (snippet)
- Splitting data into separate paths ("denormalization") lets "the flattened data ... be efficiently downloaded in
  separate calls, as it is needed" — [Structure Your Database](https://firebase.google.com/docs/database/web/structure-data) (snippet)

Denormalize and duplicate

- The Firebase blog's April 2013 post "Denormalizing Your Data is Normal" is widely cited; a freeCodeCamp summary
  quotes the Firebase view that "disk space is cheap, but a user's time is not" and describes denormalization as
  storing redundant copies to improve read performance — [freeCodeCamp, "Firebase: 5 way too common misconceptions"](https://www.freecodecamp.org/news/firebase-5-way-too-common-misconceptions-93b843ee1b93/) (snippet). The original
  post (firebase.blog, 2013) could not be fetched or found by search.
- "Many times you can denormalize the data by using a query to retrieve a subset of the data" — [Structure Your Database](https://firebase.google.com/docs/database/server/structure-data) (snippet)

Index nodes for many-to-many

- Users and groups: store the link on both sides (`users/$uid/groups/$gid: true` and `groups/$gid/members/$uid: true`);
  "This redundancy is a necessary cost of two-way relationships"; removing a user from a group means writing two
  places; with ids as keys and `true` as values, "checking for a key becomes a simple read of the path and a null
  check"; reading a list via such an index is "faster and a good deal more efficient than querying or scanning the
  data" — [Structure Your Database](https://firebase.google.com/docs/database/web/structure-data) (snippet)

Fan-out writes (multi-path updates)

- Sept 2015 release ("Introducing multi-location updates and more") added deep-path/multi-location updates to the
  Android, iOS and JS SDKs "to easily denormalize data across multiple nodes" — [Firebase blog, 2015-09](https://firebase.blog/posts/2015/09/introducing-multi-location-updates-and_86) (snippet)
- Oct 2015 "Client-side fan-out for data consistency": multi-path updates let a client update several locations with one
  object, the data "fanned" across locations; the hard part of duplication is keeping each copy up to date; example is
  a social network post copied into followers' timelines — [Firebase blog, 2015-10](https://firebase.googleblog.com/2015/10/client-side-fan-out-for-data-consistency_73.html) (snippet)
- The save-data docs state the RTDB supports multi-path updates; a third-party course calls them atomic (all succeed or
  none) — [Saving Data](https://firebase.google.com/docs/database/admin/save-data); [CoddyKit](https://www.coddykit.com/courses/firebase/fan-out-data-updates-2466791.md) (snippets; atomicity from a third party)
- A known hole: if a new fan-out target appears between computing the update and sending it, copies go out of sync; the
  suggested fix is one path as source of truth and the others derived from it — [Stack Overflow q. 42228099 (mirror)](https://kaweah.freedombox.rocks/kiwix/stackoverflow.com_en_all_2023-11/questions/42228099/having-consistency-during-multi-path-updates-when-the-paths-are-not-determinis) (snippet)

Queries, `.indexOn`, pagination

- Nov 4, 2014 "Firebase, now with more querying": queries begin with `orderByChild()`, `orderByKey()` or
  `orderByPriority()` and combine with `limitToFirst()`, `limitToLast()`, `startAt()`, `endAt()`, `equalTo()`; a new
  rule type, `.indexOn`, declares the child keys queries use — [Firebase blog, 2014-11](https://firebase.googleblog.com/2014/11/firebase-now-with-more-querying.html) (snippet)
- The 2013 post "Queries, part 1: common SQL queries" was updated on 4 Nov 2014 to say advanced querying had since been
  released — [Firebase blog, 2013-10](https://firebase.googleblog.com/2013/10/queries-part-1-common-sql-queries.html) (snippet)
- One filter per query: Frank van Puffelen's repeated answer is that the RTDB "can only query on a single child
  property"; the workaround is a composite property (e.g. `"red_hex_111"`) or remodeling into categories; Firestore
  later allowed multi-field filters — [firebase-talk thread](https://groups.google.com/g/firebase-talk/c/xAgjGKohJz8); [SO q. 42365816 (mirror)](https://kaweah.freedombox.rocks/kiwix/stackoverflow.com_en_all_2023-11/questions/42365816/select-from-firebase-database-using-more-than-one-where-conditions) (snippets; the search tool summarized several of his answers, canonical question is SO 26700924)
- Pagination: start with `limitToLast(n)`, then use the oldest loaded key as an `endAt` cursor with `orderByKey`, fetch
  n+1 and drop the duplicate; push keys sort chronologically, which makes key cursors work — [Hackernoon, "Infinite scrolling in Firebase"](https://hackernoon.com/infinite-scrolling-in-firebase-e28bfbc53578); [Medium, "Collection Queries with Firebase"](https://medium.com/how-to-firebase/collection-queries-with-firebase-b95a0193745d) (snippets)
- Mixing `startAt` with `limitToLast` (or `endAt` with `limitToFirst`) gives unexpected results — [Medium, "Collection Queries with Firebase"](https://medium.com/how-to-firebase/collection-queries-with-firebase-b95a0193745d) (snippet)
- Paging live data is hard because items "tend to jump between pages" — [firebase-talk, "StartAt(x) and EndAt(y) for pagination"](https://groups.google.com/g/firebase-talk/c/_q3cA2mIx3M) (snippet)
- Helper libraries grew up for it: FirebasePaginator (JS), `firebase_pagination`'s RealtimeDBPagination (Flutter) — [GitHub deltaepsilon/firebase-paginator](https://www.github.com/deltaepsilon/firebase-paginator); [pub.dev firebase_pagination](https://pub.dev/documentation/firebase_pagination/latest/)

Presence, server timestamps

- `/.info/connected` is a client-local boolean updated as the connection changes, not synchronized between clients;
  `onDisconnect()` operations "live on the Firebase Realtime Database server"; the pattern registers them inside the
  `.info/connected` callback; `onDisconnect().set(serverTimestamp())` on `users/joe/lastOnline` records when a client
  went offline; `/.info/serverTimeOffset` estimates clock skew, though the server timestamp is "much more accurate,
  and preferable for most read/write operations" — [Enabling Offline Capabilities in JavaScript](https://firebase.google.com/docs/database/web/offline-capabilities.md.txt) (snippet)

Counters and transactions

- Before an increment primitive, counters used transactions: read current value, compute, retry if changed; a tutorial
  says up to 25 retries (unverified against official docs); transactions need a connection to be atomic — [RapidDevelopers tutorial](https://www.rapidevelopers.com/md/firebase-tutorial/how-to-use-transactions-in-realtime-database) (snippet)
- Transactions are not persisted across app restarts even with disk persistence on — [Offline Capabilities (Flutter)](https://firebase.google.com/docs/database/flutter/offline-capabilities.md.txt) (snippet)
- Google's functions-samples "child-count" keeps the length of a `likes` list in a separate property via a trigger and a
  transaction, recounting if the count is deleted — [firebase/functions-samples child-count](https://github-redirect.dependabot.com/firebase/functions-samples/blob/main/Node-1st-gen/child-count/functions/index.js) (snippet)
- Mar 2019 `FieldValue.increment` was Firestore's; in June 2019 a Firebase team member said the RTDB had no such
  feature and to use a transaction; the RTDB later got `ServerValue.increment(delta)` ("atomically increment the
  current database value", setting it to delta if absent or not a number) — [Firebase blog, 2019-03](https://firebase.blog/posts/2019/03/increment-server-side-cloud-firestore); [firebase-talk, 2019-06-18](https://groups.google.com/g/firebase-talk/c/JPLXIiRdnIo); [ServerValue (Android ref)](https://firebase.google.com/docs/reference/android/com/google/firebase/database/ServerValue.md.txt); [firebase-cpp-sdk issue 649](https://github.com/firebase/firebase-cpp-sdk/issues/649) (snippets)

Offline persistence

- Android/iOS/Flutter enable disk persistence with one call; `keepSynced(true)` keeps a location fresh; the default
  cache is 10 MB of previously synced data; offline writes are queued and persisted — [Offline Capabilities on Android](https://firebase.google.com/docs/database/android/offline-capabilities); [Apple platforms](https://firebase.google.com/docs/database/ios/offline-capabilities?hl=en) (snippets)

Learning material

- Google's "Firebase Realtime Database for SQL Developers" video series covers SQL vs NoSQL storage, eight common SQL
  queries translated one by one, joins, and converting relational models — [Firebase docs, video series](https://firebase.google.com/docs/database/video-series) (snippet; presenter and year not confirmed by search)

### Inferences

- The patterns form one system: flatten so a listener pulls only what a screen needs; that forces duplication; index
  nodes are duplication of links; multi-path updates (2015) and then Cloud Functions (2017) are tools to keep the
  copies in step. Each later feature made the earlier advice cheaper, not different.
- `.indexOn` lives in the security rules file, so the one place that described data shape (rules) also held its
  indexes and its validation: the rules file was the de facto schema.

### Gaps

- The text of the 2013 "Denormalizing Your Data is Normal" post (author, examples) could not be retrieved.
- The exact release date of RTDB `ServerValue.increment` was not found (after June 2019; the C++ issue implies about a
  year before it was filed).
- Whether the web SDK ever got disk persistence for the RTDB was not confirmed by these sources.
- No source in hand for priorities (`setPriority`), the pre-2014 ordering mechanism, beyond its naming in the 2014 API.

## Security rules as the visibility model

### Takeaway

RTDB rules are declared per path, cascade downward (a grant on a parent cannot be revoked below), and are applied
atomically: a read of a list is allowed or denied whole, never filtered per child. So what one person may read had to
be gathered under a path they may read, which is a further reason data was shaped by audience (per-user subtrees,
public/private splits).

### Cited Findings

- "Rules are applied in an atomic manner. That means that a read or write operation is failed immediately if there
  isn't a rule at that location or at a parent location that grants access"; reading `/records/` fails even when
  `rec1` grants its own read — [RTDB core syntax](https://firebase.google.com/docs/database/security/core-syntax) (snippet)
- Rules cascade: child rules can grant more but cannot revoke what a parent grants — [RTDB core syntax](https://firebase.google.com/docs/database/security/core-syntax.md.txt) (snippet)
- Read access at a node extends to all data under it, so nesting private data under readable data exposes it —
  [Structure Your Database](https://firebase.google.com/docs/database/web/structure-data) (snippet)
- "The structure of your rules should follow the structure of the data you have stored"; the common per-user rule is
  `$uid === auth.uid` on a user-scoped path — [RTDB rules conditions](https://firebase.google.com/docs/database/security/rules-conditions.md.txt) (snippet)
- "Security rules are not filters" is stated in Firestore's query-security docs ("queries are all or nothing"); Doug
  Stevenson notes the phrase appears in both RTDB and Firestore documentation — [Securely query data (Firestore)](https://firebase.google.com/docs/firestore/security/rules-query?hl=en); [Doug Stevenson, Medium](https://medium.com/@CodingDoug/what-does-it-mean-that-firestore-security-rules-are-not-filters-68ec14f3d003) (snippets)

### Inferences

- Because a list read is all-or-nothing, a feed of "items I may see" cannot be a query over a shared list; it is a
  per-user index (`user-feed/$uid/...`) written by fan-out. The fan-out post's per-follower timelines are this pattern.
- Private fields of an otherwise public record are split to a sibling top-level path with a stricter rule
  (e.g. `users-public/$uid`, `users-private/$uid`); this follows from cascading and the docs' flatten advice, but no
  fetched source states it in those names.

### Gaps

- Frank van Puffelen's Stack Overflow answers on "rules are not filters" for the RTDB were not surfaced by search, so
  their wording and dates are not cited.
- Query-based rules (`query.orderByChild`, `query.limitToFirst` checks in RTDB rules, which let a rule accept a
  specific query) were not covered by the results; their introduction date is unknown here.

## The limits that pushed people to adapt, and what they did

### Takeaway

Five limits shaped RTDB data: a listener downloads its whole subtree; no joins; one ordered property per query; per
database caps on connections and writes; and rules that cannot filter. Developers answered with flat, screen-shaped
and audience-shaped trees, client-side joins over index nodes, composite keys, fan-out (client multi-path, then Cloud
Functions), sharding across instances, and, from 2017, moving the bulk of data to Firestore while keeping the RTDB for
presence.

### Cited Findings

- Whole subtree: fetching a location returns all its children — [Structure Your Database](https://firebase.google.com/docs/database/web/structure-data) (snippet)
- Single-property queries; the 2017 comparison says a multi-field query on the RTDB "took a lot of work and usually
  meant denormalizing your data" — [Firebase blog, 2017-10](https://firebase.blog/posts/2017/10/cloud-firestore-for-rtdb-developers) (snippet)
- No joins: Google's SQL-developers series gives a video to doing joins client-side and converting relational models — [video series](https://firebase.google.com/docs/database/video-series) (snippet)
- Connections: 200,000 simultaneous connections per database on Blaze, 100 on Spark (not raisable); counts connections
  not users ("10 million monthly active users usually have fewer than 200,000 simultaneous connections") — [RTDB Limits](https://firebase.google.com/docs/database/usage/limits?hl=en) (snippet)
- The 2017 comparison gave ~100,000 concurrent connections for the RTDB vs 1,000,000 for Firestore ("rough
  guidelines"); the limit has since been documented as 200,000 — [Firebase blog, 2017-10](https://firebase.blog/posts/2017/10/cloud-firestore-for-rtdb-developers); [RTDB Limits](https://firebase.google.com/docs/database/usage/limits?hl=en) (snippets; the two figures differ by date)
- Writes: about 1,000 writes/second per database, "not a hard limit", but sustained excess "may be rate-limited" — [RTDB Limits](https://firebase.google.com/docs/database/usage/limits?hl=en); [FAQ](https://firebase.google.com/docs/database/faq-and-troubleshooting.md.txt) (snippets)
- Sharding: up to 1,000 instances per project on Blaze, each with its own 200k connections; no queries across
  instances, so it suits data that splits cleanly (e.g. one database per organization) — [Scale with Multiple Databases](https://firebase.google.com/docs/database/usage/sharding) (snippet)
- SLA (2017): 99.95% for RTDB vs 99.99/99.999% for Firestore — [Firebase blog, 2017-10](https://firebase.blog/posts/2017/10/cloud-firestore-for-rtdb-developers) (snippet)
- Cloud Functions (announced Cloud Next, March 2017) first offered only `onWrite()`; `onCreate/onUpdate/onDelete` came
  in firebase-functions 0.5.9; an `onWrite` that writes its own path can loop forever — [Firebase blog, 2017-07, "Cloud Functions realtime database"](https://firebase.googleblog.com/2017/07/cloud-functions-realtime-database.html?m=1) (snippet)
- Server-side fan-out: Odiocast replaced client-side fan-out with a function that copies a post into every follower's
  feed — [Hackernoon, "Firebase server-side fan-out"](https://hackernoon.com/firebase-server-side-fan-out-722e825a05fb) (snippet); a 2017 firebase-talk thread flags the cost:
  data sent out of the database, including to a function, is billed per GB — [firebase-talk, "Fan-out costs and limitations"](https://groups.google.com/g/firebase-talk/c/AvIkqUVMmgU) (snippet)
- Data shaped per screen became the general NoSQL advice ("structure the data model in such a way that model data fits
  to the screen"; "model data based on your access patterns or how the data will be used in your view") — [Medium, firebase-developers](https://medium.com/firebase-developers/queries-i-found-useful-in-my-first-adventures-with-firestore-864ba53f7389); [Fireship](https://fireship.io/lessons/firestore-nosql-data-modeling-by-example) (snippets; these are Firestore-era community sources)

### Inferences

- The adaptations moved work from read time to write time: every view the RTDB could not compute (a join, a filtered
  list, a count, a per-user feed) was written ahead as its own subtree, by the client (2015 multi-path) or by a function
  (2017). The cost moved to keeping copies consistent and to schema knowledge living in client code, rules and
  functions at once.
- The RTDB's limits are those of a tree addressed by path; Firestore (2017) answered several (compound queries,
  shallow reads of documents without subcollections, more connections) while keeping "rules are not filters", so
  audience-shaped data carried over.

### Gaps

- No primary source found stating that the RTDB REST API's `shallow=true` or the SDKs lack a shallow read; not cited.
- No engineering post-mortem from a large RTDB app (beyond Odiocast's fan-out and the Google Doodle) was surfaced.
- Frank van Puffelen's canonical "model for the screens" wording could not be found; his authorship of the
  screen-shaped advice is common knowledge but uncited here.
