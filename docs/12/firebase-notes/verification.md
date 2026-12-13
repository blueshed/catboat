# Verification of the Firebase notes against Firebase's own pages

Method: the four notes beside this file (`realtime_database_patterns.md`, `firestore_patterns_and_limits.md`,
`use_cases_modeled.md`, `adaptation_and_migration.md`) were written from search snippets. On 13 Dec 2026 each
official page below was fetched whole with curl through the session's proxy: the docs as their Markdown form
(`<page>.md.txt`) and as HTML for the date; firebase.blog posts as HTML, tags stripped. Every quote is copied from
the fetched text. Every firebase.google.com docs page fetched shows "Last updated 2026-12-09 UTC" (the Firestore
"Full-text search" solution page shows no date). Blog posts are dated by their byline. `docs.cloud.google.com`,
`cloud.google.com/firestore/...`, `www.vldb.org` and `web.archive.org` were not fetched (not reachable; web.archive.org
was refused by the proxy), so claims resting only on them are marked so.

Verdicts: **confirmed** (the page says it), **corrected** (the page says something different; the right words are
given), **not found** (not on the official page fetched).

## Realtime Database: structure, queries, presence, rules, limits

### Takeaway

The notes' Realtime Database claims hold, with two wording corrections: the docs call two-way index nodes "a
necessary redundancy", not "a necessary cost", and "Rules Are Not Filters" is a heading of the RTDB rules page itself,
not only a Firestore phrase. The limits are 200,000 simultaneous connections (Spark: 100) and 1,000 writes/second
(soft), with ~100,000 responses/second also listed.

### Cited Findings

