# Cloud Firestore: data modeling patterns, query and listener semantics, and the limits that shape them (2017 to 2026)

Note on method: firebase.google.com and docs.cloud.google.com both refused to resolve in this session (they are
outside its allowed network hosts), so no official page could be fetched in full. Every finding below rests on
search-result snippets and the search tool's summaries of them, of official pages where the URL is official and of
third-party pages otherwise. Exact wording should be checked on the official pages before it is quoted in a report.

## Timeline of features and limits (dated)

### Takeaway

Firestore launched in beta in October 2017 with equality and single-field range queries only; nearly every query
capability people now take for granted (array-contains, collection group, in, !=, OR, count, sum/average, multiple
inequality fields, vector search, pipelines with joins and text search) was added later, one release at a time.

### Cited Findings

- 3 Oct 2017: Cloud Firestore enters public beta ("Cloud Firestore enters public beta starting today") — [Google Developers blog, Introducing Cloud Firestore](https://developers.googleblog.com/en/introducing-cloud-firestore-our-new-document-database-for-apps/)
- Aug 2018: beta expanded, with management tools in the Google Cloud console — [Google Cloud blog, Expanding the Cloud Firestore beta](https://cloud.google.com/blog/products/gcp/expanding-the-cloud-firestore-beta-to-more-users)
- 9 Aug 2018: `array-contains` queries, with `arrayUnion()` / `arrayRemove()` transforms — [Firestore release notes](https://docs.cloud.google.com/firestore/docs/release-notes) (via search summary)
- 31 Jan 2019: General availability, 99.999% SLA multi-region, 99.99% regional, new locations — [Firebase blog, Cloud Firestore in GA](https://firebase.googleblog.com/2019/01/cloud-firestore-in-general-availability.html); [Google Cloud blog](https://cloud.google.com/blog/products/databases/announcing-cloud-firestore-general-availability-and-updates); [TechCrunch](https://techcrunch.com/2019/01/31/googles-cloud-firestore-nosql-database-hits-general-availability/)
- 7 May 2019: collection group queries (a query over every collection sharing one ID) — [Firestore release notes](https://docs.cloud.google.com/firestore/docs/release-notes) (via search summary)
- 7 Nov 2019: `in` and `array-contains-any` (then up to 10 values) — [Firestore release notes](https://docs.cloud.google.com/firestore/docs/release-notes) (via search summary); 10-value original limit per [FlutterFire issue #11085](https://github.com/firebase/flutterfire/issues/11085)
- 30 Sep 2020: `!=` and `not-in` — [Firestore release notes](https://docs.cloud.google.com/firestore/docs/release-notes) (via search summary)
- Dec 2022: `count()` aggregation announced, together with TTL policies and "better scaling" — [Firebase blog, Introducing COUNT, TTLs, and better scaling in Firestore](https://firebase.blog/posts/2022/12/introducing-firestore-count-ttl-scale/)
- 2023: OR queries and a raised disjunction ceiling; `in` and `array-contains-any` accept 30 values; FlutterFire's change to allow 30 was merged 12 Jul 2023 — [FlutterFire issue #11085](https://github.com/firebase/flutterfire/issues/11085); [Firebase docs, queries](https://firebase.google.com/docs/firestore/query-data/queries)
- Late 2023 (Nov): `sum()` and `average()` with `getAggregateFromServer` — [Medium, N. K. Varrier, Nov 2023](https://medium.com/@nithinkvarrier/sum-and-average-in-firestore-leverage-getaggregatefromserver-in-the-latest-update-november-2023-06fd10f92347); [Google Cloud blog, Aggregate with SUM and AVG](https://cloud.google.com/blog/products/databases/aggregate-with-sum-and-avg-in-firestore)
- Apr 2024 (Cloud Next '24): vector search in preview, exact KNN, `findNearest` — [Google Cloud blog, Get started with Firestore vector similarity search](https://cloud.google.com/blog/products/databases/get-started-with-firestore-vector-similarity-search)
- Range and inequality filters on multiple fields (up to 10 such fields per query) — documented now in [Firebase docs, multiple range fields](https://firebase.google.com/docs/firestore/query-data/multiple-range-fields) and [Google Cloud docs](https://cloud.google.com/firestore/native/docs/query-data/multiple-range-fields); launch date not confirmed (see Gaps)
- Nov 2025: pipeline operations on Firestore Enterprise edition in public preview; Apr 2026 (Cloud Next '26): pipeline operations GA, with full-text search and geospatial queries in preview; the Firebase blog headline is "Bringing the power of search and JOINs to NoSQL" — [Firebase blog, Firestore pipelines GA (Apr 2026)](https://firebase.blog/posts/2026/04/firestore-pipelines-ga/); [Firebase blog, Cloud Next 2026 announcements](https://firebase.blog/posts/2026/04/cloud-next-2026-announcements); GA dated 20 Apr 2026 by [Wikipedia, Firestore](https://en.wikipedia.org/wiki/Firestore)

### Inferences

- For most of its life (2017 to 2023) Firestore could not answer OR, counts, sums, or multi-field range questions on
  the server; the modeling patterns that grew up in those years (precomputed fields, counters, duplicated summaries)
  are answers to queries the engine could not express, and many persist after the engine gained them because they
  are also cheaper to read.

### Gaps

- Exact dates for the OR-query launch post (believed early 2023) and for the multiple-inequality launch (believed
  2024 preview, then GA) were not found in snippets; the release notes page could not be fetched.
- Vector search GA date not found.
- Firestore Enterprise edition / MongoDB compatibility launch dates (believed preview Apr 2025, GA later in 2025) are
  not confirmed by any source found here.

## Documents, collections, subcollections, collection group queries; maps and arrays

### Takeaway

A document is a map of fields (up to 1 MiB) in a collection; subcollections hang off documents but are independent of
them. Developers nest when the child is always read under its parent and keep root collections (with a parent-id
field) when they need to query across parents; collection group queries (May 2019) made nesting cheaper to choose.

### Cited Findings

- Maximum document size is 1 MiB (1,048,576 bytes); max 40,000 index entries per document and 8 MiB sum of a
  document's index-entry sizes; up to 100 fields in a composite index; 200 composite indexes per database without
  billing enabled — [Google Cloud docs, Quotas and limits](https://docs.cloud.google.com/firestore/quotas) (search snippet)
- A collection group covers all collections with the same ID, so one query can span every `comments` subcollection
  under every post — [Firestore release notes](https://docs.cloud.google.com/firestore/docs/release-notes) (via search summary)
- A subcollection is scoped to its parent, so a per-user address subcollection cannot answer "all users in Ontario";
  the suggested fix is a root collection carrying the user id — [cloudwebschool, Firestore data model](https://cloudwebschool.com/docs/gcp/storage-services/firestore-data-model/) (third-party)
- Subcollection data always needs a separate query, so if data is nearly always read together, embedding performs
  better — [freeCodeCamp, Firestore data modeling guide](https://www.freecodecamp.org/news/firestore-data-modeling-guide-embedded-documents-vs-referencing-with-a-blog-case-study/) (third-party)
- Unbounded lists (comments, messages) go to subcollections because an array is rewritten whole on update and counts
  against the 1 MiB document limit — [akiatech, data modeling anti-patterns](https://akiatech.com/blog/firebase-firestore-data-modeling-best-practices-and-anti-patterns/); [freeCodeCamp](https://www.freecodecamp.org/news/firestore-data-modeling-guide-embedded-documents-vs-referencing-with-a-blog-case-study/) (third-party)
- Many-to-many: membership nested as a subcollection on one side with denormalized copies on the other, at the cost
  of keeping copies in sync — [oneuptime, many-to-many in Firestore](https://oneuptime.com/blog/post/2026-02-17-how-to-design-firestore-data-models-for-complex-many-to-many-relationships/view) (third-party)
- Denormalization is taught as standard practice: the same data in more than one place to avoid extra reads, at the
  price of heavier writes — [Frontend Masters, Firebase Fundamentals: Denormalization & Document Structure](https://frontendmasters.com/courses/firebase/denormalization-document-structure/); [Fireship notes, relational data in Firestore](https://notes.danfitz.com/javascript/fireshipfirestore/relational-data-in-firestore)
- Security rules do not flow into subcollections; each needs its own `match` block — search summary of [Google Cloud docs, rules conditions](https://cloud.google.com/firestore/native/docs/security/rules-conditions) and third-party guides

### Inferences

- Arrays inside documents became queryable as sets with `array-contains` (2018) and `array-contains-any` (2019), which
  made small tag/member-id arrays a common modeling choice (e.g. `members: [uid…]` on a room) where order and
  duplicates do not matter; growth beyond a few hundred entries pushes back to subcollections because of the
  1 MiB and index-entry limits.
- Before May 2019 deep nesting was a trap (no cross-parent query); after, the choice turned on rules and access paths.

### Gaps

- Todd Kerpelman's "Get to Know Cloud Firestore" video series and Doug Stevenson's posts on modeling were not found
  by search; their specific recommendations are not recorded here.
- Map field depth limit (believed 20) and field-name limits were not confirmed by snippets.

## Query semantics and limits over time

### Takeaway

Every Firestore query is served from an index, so its cost scales with results, not collection size; the price is
that a query can only ask what an index can answer. Limits loosened in steps: single inequality field (2017 to 2024),
then up to 10; `in` 10 values (2019), then 30 disjunctions (2023); offsets remain billed per skipped document, so
cursors are the norm.

### Cited Findings

- OR-style operators (`or`, `in`, `array-contains-any`) are capped at 30 disjunctions in disjunctive normal form;
  `array-contains-any` combines up to 30 `array-contains` clauses on one field — [Firebase docs, queries](https://firebase.google.com/docs/firestore/query-data/queries) (search summary)
- `not-in` is limited to 10 values; React Native Firebase's modular `in` and `or()/and()` paths had still been capped
  at 10 until a later fix — [react-native-firebase PR #9384](https://github.com/invertase/react-native-firebase/pull/9384)
- Multiple range/inequality fields: Firestore limits range or inequality fields to 10 per query; equality fields go
  first in the composite index, then the most selective range field; such queries are billed by documents read and
  index entries read; a range on fields with only equality on the document key is not supported — [Firebase docs, multiple range fields](https://firebase.google.com/docs/firestore/query-data/multiple-range-fields) (search summary)
- Older material (e.g. Medium) still states the pre-2024 rule that inequality filters must be on one field —
  [Medium, Antigua Mobile](https://medium.com/antigua-mobile/querying-a-firestore-collection-with-multiple-inequality-filters-on-different-fields-85e4bb342ec7)
- Offsets: "you are charged a read for each skipped document"; skipped documents also add latency; the best-practices
  page advises against offsets — [Firebase docs, pricing](https://firebase.google.com/docs/firestore/pricing); [Firebase best practices](https://firebase.google.com/docs/firestore/best-practices) (search summary)
- Cursor pagination: `startAfter(lastDoc)` with `limit` to go forward, `endBefore` with `limitToLast` to go back;
  arbitrary page jumps still need an offset, e.g. page 26 of 20-per-page bills 520 reads for 20 documents —
  [DEV, Offset vs Cursor pagination](https://dev.to/doogal/firestore-offset-vs-cursor-pagination-cut-read-costs-55hh); [Medium, Firestore pagination and cost](https://medium.com/@vharigandhi/firestore-pagination-and-cost-a2cb4ce36353) (third-party)
- Aggregations: `count()` (Dec 2022) returns the number of matching documents for any query, including collection
  group queries — [Firebase blog, Dec 2022](https://firebase.blog/posts/2022/12/introducing-firestore-count-ttl-scale/)
- `SUM()`/`AVG()` are computed by index scans (the field must be indexed) and billed as aggregation queries: one
  document read per batch of up to 1,000 index entries matched — [Google Cloud blog, SUM and AVG](https://cloud.google.com/blog/products/databases/aggregate-with-sum-and-avg-in-firestore)
- `sum()`/`average()` consider only numeric values and cannot be used with realtime listeners or offline queries —
  [N. K. Varrier](https://nithinkvarrier.in/firestore-sum-average-getaggregateserver-update/) (third-party)
- Vector search: exact KNN at preview (Next '24); `find_nearest`/`findNearest` takes a query embedding and a distance
  measure; preview required creating the vector index via gcloud — [Google Cloud blog](https://cloud.google.com/blog/products/databases/get-started-with-firestore-vector-similarity-search); FindNearest ordering supersedes orderBy — [REST StructuredQuery reference](https://docs.cloud.google.com/firestore/docs/reference/rest/v1/StructuredQuery)
- Pipelines (Enterprise edition, preview Nov 2025, GA Apr 2026) compute arbitrary aggregations (sums, averages,
  min/max) across a collection or within groups, and add joins and a `find_nearest` stage — [Firebase blog, pipelines GA](https://firebase.blog/posts/2026/04/firestore-pipelines-ga/); [Firebase docs, find nearest stage](https://firebase.google.com/docs/firestore/pipelines/stages/transformation/find-nearest); [DEV, Firestore's new query engine](https://dev.to/shieldstring/firestores-new-query-engine-2di) (third-party)

### Inferences

- Because composite indexes must exist before a query runs (an error carries a link to create one), each new screen
  in an app often means a new index; the 200-index ceiling without billing pushes apps toward fewer, more general
  queries plus client-side filtering.
- The "count" problem (no server count until Dec 2022) is the origin of the stored-counter pattern; after `count()`
  arrived, stored counters remain where a count is shown live (aggregations do not stream to listeners).

### Gaps

- The exact 2023 OR-query release date and post were not found.
- The original 2017 rules (orderBy must start with the inequality field; inequality on one field only) are known
  from training memory but were not confirmed by a fetched source in this session.
- Composite index limit for billed projects not visible in snippets (truncated).

## Realtime listeners

### Takeaway

A snapshot listener on a query receives the full result first and then, per change, a snapshot whose `docChanges()`
lists `added`, `modified` and `removed`; a document that stops matching arrives as `removed` and one that starts
matching as `added`, so the client never has to re-run the query. Billing is per document read: the initial set, then
each changed matching document.

### Cited Findings

- The official listener guide shows looping over `docChanges()` and checking change types `added`, `modified`,
  `removed`; `removed` covers both deletions and documents that stop matching the query — [Firebase docs, Get realtime updates](https://firebase.google.com/docs/firestore/query-data/listen); [Google Cloud sample, observe change types](https://docs.cloud.google.com/firestore/docs/samples/firestore-listen-query-changes) (search summary)
- Listeners are billed as reads: the initial result set, then every matching document that changes; a document that
  leaves the query because it was edited is billed as a read, one removed because it was deleted is not —
  [learncodecamp, onSnapshot explained](https://learncodecamp.net/firestore-listeners-vs-websockets/); [oneuptime, realtime listeners](https://oneuptime.com/blog/post/2026-02-17-real-time-listeners-firestore-collections-node-js/view) (third-party; not confirmed on the official pricing page in this session)
- If a listener is disconnected for more than 30 minutes, the reconnect is billed as a new query — one third-party
  blog only (search summary); the official pricing page could not be read to confirm
- Best practice: a client should not use more than 100 snapshot listeners, a performance guideline rather than a
  quota — [ErrorsFixing, quoting Firebase best practices](https://errorsfixing.com/firestore-snapshot-listener-limit-per-client-does-a-single-client-encompass-all-instances-of-the-app-running-on-the-browser/) (secondary)
- Aggregation results (`sum`/`average`) cannot be listened to in realtime — [N. K. Varrier](https://nithinkvarrier.in/firestore-sum-average-getaggregateserver-update/) (third-party)
- People who want to learn of removals without downloading a collection ask how on the firebase-talk list —
  [Google Groups, firebase-talk](https://groups.google.com/g/firebase-talk/c/dIGg25og4pM)

### Inferences

- The listener model is "a live query": the server keeps a query's result set and sends deltas for documents entering,
  changing and leaving. This is what an app gets for free and what makes per-user filtered views live without app
  code; the price is that every change to a watched document is a billed read for every listening client.
- Latency compensation (local writes appear in the snapshot at once, flagged `hasPendingWrites`) is documented on the
  listener page, but its wording could not be fetched here.

### Gaps

- Any hard limit on concurrent connections/listeners per database (formerly 1,000,000 concurrent connections) was not
  confirmed; the Dec 2022 "better scaling" post is believed to have removed some such limits, but its text was not read.
- How a listener on a `limit(n)` query reports a document pushed out of the top n (believed `removed`) not confirmed.

## Limits that forced adaptation, and how developers adapted

### Takeaway

Four limits shaped Firestore apps: 1 MiB per document, roughly one sustained write per second per document, write
hotspots on sequential keys, and per-document read billing with no joins. The adaptations are denormalization,
duplicated summaries maintained by Cloud Functions triggers, sharded (distributed) counters, random document IDs, and
bundles served from a CDN.

### Cited Findings

- "Cloud Firestore has a limit of one sustained write per second, per document" — [firebase/extensions, firestore-counter README](https://github.com/firebase/extensions/tree/master/firestore-counter); official Python sample: "each shard can support being incremented once per second" — [GoogleCloudPlatform python-docs-samples, distributed_counters.py](https://github.com/GoogleCloudPlatform/python-docs-samples/blob/867a6fd1fb7ce1c345197da6557af5db13224ea0/firestore/cloud-client/distributed_counters.py)
- Distributed counters: "you can't update a single document at an unlimited rate"; the counter is split into shard
  documents in a subcollection and the total is the sum of shards — [Firebase docs, Distributed counters](https://firebase.google.com/docs/firestore/solutions/counters) (search summary)
- Conflict: one 2026 third-party post is titled "How to Handle Firestore 10-Write-Per-Second Document Limit" —
  [oneuptime](https://oneuptime.com/blog/post/2026-02-17-how-to-handle-firestore-10-write-per-second-document-limit/view); the official extension and sample say one per second. Treat one per second (sustained, soft) as the documented figure.
- Sharding is described as reducing the probability of collisions on a document write — [Medium, On collision course with Cloud Firestore](https://medium.com/evenbit/on-collision-course-with-cloud-firestore-7af26242bc2d)
- 500/50/5 rule: start a new collection at no more than 500 operations per second, then increase traffic by 50% every
  5 minutes — [Google Cloud docs, Best practices](https://cloud.google.com/firestore/docs/best-practices) (search summary)
- Avoid monotonically increasing document IDs (hotspots); automatic IDs use a scatter algorithm, so "you should not
  encounter hotspotting on writes if you create new documents using automatic document IDs" — [Google Cloud docs, Best practices](https://cloud.google.com/firestore/docs/best-practices) (search summary)
- Sequential keys show as a single bright diagonal line in Key Visualizer — [Google Cloud blog, Key Visualizer](https://cloud.google.com/blog/products/databases/understanding-firestore-performance-with-key-visualizer)
- Write-time aggregations: the official solution page for keeping aggregate values (e.g. a rating average) in a
  document updated on write, by transaction or Cloud Function — [Firebase docs, Write-time aggregations](https://firebase.google.com/docs/firestore/solutions/aggregation)
- Batched writes: sources conflict on whether the 500-operations-per-batch limit still applies; Estuary says it was
  removed (request size and time limits remain), Qualdesk (2021) and others say 500; the official quotas page in the
  snippets lists a 500 limit on field transforms per document per commit — [Estuary](https://estuary.dev/blog/firestore-limitations/); [Qualdesk, 2021](https://www.qualdesk.com/blog/2021/the-solution-to-firestore-batched-write-limit/); [Google Cloud quotas (de)](https://docs.cloud.google.com/firestore/quotas?hl=de)
- Data bundles: a static binary file of document and/or query snapshots, with named queries, built with the Admin
  SDK, served from storage or a CDN, loaded with `loadBundle`, read from cache via `namedQuery`; many clients reading a
  bundle pay only for the reads that built it; the Bundle Builder extension serves bundles via Hosting CDN or Cloud
  Storage — [Firebase docs, data bundles](https://firebase.google.com/docs/firestore/bundles); [Bundle Builder extension](https://firebase.google.com/docs/extensions/official/firestore-bundle-builder?hl=en)
- TTL policies (Dec 2022) delete expired documents automatically — [Firebase blog, Dec 2022](https://firebase.blog/posts/2022/12/introducing-firestore-count-ttl-scale/)

### Inferences

- Read-billed pricing plus no joins makes the read path the design centre: data is shaped so a screen is one query (or
  one document), and the write path absorbs the cost (fan-out writes, triggers updating duplicates). The cost of the
  pattern is consistency work: every duplicate needs a trigger, and triggers are at-least-once and can lag.
- Joins arrive only in 2026, in the Enterprise edition's pipelines; Standard-edition apps still denormalize.

### Gaps

- Bundles' launch date (believed 2020) not confirmed.
- Whether the 1-write-per-second guidance was softened (the Dec 2022 "better scaling" post) was not read.

## Security rules as visibility

### Takeaway

Rules decide whether a request is allowed; they never trim a result. A query is rejected outright if it could
return any document the user may not read, so every list query must carry the same constraint the rule checks
(`where('authorId', '==', uid)`), and data is laid out so the rule can be checked from the query: per-user paths or an
owner/members field on each document.

### Cited Findings

- "security rules are not filters. Firestore security rules evaluate each query against its potential result and fails
  the request if it could return a document that the client does not have permission to read. Queries must follow the
  constraints set by your security rules." — [Google Cloud docs, Write conditions for security rules](https://cloud.google.com/firestore/native/docs/security/rules-conditions) (quoted in search summary)
- Fix: a `where` clause mirroring the rule; a rule requiring `authorId == request.auth.uid` needs
  `where('authorId', '==', currentUser.uid)` — [DEV, Rules are not filters](https://dev.to/nop33/rules-are-not-filters-fixing-firebase-missing-or-insufficient-permissions-error-56no)
- Doug Stevenson's explainer of the phrase — [Medium, What does it mean that "Firestore security rules are not filters"?](https://medium.com/firebase-developers/what-does-it-mean-that-firestore-security-rules-are-not-filters-68ec14f3d003)
- A single-document get is evaluated against the real document, so it has no all-or-nothing problem; backend SDKs
  with a service account bypass rules — search summary of official docs and guides ([Google Cloud docs](https://cloud.google.com/firestore/native/docs/security/rules-conditions))

### Inferences

- Because rules can't filter, visibility is pushed into the data's shape: `users/{uid}/…` subcollections, a
  `members` array checked with `array-contains`, or per-user "inbox" documents written by a trigger. Field-level
  privacy needs a separate document (rules work per document), so public and private parts of a profile are split.

### Gaps

- Rules limits (e.g. number of `get()`/`exists()` calls per request) were not confirmed in this session.

## Full-text search

### Takeaway

Firestore's Standard edition has no full-text search; Firebase's own guidance points to Algolia, Typesense or Elastic,
synced by Firebase Extensions (also Meilisearch). Native text search arrived only in the Enterprise edition's pipelines
(`search()` stage, preview at Cloud Next, Apr 2026).

### Cited Findings

- Firestore does not support native full-text search; Firebase recommends Algolia, Typesense, or Elastic —
  [rapidevelopers](https://www.rapidevelopers.com/firebase-tutorial/how-to-search-by-text-in-firestore) (third-party, search summary)
- A Firebase UserVoice request for "Native full text search similar to Algolia/ElasticSearch" —
  [Firebase UserVoice](https://firebase.uservoice.com/forums/948424-general/suggestions/46561699-native-full-text-search-similar-to-algolia-elastic)
- Extensions directory lists Algolia (about 36.5K installs), Typesense, Meilisearch and Elastic App Search sync
  extensions — [extensions.dev](https://extensions.dev/extensions); [Meilisearch filter](https://extensions.dev/extensions?provider=meilisearch)
- The Typesense extension pushes Firestore documents to Typesense with typo tolerance and faceting —
  [GitHub, firestore-typesense-search](https://github.com/girasolar/firestore-typesense-search); [FireCMS blog](https://firecms.co/blog/full_text_search_firestore_typesense/)
- Self-hosted Typesense on a small VM at about $7/month (vendor claim) — [FireCMS blog](https://firecms.co/blog/full_text_search_firestore_typesense/)
- Before extensions, people built token arrays/n-gram fields for prefix search — [DEV, Firestore Full Text Search package](https://dev.to/jdgamble555/firestore-full-text-search-package-1ea7); [Meilisearch with Firestore](https://dev.to/gautham495/meilisearch-full-text-search-with-firestore-introduction-1k12)
- Enterprise edition: `search()` stage with `documentMatches`, requires text indexes, must be the first stage after
  the input; more than 40 languages; full-text and geospatial in preview while pipelines are GA (Apr 2026); native
  search matches whole tokens, not fragments — [Firebase docs, Use text search](https://firebase.google.com/docs/firestore/enterprise/text-search); [Firebase blog, Cloud Next 2026](https://firebase.blog/posts/2026/04/cloud-next-2026-announcements); [Google Cloud blog, Agentic AI, search and MongoDB compatibility](https://cloud.google.com/blog/products/databases/firestore-agentic-ai-search-and-mongodb-compatibility); [Fuego docs](https://fuegoapp.dev/docs/pipeline-queries/); [Plain English](https://javascript.plainenglish.io/how-to-make-firestore-full-text-search-work-on-any-part-of-a-word-58a16b73d6e7)

### Inferences

- Why none for eight years: every Firestore query is an index scan with bounded cost; an inverted text index with
  ranking does not fit that model, so search was handed to a second system kept in step by triggers (eventual, a
  second bill, a second copy of the data).

### Gaps

- No official statement of _why_ Firestore omitted full-text search was found; the reason above is inference.
