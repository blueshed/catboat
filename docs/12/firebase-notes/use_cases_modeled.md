# How realtime apps are modeled on Firebase, use case by use case

A note on method, for the report writer: in this session `firebase.google.com`, `docs.cloud.google.com` and the
GitHub API for the `firebase/*` sample repos could not be reached (DNS refused by the session's network; GitHub
returned "access not enabled"). Every claim below therefore rests on **search-result snippets and summaries** of the
pages cited, not on a full read of them. Where a snippet came from a forum, vendor blog or third-party tutorial rather
than Firebase's own docs, that is said. Things I believe from memory but could not confirm this session are under
Gaps, not Findings.

## Chat and comments (rooms, threads, paging, unread counts, typing, presence)

### Takeaway

Chat is Firebase's founding example: the Realtime Database docs teach data modeling through a flattened chat
(`chats` / `members` / `messages` keyed by chat id, with two-way membership indexes), and Firestore adds cursor
paging. Unread counts and typing indicators have no official pattern; presence needs the Realtime Database even in a
Firestore app, glued by a Cloud Function.

### Cited Findings

- The RTDB "Structure Your Database" guide warns against nesting: with messages nested under each chat, listing the
  titles of conversations requires downloading the entire chats tree, including all members and messages — [Firebase, Structure Your Database](https://firebase.google.com/docs/database/web/structure-data)
- The fix it shows is to flatten into top-level `chats` (small metadata, "a few bytes per conversation"), `members`
  and `messages`, each keyed by chat id, so "messages can be fetched separately and displayed as they arrive" — [Firebase, Structure Your Database](https://firebase.google.com/docs/database/web/structure-data)
- Many-to-many (users and groups) is stored on both sides (`/users/$uid/groups/$group_id: true` and the group's
  `members`), which the docs call a necessary redundancy; removing a user from a group must update two places. Keys
  with value `true` make membership a null check on one path — [Firebase, Structure Your Database](https://firebase.google.com/docs/database/web/structure-data)
- Paging in Firestore is by query cursors: `startAt()` (inclusive) / `startAfter()` (exclusive) with `limit()`.
  Google's own sample warns a cursor on a non-unique value (e.g. same population) "will not have the desired
  effect"; passing the last document snapshot to `startAfter` avoids ties — [Firestore, Paginate with query cursors](https://firebase.google.com/docs/firestore/query-data/query-cursors.md.txt); [Google Cloud sample](https://docs.cloud.google.com/firestore/docs/samples/firestore-query-cursor-pagination)
- Unread counts, community pattern 1: the chat document carries `lastMessageTime` and an array of each participant's
  `lastSeenTime`; a chat is unread for a user when the first is newer. The author warns this concentrates state in
  one document and Firestore documents are limited to 1 MiB — [dev.to, "You have unread messages"](https://dev.to/ninjobu/you-have-unread-messages-43p4)
- Unread counts, pattern 2: write `lastReadAt` on the conversation (or a per-user record) when the user opens it and
  compare with `conversation.lastMessageTime`; an older Stack Overflow thread counts messages newer than last-read on
  the client — [RapidDev FlutterFlow tutorial](https://rapidevelopers.com/flutterflow-tutorials/how-to-integrate-a-chat-system-with-database-driven-messages-in-flutterflow); [Stack Overflow 52126744 (mirror)](https://kaweah.freedombox.rocks/kiwix/content/stackoverflow.com_en_all_2023-11/questions/52126744/how-to-structure-nosql-messages-to-get-unreads-by-1-query); [firebase-talk, "Schema design for unread chat messages"](https://groups.google.com/g/firebase-talk/c/N4vTXsAI2s4)
- Typing indicators are usually put in the Realtime Database at `typing/{roomId}/{uid}: true | null`, cleaned up by a
  timeout and `onDisconnect`; a Firestore variant puts a `typingUserId` field on the conversation document, which has
  no disconnect cleanup and can go stale — [B4X forum](https://b4x.com/android/forum/threads/firebase-realtimedatabase-user-is-typing-feature.86023); [RapidDev tutorial](https://rapidevelopers.com/flutterflow-tutorials/how-to-integrate-a-chat-system-with-database-driven-messages-in-flutterflow) (both third-party)
- Presence: "Cloud Firestore doesn't natively support presence". The official solution writes the client's status to
  RTDB `status/{uid}`, registers `onDisconnect()` so "the server will mark us as offline once we lose connection",
  and an RTDB-triggered Cloud Function ("This is a Realtime Database trigger, _not_ Firestore") mirrors the value into
  Firestore. The client's own local "offline" write "won't be synced up when a connection is restored", and the
  solution measures connectivity to RTDB, not Firestore, so "this solution might report an incorrect presence state"
  if the two differ — [Firebase, Build presence in Cloud Firestore](https://firebase.google.com/docs/firestore/solutions/presence)
- Old messages are trimmed by Cloud Functions: `firebase/functions-samples` has "limit children" (deletes the oldest
  nodes until a max count remains, suited to chat history) and a sample removing child nodes older than 2 hours —
  [firebase/functions-samples](https://github.com/firebase/functions-samples/); [limit-children README (fork)](https://github.com/hakamata-rui/functions-samples/blob/master/limit-children/README.md)
- Moderation is a write trigger on the messages path (`functions.database().path('/messages/{messageId}').onWrite(...)`)
  that sanitizes text after it lands — [Firebase blog, Content moderation with Cloud Functions (2017)](https://firebase.googleblog.com/2017/06/content-moderation-with-cloud-functions.html)
- Fireship teaches group chat as many-to-many by "combining a subcollection with embedded data" — [Fireship, Advanced data modeling by example](https://fireship.io/lessons/advanced-firestore-nosql-data-structure-examples)

### Inferences

- Every chat feature beyond "list messages in order" (unread, typing, presence, trimming, moderation) is built by the
  app from extra documents, extra paths or a server function; none is a property of the store.
- Presence is the clearest case of Firestore not covering a realtime need: the official answer is to run a second
  database.

### Gaps

- FriendlyChat's exact model (from memory: one top-level `messages` collection, fields `name`, `text`,
  `profilePicUrl`, `timestamp`, read with `orderBy('timestamp','desc')` and `limit(12)`) could not be confirmed this
  session because the codelab and repo were unreachable.
- `limitToLast()` (loading older messages upward) was not in any snippet; check the query-cursors doc.
- No official Firebase guidance on unread counts or typing indicators was found.

## Shared lists, to-dos, kanban boards and task dependencies

### Takeaway

No Firebase sample was found for kanban or dependencies. The community answer for card order is a per-card position
(integer, or better a fractional/LexoRank key) written only for the moved card on drop.

### Cited Findings

- Integer positions force renumbering: "every reorder requires updating N rows"; a kanban design write-up recommends
  fractional indexing (LexoRank or float ranks) — [FSD: Design a Kanban board](https://sde-2-launchpad.vercel.app/lessons/frontend-system-design/design-kanban-board)
- With fractional indexing "drag an item to a new position and only one index updates" — [dev.to, Fractional indexing](https://dev.to/sonim1/fractional-indexing-implementing-drag-and-drop-ordering-and-avoiding-index-collisions-g3)
- Keys lengthen when inserting repeatedly at the same spot, so a periodic rebalance is needed; fractional values are
  harder to read when debugging — [Luxoft, Fractional indices](https://www.luxoft.com/blog/luxoft-algorithms-effective-efficient-fractional-indices); [Layers](https://www.uselayers.com/articles/how-we-made-drag-and-drop-sorting-faster-with-fractional-weights)
- A Firestore/FlutterFlow tutorial writes an integer `sortOrder` to each document and says to "only save the new
  order to Firestore when the drag ends — not during the drag" — [RapidDev, Drag-and-drop in FlutterFlow](https://rapidevelopers.com/flutterflow-tutorials/how-to-create-a-drag-and-drop-interface-in-flutterflow)
- A Firestore-specific write-up on persistent drag-and-drop ordering exists — [marcusbory, DnD Persistent Ordering in Firestore](https://marcusbory.github.io/posts/dnd-persistent-ordering)
- Figma's and Liveblocks' writing on fractional indexing for realtime ordered sequences is the reference most cited —
  [Figma, Realtime editing of ordered sequences](https://www.figma.com/blog/realtime-editing-of-ordered-sequences/); [Liveblocks](https://liveblocks.io/blog/how-crdts-and-sync-engines-keep-realtime-lists-ordered-with-fractional-indexing)

### Inferences

- A to-do list on Firestore is typically `lists/{listId}/items/{itemId}` or a top-level `items` with `listId`; the
  two-way membership pattern above applies to who shares a list. (Pattern inferred from the chat/groups guidance;
  no to-do-specific source found.)

### Gaps

- No Firebase sample, codelab or case study for kanban or task dependencies was found. Dependencies (a task blocked
  by another) have no documented Firestore pattern; Firestore has no server-side joins (see calendars) so a "blocked
  by" check would be a client read or a Cloud Function.

## Calendars and schedules

### Takeaway

There is no authoritative Firestore calendar schema. The recurring problems are range-overlap queries (historically
Firestore allowed range filters on only one field) and recurrence; the community fixes are a `days` array with
`array-contains`, and expanding recurrences into stored occurrences over a window.

### Cited Findings

- A Stack Overflow asker found "Firestore not supporting to make a query on two different fields" with ranges, so
  `start <= endOfDay && end >= startOfDay` fails; the workaround stores each event's covered days as an array and
  queries `.where('days', 'array-contains', '2022-3-2')` — [Stack Overflow 71193312 (mirror)](https://kaweah.freedombox.rocks/kiwix/stackoverflow.com_en_all_2023-11/questions/71193312/combine-two-datasets-in-nosql-firestore-where-one-is-date-range-and-one-is-dat)
- Overlap queries were already a problem on the Realtime Database — [Stack Overflow 38644037, "firebase query of overlapping data" (mirror)](https://kaweah.freedombox.rocks/kiwix/content/stackoverflow.com_en_all_2023-11/questions/38644037/firebase-query-of-overlapping-data)
- Storing only the parent event with its RRULE string means instances are not stored, so a plain Firestore query
  cannot find an instance on a given date — [Syncfusion forum, querying recurring events in Firebase](https://www.syncfusion.com/forums/178844/querying-recurring-events-in-firebase-on-a-given-date)
- General calendar design separates the recurrence rule from per-occurrence overrides and cancellations keyed by
  original date — [Tomorrow app, The Complex World of Calendars](https://medium.com/tomorrowapp/the-complex-world-of-calendars-database-design-fccb3a71a74b)
- Materializing occurrences for a rolling window (6–12 months) indexed by owner and start is recommended for MongoDB
  and is the pattern usually adapted to Firestore — [OneUptime, recurring events in MongoDB](https://oneuptime.com/blog/post/2026-03-31-mongodb-handle-recurring-events/view) (not Firestore-specific)
- "On Firestore no such server-side joins are possible", so data is denormalized — [Stack Overflow 71193312 (mirror)](https://kaweah.freedombox.rocks/kiwix/stackoverflow.com_en_all_2023-11/questions/71193312/combine-two-datasets-in-nosql-firestore-where-one-is-date-range-and-one-is-dat)

### Inferences

- Time zones and wall-clock vs instant storage did not come up in any Firebase source; Firestore stores `Timestamp`
  (an instant), so a "9am wherever I am" event has to be modeled by the app.

### Gaps

- Firestore added range/inequality filters on multiple fields (2024, from memory); I could not confirm the date or
  whether it changes the advice, since the docs were unreachable.
- No Firebase sample or codelab for a calendar was found.

## Bookings and reservations

### Takeaway

Firestore has no unique constraint, so double-booking is prevented by making the slot its own document (a
deterministic id such as `resourceId_start`) and claiming it in a transaction that fails if it already exists, plus
rules so clients can't write around it. Sources are community, not official.

### Cited Findings

- Firestore does not enforce unique constraints on fields; a deterministic document id derived from the slot makes a
  second write hit the same document, but `setDoc` overwrites rather than rejects, so a create-only check or a
  transaction read is needed — [RapidDev, Prevent duplicate documents in Firestore](https://rapidevelopers.com/firebase-tutorial/how-to-prevent-duplicate-documents-in-firestore)
- A firebase-talk answer suggests a lock document written in the same transaction as the booking — [firebase-talk](https://groups.google.com/g/firebase-talk/c/NlFAheGE6iQ)
- A Stack Overflow question on concurrency in a Firestore booking app — [Stack Overflow 67177834 (mirror)](https://kiwix.lema.org/stackoverflow.com_en_all_2023-11/questions/67177834/firestore-handling-concurrency-with-booking-app)
- A Firestore parking-spot project uses a transaction that checks the spot's status and updates it together — [Sparking, reservation system](https://www.mintlify.com/JuakoTm/Sparking/features/reservation-system)
- Server (Admin SDK) writes bypass Security Rules, so a check done in a Cloud Function must live in the function's
  code; rules can read other documents with `get()`/`exists()` — [Firebase, Writing conditions for Security Rules](https://firebase.google.com/docs/firestore/security/rules-conditions.md.txt)
- RTDB transactions work on a single path only; one game developer moved multi-collection transactions to Firestore
  for that reason — [freeCodeCamp, Match-making with Firebase](https://www.freecodecamp.org/news/match-making-with-firebase-hashnode-de9161e2b6a7)

### Inferences

- Variable-length bookings (a room from 10:00–11:30) don't fit "one document per slot" unless time is cut into fixed
  slots; an overlap check otherwise needs a query inside the transaction, which is the same two-field range problem
  as calendars.

### Gaps

- No official Firebase guidance or sample for reservations was found.

## Reminders, due dates and expiry

### Takeaway

Firestore TTL deletes documents "typically within 24 hours" after a timestamp field passes, so it is for cleanup, not
for acting on time; reminders are scheduled Cloud Functions (or Cloud Tasks) that query for due items.

### Cited Findings

- TTL: data "is typically deleted within 24 hours after its expiration date"; expired documents "continue to appear in
  queries and lookup requests until the TTL process actually deletes them"; the field must be a timestamp (example
  `expireAt`), other values disable TTL for that document; a past timestamp makes it immediately eligible — [Firestore, Manage data retention with TTL policies](https://firebase.google.com/docs/firestore/ttl)
- TTL deletion "calls all active snapshot listeners and triggers Cloud Functions Cloud Firestore triggers" — [Firestore TTL](https://docs.cloud.google.com/firestore/docs/ttl)
- Best practices recommend an index exemption for TTL fields (a timestamp field rising monotonically caps writes) — [Firestore best practices](https://firebase.google.com/docs/firestore/best-practices.md.txt)
- Older apps trimmed by age with a function ("remove child nodes older than 2 hours") — [firebase/functions-samples](https://github.com/firebase/functions-samples/)

### Inferences

- Apps must filter `where expireAt > now` themselves, because TTL leaves expired documents readable for up to a day.

### Gaps

- Scheduled functions (`onSchedule`, Cloud Scheduler, minimum interval) and Cloud Tasks for per-item reminders were
  not in any snippet; from memory, a scheduled function runs on a cron and queries for due items.

## Leaderboards, rankings, polls and votes

### Takeaway

A single Firestore document takes about one sustained write per second, so counters are sharded and averages are
kept by transaction (FriendlyEats). Top-N is `orderBy(score,'desc').limit(N)`; a player's rank is either a count
aggregation or a rank field written by a scheduled function (Firebase's leaderboard codelab).

### Cited Findings

- "In Cloud Firestore, you can't update a single document at an unlimited rate"; "each shard can support being
  incremented once per second"; a counter is a document with a `shards` subcollection whose value is the sum of the
  shards; "write throughput increases linearly with the number of shards" — [Firestore, Distributed counters](https://firebase.google.com/docs/firestore/solutions/counters)
- FriendlyEats: restaurants are documents in a top-level `restaurants` collection, reviews in a `ratings`
  subcollection; the list is ordered by `.orderBy('avgRating', 'desc')`; the iOS codelab has a step "Writing data in
  a transaction" (where `avgRating`/`numRatings` are updated) — [Cloud Firestore Web Codelab](https://firebase.google.com/codelabs/firestore-web?hl=es-419); [Cloud Firestore iOS Codelab](https://firebase.google.com/codelabs/firestore-ios)
- FriendlyEats ratings rules: signed-in users read; create only if `userId` matches their uid; updates and deletes
  disallowed. The starter rules are "insecure" and replaced later in the codelab — [Cloud Firestore Web Codelab (es)](https://firebase.google.com/codelabs/firestore-web?hl=ES)
- Firebase's "Build leaderboards with Firestore" codelab: the naive version reads the whole ordered collection and
  counts players ahead; the scalable version stores `rank` in each player document, written by a function (can run on
  a schedule) — a score added before the next run has no rank yet; count aggregation queries are mentioned as a faster
  option — [Firebase codelab, Build leaderboards with Firestore](https://firebase.google.com/codelabs/build-leaderboards-with-firestore)
- Top-N is `orderBy('score','desc').limit(count)`; rank = count of higher scores + 1; approximate rank buckets for
  very large boards — [OneUptime, Real-time leaderboards in Firestore (2026)](https://oneuptime.com/blog/post/2026-02-17-how-to-build-real-time-leaderboards-in-firestore-using-distributed-counters-and-aggregation/view) (third-party); [firebase-talk, large scale ranking](https://groups.google.com/g/firebase-talk/c/T7LWxIjNzJg)
- RTDB-era likes/followers counts were kept by a Cloud Function ("child count" sample) — [firebase/functions-samples](https://github.com/firebase/functions-samples/)
- Fireship calls likes and votes "very common relational features" that "usually need to scale to millions of
  records", modeled many-to-many — [Fireship, Advanced data modeling](https://fireship.io/lessons/advanced-firestore-nosql-data-structure-examples)

### Inferences

- The aggregate (sum, average, rank) is always a second, duplicated value the app keeps in step, by transaction or
  function; reading it live from the raw rows is what Firestore makes expensive.

### Gaps

- The full FriendlyEats transaction code and final rules could not be read.
- Polls (one vote per user) were not covered by a Firebase source; by the ratings pattern it would be a vote
  document keyed by uid plus a counter.

## Inboxes, notifications and activity feeds

### Takeaway

Firebase's 2015 blog post made fan-out-on-write the house pattern: copy each post into every follower's feed with
one atomic multi-path update. Firestore keeps the same idea (per-user feed documents written by a Cloud Function),
with the known cost of many writes for big accounts and stale copies under concurrency.

### Cited Findings

- Firebase blog (Oct 2015), "Client-side fan-out for data consistency": a client sends one combined object updating
  several locations at once so copies stay in step; its example is a social network propagating post edits to every
  follower's copy — [Firebase blog, Client-side fan-out](https://firebase.googleblog.com/2015/10/client-side-fan-out-for-data-consistency_73.html)
- Atomic multi-location updates landed in all Firebase clients in January 2015 (firebase-talk announcement, per
  search summary) — [firebase-talk](https://groups.google.com/g/firebase-talk/c/x_A4JHaFNPM)
- Multi-path updates don't solve concurrency: two concurrent edits can leave a duplicated copy stale; the asker fell
  back to a single source of truth plus cleanup — [Stack Overflow 42228099 (mirror)](https://kaweah.freedombox.rocks/kiwix/stackoverflow.com_en_all_2023-11/questions/42228099/having-consistency-during-multi-path-updates-when-the-paths-are-not-determinis)
- A firebase-talk thread advises "make the read operation simple and deal with the pain of the occasional fan-out
  write", denormalizing names and avatars into each feed entry, and doing the fan-out in a Function — [firebase-talk, social networking app for scale](https://groups.google.com/g/firebase-talk/c/Tk21juGxTEI)
- Fireship's feed copies recent posts from followed users into a per-user document so the feed is one read — [Fireship lessons](https://fireship.io/lessons/advanced-firestore-nosql-data-structure-examples)
- Fan-out on write costs a write per follower (1,000 followers, 1,000 writes); the usual compromise is hybrid: push
  for ordinary accounts, pull for very large ones — [Stream, Fan-out activities to followers](https://getstream.io/blog/fan-out-activities-followers/) (vendor)
- Push notifications are sent from a Cloud Function on a write ("Send FCM notifications" sample; codelab "Send
  notifications for a web app using Cloud Messaging and Cloud Functions") — [firebase/functions-samples](https://github.com/firebase/functions-samples/); [Codelab](https://codelabs.developers.google.com/codelabs/firebase-cloud-functions/)

### Inferences

- An inbox is the same shape as a feed: `users/{uid}/inbox/{itemId}`, one per recipient, which also makes "who may
  read" a path rule (`request.auth.uid == uid`).

### Gaps

- No official Firestore reference architecture for follower feeds was found.

## Orders, workflows and marketplaces

### Takeaway

Nothing official was found for order status workflows. What exists is the general machinery: Security Rules
comparing the stored and incoming document, `get()`/`exists()` on related documents, and Cloud Functions (which
bypass rules) for transitions a client must not make.

### Cited Findings

- Security Rules can evaluate other documents with `get()` and `exists()`; each counts as a document access (e.g. a
  batch of 3 writes with 2 lookups each) — [Firebase, Writing conditions for Security Rules](https://firebase.google.com/docs/firestore/security/rules-conditions.md.txt)
- Server client libraries "bypass all Cloud Firestore Security Rules", so transition checks in a function are the
  function's own code — [Firebase, rules conditions](https://firebase.google.com/docs/firestore/security/rules-conditions.md.txt)
- FriendlyEats (restaurants and reviews) is Firebase's own restaurant sample, but it models discovery and ratings,
  not orders — [Cloud Firestore Web Codelab](https://firebase.google.com/codelabs/firestore-web?hl=es-419)

### Inferences

- The usual community model is `orders/{id}` with `status`, `customerId`, `shopId`, and duplicated line items and
  prices (prices copied at order time), with rules allowing each party only its own transitions.

### Gaps

- No snippet showed a rule comparing `resource.data.status` to `request.resource.data.status`; the pattern is
  well known but unverified here.
- Marketplaces: no Firebase sample or case study found in this session.

## Search over app data

### Takeaway

Firestore has no full-text search; the accepted fix is to mirror documents to Algolia, Typesense, Elastic or
Meilisearch with a Firebase Extension or Cloud Function, and to re-impose who-may-read with a secured search key,
because Security Rules don't apply to the search index.

### Cited Findings

- Algolia's Firebase extension syncs selected fields to an index with a restricted indexing key; per-user access is
  a trusted backend verifying the Firebase ID token and issuing a short-lived secured key with enforced filters;
  Firestore Security Rules do not apply to records queried from Algolia — [Algolia, Firebase search extension](https://www.algolia.com/developers/firebase-search-extension/); [Algolia blog, announcing the extension](https://www.algolia.com/blog/product/announcing-the-firebase-algolia-search-extension/)
- Typesense's extension needs an admin key server-side; clients use a search-only key — [typesense/firestore-typesense-search](https://www.github.com/typesense/firestore-typesense-search); [Typesense, Full-text search for Firebase](https://typesense.org/docs/guide/firebase-full-text-search.html)
- A functions sample ("fulltext-search-firestore") uses secured keys to limit which notes each user can search — [functions-samples fork](https://github.com/Souravdey777/functions-samples/blob/master/fulltext-search-firestore)
- Firebase's own solution page for search exists (Firestore "Full-text search") — [Firestore, Full-text search](https://cloud.google.com/firestore/native/docs/solutions/search?hl=ko)

### Inferences

- Search is one more duplicated copy of the data, with its own access control kept by hand.

### Gaps

- Whether the current Firebase search page now points to vector search or Data Connect could not be read.

## Collaborative documents, whiteboards, multiplayer games, dashboards and IoT

### Takeaway

Collaborative text on Firebase is an operation log plus checkpoints (Firepad, 2013; the New York Times' Oak CMS on
Firestore). Games use RTDB for lobbies, queues and `onDisconnect` cleanup. IoT and dashboards meet Firestore's
write-rate limits on hot documents and timestamp-indexed collections.

### Cited Findings

- Firepad (announced April 2013): "true collaborative editing, complete with intelligent OT-based merging and conflict
  resolution", no server code; `history/` holds each revision as a TextOperation with a server timestamp;
  `checkpoint/` stores a snapshot every 100 revisions so clients load without replaying all history — [Firebase blog, Announcing Firepad](https://firebase.blog/posts/2013/04/announcing-firepad-our-open-source/); [FirebaseExtended/firepad](https://github.com/FirebaseExtended/firepad)
- The New York Times "chose the Firestore database service as they built a real-time collaboration tool for writers
  and editors"; its Oak CMS stores ProseMirror editing steps in Firestore and screens incoming steps; before that,
  only one person could edit an article body at a time — [Google Cloud blog, Firestore for web or mobile apps](https://cloud.google.com/blog/products/databases/use-firestore-database-for-web-or-mobile-apps/); [NYT Open, collaborative editing for our newsroom CMS (mirror)](https://timesnews.netlify.app/host-https-open.nytimes.com/we-built-collaborative-editing-for-our-newsrooms-cms-here-s-how-415618a3ec49); [ProseMirror forum](https://discuss.prosemirror.net/t/how-we-went-about-prosemirror-collab-at-the-new-york-times/2119)
- Google I/O Crossword: Firestore stores live updates as users worldwide complete the puzzle — [Google Developers blog, How we built the I/O Crossword](https://developers.googleblog.com/pt-br/how-we-built-the-io-crossword)
- Google Doodle Lotería (2020): "Random Match" writes the player id to `/queue/` in RTDB; a Cloud Function creates as
  many games as possible in one transaction so matching is not a bottleneck — [Firebase blog, Lotería on the Realtime Database](https://firebase.blog/posts/2020/01/google-loteria-realtime-database)
- Firebase Quickdraw multiplayer (2022): a lobby where everyone is ready before the game starts — [Firebase blog, Building Firebase Quickdraw Multiplayer](https://firebase.blog/posts/2022/06/firebase-quickdraw)
- Abandoned lobbies are removed with `onDisconnect().remove()` — [dev.to, 7xgames](https://dev.to/7xgames/building-a-frictionless-real-time-multiplayer-game-with-nextjs-firebase-4bnk); Fireship builds a Firestore lobby with ready/not-ready — [Fireship, Game lobby with ReactFire](https://fireship.io/lessons/game-lobby-with-firebase-reactfire)
- Write limits for dashboards/IoT: an indexed monotonically increasing field (a timestamp) caps a collection at 500
  writes per second, with an IoT example; fix is an index exemption if the field isn't queried. Sequential document
  ids cause hotspots; new collections should ramp by the "500/50/5" rule; "index fanout" is the main contributor to
  write latency — [Firestore best practices](https://firebase.google.com/docs/firestore/best-practices.md.txt); [Google Cloud, best practices](https://docs.cloud.google.com/firestore/docs/best-practices)
- Real-time queries fan changes out to subscribers through a changelog; Google's "Understand real-time queries at
  scale" covers scaling listeners — [Firestore, Real-time queries at scale](https://firebase.google.com/docs/firestore/real-time_queries_at_scale)
- Hawkin Dynamics (force-plate sports data) is a Firebase case study — [Firebase case study, Hawkin Dynamics](https://firebase.google.com/case-studies/hawkin-dynamics.md.txt)

### Inferences

- Whiteboards follow the Firepad/Oak shape (an append-only op log plus snapshots) or one document per shape; I found
  no Firebase whiteboard source.

### Gaps

- No Firebase IoT dashboard sample was read; Hawkin Dynamics' data model was not visible in the snippet.

## Which kinds of app appear most in Firebase's own samples, codelabs, case studies and tutorials

### Takeaway

Chat dominates (FriendlyChat, Firechat, the RTDB structure guide, presence, moderation and FCM samples), then
restaurant ratings (FriendlyEats), then social feeds and counters (fan-out post, likes/followers samples), then
games and leaderboards. Calendars, bookings, kanban, orders and marketplaces are nearly absent from Firebase's own
material and are found only in forums and third-party tutorials.

### Cited Findings

- Chat is the worked example of the RTDB data-structure guide — [Firebase, Structure Your Database](https://firebase.google.com/docs/database/web/structure-data)
- Firestore codelabs on web, iOS and Android all build FriendlyEats (restaurants and ratings) — [Web](https://firebase.google.com/codelabs/firestore-web?hl=es-419); [iOS](https://firebase.google.com/codelabs/firestore-ios); [Android](https://firebase.google.cn/codelabs/firestore-android?hl=en)
- Firebase has a dedicated leaderboards codelab — [Build leaderboards with Firestore](https://firebase.google.com/codelabs/build-leaderboards-with-firestore)
- `firebase/functions-samples` RTDB samples centre on chat and social: child count (likes/followers), limit children
  (chat history), delete old nodes, text moderation, FCM notifications — [firebase/functions-samples](https://github.com/firebase/functions-samples/)
- Firebase "solutions" pages cover exactly: aggregation, distributed counters, presence, full-text search — [counters](https://firebase.google.com/docs/firestore/solutions/counters); [presence](https://firebase.google.com/docs/firestore/solutions/presence); [search](https://cloud.google.com/firestore/native/docs/solutions/search?hl=ko)
- Firebase blog showcases are games and collaboration: Firepad (2013), Lotería (2020), Quickdraw (2022), I/O
  Crossword — [Firepad](https://firebase.blog/posts/2013/04/announcing-firepad-our-open-source/); [Lotería](https://firebase.blog/posts/2020/01/google-loteria-realtime-database); [Quickdraw](https://firebase.blog/posts/2022/06/firebase-quickdraw); [I/O Crossword](https://developers.googleblog.com/pt-br/how-we-built-the-io-crossword)
- Fireship's Firestore data-modeling course and lessons use group chat, follower feeds, likes/hearts and reviews as
  examples — [Fireship, Firestore Data Modeling course](https://fireship.io/courses/firestore-data-modeling); [Fireship, Relational data modeling by example](https://fireship.io/lessons/firestore-nosql-data-modeling-by-example)
- Case studies named in results: New York Times (collaborative editing), Forbes (content publishing on Firestore),
  FlutterFlow, Hawkin Dynamics — [Google Cloud blog, Forbes](https://cloud.google.com/blog/products/databases/forbes-uses-firestore-to-publish-high-performing-content); [Google Cloud customers, FlutterFlow](https://cloud.google.com/customers/flutterflow?hl=fr); [Hawkin Dynamics](https://firebase.google.com/case-studies/hawkin-dynamics.md.txt)

### Inferences

- Across every use case the accepted fixes are the same few moves: flatten, duplicate (fan out) and keep copies in
  step by multi-path update, transaction or Cloud Function; shard hot documents; move what the store can't do
  (presence, search, scheduling) to another service. The app, not the store, owns every derived value: counts,
  ranks, unread marks, feeds, search indexes, occurrences of a recurring event.
- The kinds of app catboat's examples hold (lists, a café's orders, a calendar/trip) are the ones Firebase's own
  material covers least, so the evidence for them is forum questions about what went wrong.

### Gaps

- No count or survey of what Firebase customers actually build was found; "most often" above is from which use cases
  Firebase chose for its own samples and posts, not from usage data.
- Firechat (the archived Firebase chat library) and the Firebase customer-stories index could not be read.