Structure your database (all from [Structure Your Database](https://firebase.google.com/docs/database/web/structure-data), last updated 2026-12-09)

- **Confirmed** (flatten, avoid nesting, 32 levels): "Because the Firebase Realtime Database allows nesting data up to
  32 levels deep, you might be tempted to think that this should be the default structure. However, when you fetch
  data at a location in your database, you also retrieve all of its child nodes. In addition, when you grant someone
  read or write access at a node in your database, you also grant them access to all data under that node.
  Therefore, in practice, it's best to keep your data structure as flat as possible."
- **Confirmed** (chat example): "listing the titles of chat conversations requires the entire `chats` tree, including
  all members and messages, to be downloaded to the client." The nested example's comment says iterating `chats`
  "requires potentially downloading hundreds of megabytes of messages".
- **Confirmed** (denormalization as splitting): "If the data is instead split into separate paths, also called
  denormalization, it can be efficiently downloaded in separate calls, as it is needed."; "It's now possible to
  iterate through the list of rooms by downloading only a few bytes per conversation ... Messages can be fetched
  separately and displayed as they arrive, allowing the UI to stay responsive and fast."
- **Confirmed**: "Many times you can denormalize the data by using a query to retrieve a subset of the data".
- **Corrected** (the "necessary cost" wording in `realtime_database_patterns.md`): the page says "This is a necessary
  redundancy for two-way relationships. It allows you to quickly and efficiently fetch Ada's memberships, even when
  the list of users or groups scales into the millions or when Realtime Database security rules prevent access to
  some of the records." The word "cost" does not appear there. (`use_cases_modeled.md`'s "necessary redundancy" is
  right.)
- **Confirmed** (two places, null check, efficiency): "So to delete Ada from the group, it has to be updated in two
  places."; "This approach, inverting the data by listing the IDs as keys and setting the value to true, makes
  checking for a key as simple as reading `/users/$uid/groups/$group_id` and checking if it is `null`. The index is
  faster and a good deal more efficient than querying or scanning the data."
- Also on the page: keys "can be a maximum of 768 bytes".

Queries and pagination ([Work with Lists of Data, Web](https://firebase.google.com/docs/database/web/lists-of-data), last updated 2026-12-09)

- **Confirmed** (one orderBy per query): "You can only use **one** order-by method at a time. Calling an order-by
  method multiple times in the same query throws an error."
- **Confirmed** (range methods for paging): "You can use `startAt()`, `startAfter()`,`endAt()`, `endBefore()`, and
  `equalTo()` to choose arbitrary starting, ending, and equivalence points for queries. This can be useful for
  paginating data or finding items with children that have a specific value."
- New and useful (a limited query is live): "As items change, you receive `child_added` events for items that enter
  the query and `child_removed` events for items that drop out of it so that the total number stays at 100."
- **Not found on official pages**: the n+1 `endAt` key-cursor recipe and the warning about mixing `startAt` with
  `limitToLast`; they remain Hackernoon/Medium claims.

Presence ([Enabling Offline Capabilities in JavaScript](https://firebase.google.com/docs/database/web/offline-capabilities), last updated 2026-12-09)

- **Confirmed** (`.info/connected` is local): "`/.info/connected` is a boolean value which is not synchronized between
  Realtime Database clients because the value is dependent on the state of the client. In other words, if one
  client reads `/.info/connected` as false, this is no guarantee that a separate client will also read false."
- **Confirmed** (onDisconnect lives on the server): "When you establish an `onDisconnect()` operation, the operation
  lives on the Firebase Realtime Database server. The server checks security to make sure the user can perform the
  write event requested, and informs your app if it is invalid. The server then monitors the connection. If at any
  point the connection times out, or is actively closed by the Realtime Database client, the server checks security
  a second time (to make sure the operation is still valid) and then invokes the event."
- **Confirmed** (lastOnline): the sample is `onDisconnect(userLastOnlineRef).set(serverTimestamp())` on
  `"users/joe/lastOnline"`.
- **Confirmed** (clock skew): "While `firebase.database.ServerValue.TIMESTAMP` is much more accurate, and preferable
  for most read/write operations," with `/.info/serverTimeOffset` giving "the value, in milliseconds, that Firebase
  Realtime Database clients add to the local reported time".
- Presence recipe, with an ordering rule the notes omit: "Clients set this location to true when they come online and
  a timestamp when they disconnect."; "your app should queue the disconnect operations before a user is marked
  online, to avoid any race conditions in the event that the client's network connection is lost before both
  commands can be sent to the server."
- **Confirmed** (Firestore presence via RTDB), [Build presence in Cloud Firestore](https://firebase.google.com/docs/firestore/solutions/presence), last updated 2026-12-09:
  "Cloud Firestore doesn't natively support presence, but you can leverage other Firebase products to build a
  presence system."; the local offline write "won't be synced up when a connection is restored"; "this
  implementation measures connectivity to Realtime Database, not to Cloud Firestore. If the connection status to
  each database is not the same, this solution might report an incorrect presence state." Also: "on Android, the
  Realtime Database disconnects from the backend after 60 seconds of inactivity."

Rules ([Understand the core syntax of the Realtime Database Security Rules language](https://firebase.google.com/docs/database/security/core-syntax), last updated 2026-12-09)

- **Confirmed** (cascade): "Shallower security rules override rules at deeper paths. Child rules can only grant
  additional privileges to what parent nodes have already declared. They cannot revoke a read or write privilege."
  Also: "Note that `.validate` rules do not cascade."
- **Confirmed and corrected** (rules are not filters): the RTDB page has its own section headed "Rules Are Not
  Filters": "Rules are applied in an atomic manner. That means that a read or write operation is failed immediately
  if there isn't a rule at that location or at a parent location that grants access. Even if every affected child
  path is accessible, reading at the parent location will fail completely." The note's statement that the phrase is
  "stated in Firestore's query-security docs" with only Doug Stevenson's word for RTDB should be replaced by this.
- Query-based rules (a gap in the notes), [RTDB rules conditions](https://firebase.google.com/docs/database/security/rules-conditions), last updated 2026-12-09:
  "Although you can't use rules as filters, you can limit access to subsets of data by using query parameters in
  your rules." Example rule: `".read": "auth.uid !== null && query.orderByChild === 'owner' && query.equalTo ===
auth.uid"`; `db.ref("baskets").on("value", cb)` "Would fail with PermissionDenied". Available expressions include
  `query.orderByChild`, `query.startAt/endAt/equalTo`, `query.limitToFirst/limitToLast`.

Limits ([Realtime Database Limits](https://firebase.google.com/docs/database/usage/limits), last updated 2026-12-09)

- **Confirmed** (connections): "Simultaneous connections | 200,000\*"; "apps with 10 million monthly active users
  usually have fewer than 200,000 simultaneous connections"; "\*The Spark plan limit on simultaneous connections is
  100." **Not found**: the note's "(not raisable)" for Spark; the page says only the figure.
- **Confirmed** (writes): "Write rate | 1,000 writes/second | The limit on write operations per second on a single
  database. While not a hard limit, if you sustain more than 1,000 writes per second, your write activity may be
  rate-limited."
- Further limits the notes lack: "Simultaneous responses sent from a single database. | ~100,000/second"; "Size of a
  single response served by the database | 256 MB"; "Total nodes in a path with listeners or queries on it | 75
  million"; "Size of a single write request ... 256 MB from the REST API; 16 MB from the SDKs."; "Bytes written | 64
  MB/minute"; "Maximum depth of child nodes | 32". The reads row lists "Use shallow queries" (REST), which answers the
  notes' gap on shallow reads.
- **Confirmed** (sharding), [Scale with Multiple Databases](https://firebase.google.com/docs/database/usage/sharding), last updated 2026-12-09: "you can create up to 1,000 database instances in the same Firebase project"
  (Blaze); "Realtime Database doesn't support queries across database instances."; shard to "scale beyond the limit
  of 200,000 simultaneous connections, 1,000 write operations/second".
- **Corrected** (the "most new projects" quote): not found on the sharding page as fetched. The current
  [Choose a Database](https://firebase.google.com/docs/database/rtdb-vs-firestore) page (last updated 2026-12-09) says: "We recommend new customers start with Cloud Firestore", and compares
  RTDB "Scale to around 200,000 concurrent connections and 1,000 writes/second in a single database" with Firestore
  "No limits on concurrent connections or overall database writes/second rate. - Has limits on write rates to
  individual documents or indexes."
- **Confirmed** (2017 comparison), [Cloud Firestore for Realtime Database Developers](https://firebase.blog/posts/2017/10/cloud-firestore-for-rtdb-developers), 3 Oct 2017, "updated on January 31st 2019":
  "the Firebase Realtime Database is basically a giant JSON tree where anything goes"; "While the Realtime Database
  tops out at about 100,000 concurrent connections, for instance, Cloud Firestore will accept up to 1,000,000
  concurrent client connections per database."; SLA "99.999% uptime in multi-region instances ... 99.99% uptime in
  regional instances. The Realtime Database, by contrast, guarantees 99.95% uptime."; "we recommend that new
  applications start with Cloud Firestore, unless you think that your app has unique needs". **Corrected**: the note
  calls the connection figures "rough guidelines"; in the post "rough guidelines" refers to pricing, not
  connections. **Corrected** wording of the multi-field query quote ("took a lot of work and usually meant
  denormalizing your data" in the note): the post says "In the Realtime Database, trying to create a query across
  multiple fields was a lot of work and usually involved denormalizing your data."

### Inferences

- The RTDB's own docs give the whole visibility model in two sentences: a grant cascades down, and a read is atomic.
  With query-based rules, an RTDB list can be read by a query whose parameters the rule checks, which is the same
  shape Firestore later required ("queries must fit the rules").
- The `child_added`/`child_removed` wording for `limitToFirst` shows the RTDB already reported items entering and
  leaving a live limited query, years before Firestore's `docChanges`.

### Gaps

- `ServerValue.increment` release date, the 2013 "Denormalizing Your Data is Normal" post, and the 2015 fan-out
  posts on firebase.googleblog.com were not re-fetched here.

## Firestore: listeners, limits, counters, aggregations, rules, TTL, pagination, search, pipelines

### Takeaway

Most Firestore claims are confirmed. Three need correcting: the "1 write per second per document" figure is not in
Firestore's prose docs today (it survives only in a code comment in the counters sample; the docs say the rate
"depends highly on the workload"); the 500/50/5 ramp rule is not on Firebase's current best-practices page, which
now says throughput "can double every few minutes"; and no "100 snapshot listeners" guidance appears on any page
fetched. TTL is "typically within 24 hours" today, but the Dec 2022 launch post said 72.

### Cited Findings

Listener semantics

- **Confirmed** (added/modified/removed), [Get realtime updates](https://firebase.google.com/docs/firestore/query-data/listen), last updated 2026-12-09: "The snapshot handler will
  receive a new query snapshot every time the query results change (that is, when a document is added, removed, or
  modified)."; "The first query snapshot contains `added` events for all existing documents that match the query.
  ... This allows you, for instance, to directly populate your UI from the changes you receive in the first query
  snapshot, without needing to add special logic for handling the initial state."
- **Confirmed, but on the reference page, not the guide** (a document leaving a query is `removed`): the listen guide
  does not say it; the Android reference does: REMOVED "Indicates a document within the query was removed (either
  deleted or no longer matches the query." (sic, unclosed parenthesis); ADDED "Indicates a new document was added to
  the set of documents matching the query." — [DocumentChange.Type (Android reference)](https://firebase.google.com/docs/reference/android/com/google/firebase/firestore/DocumentChange.Type). The JS reference: "The type of change ('added', 'modified', or 'removed')"; `newIndex` "Is -1 for 'removed' events." — [DocumentChange (JS reference)](https://firebase.google.com/docs/reference/js/firestore_.documentchange)
- **Confirmed** (latency compensation): "Local writes in your app will invoke snapshot listeners immediately. This is
  because of an important feature called "latency compensation." When you perform a write, your listeners will be
  notified with the new data _before_ the data is sent to the backend." and `metadata.hasPendingWrites` "indicates
  whether the document has local changes that haven't been written to the backend yet." — [Get realtime updates](https://firebase.google.com/docs/firestore/query-data/listen)
- **Confirmed** (listener billing; was third-party only in the notes), [Firestore pricing](https://firebase.google.com/docs/firestore/pricing), last updated 2026-12-09: "When you
  listen to the results of a query, you are charged for a read each time a document in the result set is added or
  updated. You are also charged for a read when a document is removed from the result set because the document has
  changed. (In contrast, when a document is deleted, you are not charged for a read.)"
- **Confirmed** (30-minute rule; was one blog only): "If offline persistence is enabled and the listener is
  disconnected for more than 30 minutes (for example, if the user goes offline), you will be charged for documents
  and index entries read as if you had issued a brand-new query." With persistence disabled, on every disconnect and
  reconnect. Rules evaluation is also charged "Each time the query results are updated." — [Firestore pricing](https://firebase.google.com/docs/firestore/pricing)
- **Not found** (100 listeners): no "100 snapshot listeners" guidance on [Best practices](https://firebase.google.com/docs/firestore/best-practices), whose "Real-time updates" section now only points to
  [Understand real-time queries at scale](https://firebase.google.com/docs/firestore/real-time_queries_at_scale), nor on that page. That page instead advises "Favor long-lived listeners"
  and warns "Snapshot listeners that try to filter too much incoming data might be slow even if the result set is
  small." The figure may survive on docs.cloud.google.com or in an older version; neither was reachable.

How listeners are matched to writes (the "reverse query")

- **Confirmed, on an official docs page**: [Understand real-time queries at scale](https://firebase.google.com/docs/firestore/real-time_queries_at_scale), last updated 2026-12-09, gives the sequence:
  "The Cloud Firestore frontend queries the underlying storage system to bootstrap the dataset. ... We refer to this
  as a **polling query**"; "Client B's query then moves into **listen mode**. The listener registers with a
  subscription handler"; "Transactionally, the system commits the same update to an internal changelog. The
  changelog establishes a strict ordering of changes as they happen."; "The changelog in turn fans out the updated
  data to a pool of subscription handlers."; "A **reverse query matcher** executes to see if the updated document
  matches any currently registered snapshot listeners. ... Instead of searching through documents to find those that
  match a query, it efficiently searches through queries to find those that match an incoming document. Upon
  finding a match, the system forwards the document in question to the snapshot listeners. Then the system evaluates
  the database's Firebase Security Rules to ensure that only authorized users receive the data."
- Same page: "The fan-out lets a single data change to propagate efficiently to serve millions of real-time queries
  and connected users."; "As the write rate for a database increases beyond what a single server can handle, the
  changelog is split across multiple servers"; "Cloud Firestore's changelog structure guarantees strong consistency,
  which means that your app never receives notifications of updates that are out of order"; "When write operations
  fail or experience throttling, a read might stall waiting for consistent data from the changelog."; "Large batches
  might give you higher throughput from the writer's perspective but might actually increase the notification time
  for snapshot listeners."; one-shot reads and gets are "short-lived snapshot listeners". A listener "might also move
  back from a listening state to a polling state" on changelog re-balancing, hotspots or server restarts.
- **Not checked**: the Oct 2022 Google Cloud blog (Per Jacobsson) and the VLDB paper; cloud.google.com and
  www.vldb.org were not fetched. The firebase.google.com page above carries the same mechanism.

Document size and other limits ([Quotas and limits](https://firebase.google.com/docs/firestore/quotas), last updated 2026-12-09)

- **Confirmed**: "Maximum size for a document | 1 MiB (1,048,576 bytes)"; "Maximum number of index entries for each
  document | 40,000"; "Maximum sum of the sizes of a document's index entries | 8 MiB"; "Maximum number of fields in
  a composite index | 100"; composite indexes "200 when you have not enabled billing ... 1000 when you enable
  billing".
- Closes gaps in the notes: "Maximum depth of fields in a map or array | 20"; "Maximum size of a field name | 1,500
  bytes"; "Maximum API request size | 10 MiB"; "Time limit for a transaction | 270 seconds, with a 60-second idle
  expiration time"; "Maximum number of field transformations that can be performed on a single document in a
  `Commit` operation or in a transaction | 500"; rules: "Maximum number of `exists()`, `get()`, and `getAfter()`
  calls per request | 10 for single-document requests and query requests. 20 for multi-document reads,
  transactions, and batched writes." No 500-writes-per-batch limit appears on the page fetched (supports Estuary's
  "removed" over Qualdesk's 2021 "500", by absence only).

Per-document write rate and the ramp rule

- **Corrected** (one write per second): the prose says "The exact maximum rate that an app can update a single
  document depends highly on the workload. Factors include the write rate, contention among requests, and the number
  affected indexes." — [Best practices](https://firebase.google.com/docs/firestore/best-practices). The distributed-counters page says: "In Cloud Firestore, you can't update a single document
  at an unlimited rate. If you have a counter based on single document and frequent enough increments to it you will
  eventually see contention on the updates to the document." — [Distributed counters](https://firebase.google.com/docs/firestore/solutions/counters), last updated 2026-12-09.
  "Once per second" appears only in that page's Python sample docstring: "Each shard can support being incremented
  once per second." So `adaptation_and_migration.md` ("not found in current docs") is closer than
  `firestore_patterns_and_limits.md` ("Treat one per second ... as the documented figure"). The Choose a Database page
  says Firestore "Has limits on write rates to individual documents or indexes" without a number.
- **Corrected / not found** (500/50/5): the rule is not on Firebase's current best-practices page or on [Understand reads and writes at scale](https://firebase.google.com/docs/firestore/understand-reads-writes-scale) (last updated 2026-12-09). "Ramping up traffic" now reads: "After a few minutes of sustained load, Cloud
  Firestore introduces split boundaries between keys"; "If you distribute operations evenly across the key range and
  avoid hotspots, write throughput can double every few minutes and read throughput improves every few minutes.";
  "Ramp up traffic gradually to new collections or lexicographically close documents". The 500/50/5 wording may
  remain on cloud.google.com's copy (not fetched).
- **Confirmed** (sequential fields and IDs): "If you index a field that increases or decreases sequentially between
  documents in a collection, like a timestamp, then the maximum write rate to the collection is 500 writes per
  second." (IoT example on the same row); "Cloud Firestore allocates document IDs using a scatter algorithm. You
  should not encounter hotspotting on writes if you create new documents using automatic document IDs."; TTL fields:
  "As a best practice, add automatic indexing exemptions for your TTL fields." — [Best practices](https://firebase.google.com/docs/firestore/best-practices)
- **Confirmed** (database-wide limits removed): "No maximum reads per second. No maximum writes per second. No maximum
  concurrent, real-time, connections" — [Introducing COUNT, TTLs, and better scaling in Firestore](https://firebase.blog/posts/2022/12/introducing-firestore-count-ttl-scale/), 8 Dec 2022 (Rafi Khan, David East). The prior figures (10,000 writes/s, 1,000,000
  connections) are not stated in that post.

Distributed counters ([Distributed counters](https://firebase.google.com/docs/firestore/solutions/counters))

- **Confirmed**: "Each counter is a document with a subcollection of "shards," and the value of the counter is the sum
  of the value of the shards. Write throughput increases linearly with the number of shards, so a distributed counter
  with 10 shards can handle 10x as many writes as a traditional counter." Limitations: "With too many shards, reads
  become slower and more expensive"; a roll-up document "updated at a slower cadence" is suggested; "The cost of
  reading a counter value increases linearly with the number of shards".

Aggregation queries ([Summarize data with aggregation queries](https://firebase.google.com/docs/firestore/query-data/aggregation-queries), last updated 2026-12-09)

- **Confirmed** (no listeners): "You can't use aggregation queries with real-time listeners and offline queries.
  Aggregation queries are only supported through a direct server response."
- **Confirmed** (cost): "You are charged one read operation for each batch of up to 1000 index entries read." Pricing
  page: "For aggregation queries that read 0 index entries, there is a minimum charge of one document read. ... For a
  `count()` operation that reads 1500 index entries, you are billed 2 document reads." — [Firestore pricing](https://firebase.google.com/docs/firestore/pricing)
- **Confirmed** (numeric only): "`sum()` and `average()` aggregations take into account only integer values and
  floating-point number values."; also "If an aggregation can't resolve within 60 seconds, it returns a
  `DEADLINE_EXCEEDED` error"; "aggregation queries scale based on the size of the dataset and the number of index
  entries scanned"; counters are named as the workaround for large datasets.
- **Confirmed** (count launch): "Right now, the count function in the Firebase platform SDKs is a server only method.
  This means that there's no offline or realtime support. Count is still in Preview" — Dec 2022 post above.

Rules are not filters

- **Confirmed**, [Securely query data](https://firebase.google.com/docs/firestore/security/rules-query), last updated 2026-12-09: "keep in mind that security rules are not filters---queries are all or
  nothing. To save you time and resources, Rules evaluates a query against its potential result set instead of the
  actual field values for all of your documents. If a query could potentially return documents that the client does
  not have permission to read, the entire request fails."; "you must write your queries to fit the constraints of
  your security rules."; the same applies to aggregation queries: "security rules control what conditions are
  allowed, not how data is returned." A single get by ID is evaluated against "the actual document properties".
- **Confirmed**, [Writing conditions for Security Rules](https://firebase.google.com/docs/firestore/security/rules-conditions), last updated 2026-12-09: "security rules are not filters. You cannot write a query for
  all the documents in a collection and expect Rules to return only the documents that the current client has
  permission to access."; "The server client libraries bypass all Cloud Firestore Security Rules". **Not found** here:
  the exact sentence "Queries must follow the constraints set by your security rules", which the note quoted from the
  cloud.google.com copy (not fetched).

TTL ([Manage data retention with TTL policies](https://firebase.google.com/docs/firestore/ttl), last updated 2026-12-09)

- **Confirmed**: "Data is typically deleted within 24 hours after its expiration date."; "Expired documents continue to
  appear in queries and lookup requests until the TTL process actually deletes them."; "Deletion through TTL calls
  all active snapshot listeners and triggers Cloud Functions Cloud Firestore triggers."; "If the value is a time in
  the past, the document is immediately eligible for deletion."; also "TTL does not necessarily delete documents in
  the same order as their expiration timestamps." and "Deleting a document through TTL does not delete
  subcollections".
- **Changed over time**: the launch post said "Data is typically deleted within 72 hours after the specified
  expiration date." — [Dec 2022 post](https://firebase.blog/posts/2022/12/introducing-firestore-count-ttl-scale/)

Pagination and offsets

- **Confirmed**, [Paginate data with query cursors](https://firebase.google.com/docs/firestore/query-data/query-cursors), last updated 2026-12-09: "The `startAt()` method includes the start point, while
  the `startAfter()` method excludes it."; "Paginate queries by combining query cursors with the `limit()` method.";
  the Python sample comment "this will not have the desired effect if multiple cities have the exact same population
  value"; extra cursor fields resolve ties ("Springfield" example).
- **Confirmed** (offsets billed): "when you send a query that includes an offset, you are charged a read for each
  skipped document. For example, if your query uses an offset of 10, and the query returns 1 document, you are
  charged for 11 reads." — [Firestore pricing](https://firebase.google.com/docs/firestore/pricing); "Do not use offsets. Instead, use cursors." — [Best practices](https://firebase.google.com/docs/firestore/best-practices)
- **Confirmed** (30 disjunctions): "Cloud Firestore limits a query to a maximum of 30 disjunctions based on the
  query's disjunctive normal form" — [Queries](https://firebase.google.com/docs/firestore/query-data/queries)

Full-text search

- **Confirmed**, [Full-text search](https://firebase.google.com/docs/firestore/solutions/search) (no date shown): "Cloud Firestore doesn't support native indexing or search for text
  fields in documents. Additionally, downloading an entire collection to search for fields client-side isn't
  practical. To enable full text search of your Cloud Firestore data, use a dedicated third-party search service."
  Providers listed: Elastic, Algolia, Typesense.
- Enterprise text search, [Use text search](https://firebase.google.com/docs/firestore/enterprise/text-search), last updated 2026-12-09: "Text search requires a Firestore Enterprise edition database."; "you
  must first create text indexes"; "use the `documentMatches` expression within the `query` parameter of the
  `search(...)` stage." **Not found** on that page: "must be the first stage", "more than 40 languages", whole-token
  matching (third-party claims).

Enterprise pipelines and joins

- **Confirmed**, [Firestore levels up: Bringing the power of search and JOINs to NoSQL](https://firebase.blog/posts/2026/04/firestore-pipelines-ga/), 27 Apr 2026 (Morgan Chen, Minh Nguyen): "In November last year, we
  announced pipeline operations on Firestore enterprise edition in public preview."; "At Next, pipeline operations
  graduated to general availability, and with it we're adding several major heavily-requested queries: full text
  search, geospatial queries, JOIN capabilities via subqueries, and data manipulation."; "Since these are new major
  features, they're available in preview while the rest of pipelines are GA." The blog's date is 27 Apr; the 20 Apr
  GA date in the notes comes from Wikipedia only.
- **Confirmed**, [Cloud Next 2026 announcements](https://firebase.blog/posts/2026/04/cloud-next-2026-announcements), 22 Apr 2026: "Firestore full-text search and geospatial queries
  functionality is available in preview, while all Pipeline operations are now generally available."; native search
  is "eliminating the need for external search synchronization".
- **Confirmed** (no listeners/offline for pipelines), [Pipelines overview](https://firebase.google.com/docs/firestore/enterprise/pipelines-overview) (the URL in `adaptation_and_migration.md`, `/docs/firestore/pipelines/pipelines-overview`, now returns 404), last updated 2026-12-09:
  "To utilize Realtime and Offline, developers can use the Firestore Core operations in the Firestore Enterprise
  edition."; features: "Relational Joins: Perform server-side joins across collections and subcollections using
  **correlated subqueries**."; aggregations "like `sum(...)`, `min(...)`, and `count_distinct(...)` combined with
  arbitrary grouping fields". The listen guide adds: "Pipeline operations don't support realtime listeners." Enterprise
  Core operations: "unindexed queries will default to scanning the entire collection."

Query speed ([Why is my Cloud Firestore query slow?](https://firebase.blog/posts/2019/08/why-is-my-cloud-firestore-query-slow), 8 Aug 2019)

- **Confirmed**: "performance scales with the size of the result set, not the underlying data set", "it's virtually
  impossible to create a slow query."; "2000 employee documents and each document includes 75k of data, you have to
  wait for your device to download 150MB"; "queries on the backend scale with the size of your result set, but
  locally, they kinda scale with the size of the data in the collection you're querying." The "default mobile cache
  100 MB" figure was not checked.

### Inferences

- Firebase's own description of its listener engine (changelog, subscription handlers, reverse query matcher, rules
  checked per matched document) is on a firebase.google.com docs page, so a report can cite it without the VLDB
  paper.
- Firebase has moved from fixed numbers (1 write/s per document, 500/50/5, 10,000 writes/s, 1M connections) to
  "depends on the workload" and "double every few minutes" since Dec 2022. A report should give today's wording and
  date the older figures.
- Listening to a query is the only way to learn that a document left it; aggregations and pipelines cannot be
  listened to, so a live count or a live joined view still needs a stored value kept by the app.

### Gaps

- The "100 snapshot listeners per client" guidance and the 500/50/5 rule could not be found on firebase.google.com;
  cloud.google.com and web.archive.org (which might hold them, current or past) were not reachable.
- The Firestore release-notes page (docs.cloud.google.com) was not reachable, so feature launch dates in
  `firestore_patterns_and_limits.md` (array-contains, collection group, in, !=, OR, multiple inequality) remain
  snippet-based.
- The Per Jacobsson Oct 2022 Google Cloud blog and the 2026 VLDB paper were not read.
