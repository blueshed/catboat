# Building on Firebase: pain points, adaptations, migrations away (2014 to 2026)

Method note for the report writer: this session's network refused every page fetch tried (firebase.google.com,
dev.to, koptional.com, basedash.com all failed to resolve). **Every finding below rests on search-result snippets
and summaries, not on a full read of the page.** Where a snippet paraphrases a post, the paraphrase is marked.
Vendor-authored sources are marked **[vendor: X]**. Google/Firebase's own docs and blog are marked
**[vendor: Google]**.

## 1. Which problems recur in postmortems, engineering blogs and long discussions

### Takeaway

The same few complaints recur from 2016 to 2026: bills that grow with reads and listeners rather than with users,
no joins (so data is copied per screen and the copies drift), weak querying (no full-text search, poor
aggregation, reporting outside the database), security rules that are hard to write and are often wrong, hot
documents, and lock-in to Google's stack. Reliability complaints attach mostly to the older Realtime Database.

### Cited Findings

**Cost surprises from reads and listeners**

- The best-known incident: a Colombian crowdfunding campaign (#UnaVacaPorDeLaCalle) that went viral ran up a bill
  of $30,356.56 in about 72 hours (2018); one account attributes it to "a mistake in their code" that made "46
  BILLION requests to Firestore in a few days". — [HackerNoon: How we spent $30k in Firebase in less than 72 hours](https://hackernoon.com/how-we-spent-30k-usd-in-firebase-in-less-than-72-hours-307490bd24d); [Gigazine summary](https://gigazine.net/gsc_news/en/20180803-spent-much-money-in-firebase) (snippets)
- The HN thread on it drew the lesson of load testing before launch; the team had "no or very little automated
  tests". An Indie Hackers commenter calls it "the famous $30k problem" and blames poor code and no architecture plan
  rather than Firebase. — [HN 17661391](https://news.ycombinator.com/item?id=17661391); [Indie Hackers](https://www.indiehackers.com/post/why-would-you-not-use-firebase-2f5e49dcfc) (snippets)
- A later HN story (May 2025) concerned a single-day Firebase bill of $100k. — [HN 43884892](https://news.ycombinator.com/item?id=43884892) (snippet only; details not read)
- Other titles in the same genre: "Our Firebase bill has been 10x what we predicted, we didn't know why"; "Firebase
  costs increased by 7,000%". — [Medium](https://medium.com/@platformpurple/our-firebase-bill-has-been-10x-what-we-predicted-we-didnt-know-why-but-your-article-describes-b03c2ed78a2f); [Medium](https://medium.com/%40contact_16315/firebase-costs-increased-by-7-000-81dc0a27271d) (titles only)
- Google's own billing guidance: "Listening to the results of a very broad query or listening to an entire
  collection might result in more read operations than required"; rules that use `exists()`, `get()` or
  `getAfter()` are charged as extra reads; some usage (e.g. aggregation queries billed by index entries) "does not
  appear in the usage dashboard". **[vendor: Google]** — [Understanding your billing report](https://docs.cloud.google.com/firestore/docs/billing-questions); [Firestore pricing](https://firebase.google.com/docs/firestore/pricing) (snippets)
- A listener costs one read per document at first and a further read for each change while it stays attached;
  listeners never detached keep billing. — [Stack Overflow (archived)](https://kiwix.lema.org/stackoverflow.com_en_all_2023-11/questions/57986733/firestore-request-produces-unexpected-number-of-reads) (snippet)
- In the 2022 "We're moving on from Firebase" HN thread, a commenter described users whose $10/month spend became
  about $1000/month when pricing changed as the product left beta. — [HN 33215770](https://news.ycombinator.com/item?id=33215770) (snippet)

**Data duplication drifting out of sync (no joins)**

- Standard practice: "There are no joins." Copy the fields a screen needs (an author's name onto each post) so one
  query renders the view, and keep the copies in sync, often with a Cloud Function. — [Render: Firebase alternatives](https://render.com/articles/firebase-alternatives-production-backend) (snippet; Render is a hosting vendor that benefits from migrations away **[vendor: Render]**)
- That "works until one business change must update many copies of the same field"; teams end up maintaining
  "fan-out writes, Cloud Function sync jobs, and ad hoc repair scripts", and the cost of keeping denormalized data
  consistent is "a common migration trigger even when raw QPS is still modest". **[vendor: Render]** — [Render](https://render.com/articles/firebase-alternatives-production-backend) (snippet)
- An open-source tool for this, firestore-denormalize, centres on `rebuild` and `verify` commands to backfill and
  find what the sync missed: evidence that trigger-based sync drifts. — [GitHub fire-launch/firestore-denormalize](https://github.com/fire-launch/firestore-denormalize) (snippet)
- A developer titles a post "I spent 7 years fighting Firestore's worst problems". — [DEV](https://dev.to/abdelrahman_mohamed_c6c34/i-spent-7-years-fighting-firestores-worst-problems-so-i-built-a-tool-to-fix-them-3lfo) (title only)
- InstantDB's founding essay (Aug 2022): "Firebase has two dealbreakers: relations and permissions"; "If you need
  relations, document stores explode in complexity. You end up having to implement your own joins with hand-tuned
  caches." **[vendor: InstantDB]** — [stopa.io/post/296, "A graph-based Firebase"](https://stopa.io/post/296) (snippet)

**Querying, reporting, search**

- "Firebase's querying methods are also severely limited" (2016 HN thread "Reasons not to use Firebase"). — [HN 12526432](https://news.ycombinator.com/item?id=12526432) (snippet)
- Ajalax (Firebase to MongoDB, Jan 2026) cited weak subcollection queries and transaction limits forcing retry logic
  and eventual consistency for multi-document updates. — [Medium: From Firebase to MongoDB](https://igbiriki.medium.com/from-firebase-to-mongodb-how-we-unblocked-our-react-native-app-and-gained-engineering-velocity-b046b213628c) (search summary)
- Firestore "doesn't support native indexing or search for text fields in documents"; Google recommends a
  third-party search service. **[vendor: Google]** — [Full-text search](https://firebase.google.com/docs/firestore/solutions/search) (snippet)
- A Firebase UserVoice request for native full-text search remains open for standard Firestore. — [UserVoice](https://firebase.uservoice.com/forums/948424-general/suggestions/46561699-native-full-text-search-similar-to-algolia-elastic) (snippet)
- Mobbin moved to Supabase after hitting a hard limit building its search features. — [Basedash: How Mobbin moved from Firebase to Supabase](https://www.basedash.com/blog/how-mobbin-moved-from-firebase-to-supabase) (search summary; Basedash sells a database admin tool **[vendor-adjacent]**)
- A Firestore-to-SQL postmortem (internal resume platform) found the slow aggregation page that prompted the move
  stayed slow after migrating; it reports a 10-year filter going from 56s to 3.7s and a worst-case save costing 15
  SQL operations against 106 Firestore document writes, attributing the gap to Firestore billing each embedded
  item it deletes and rewrites. — [daily.dev: We moved off Firestore. The slow page stayed slow.](https://daily.dev/posts/we-moved-off-firestore-the-slow-page-stayed-slow--4d6gl5l6z) (search summary; figures not checked against the original)

**Security rules complexity**

- March 2024: researchers found about 900 sites with misconfigured Firebase exposing about 125 million records (85M
  names, 106M emails, 34M phone numbers, 20M passwords, 27M billing details), some with no rules at all; it began
  with Chattr.ai, where registering directly through the Firebase API gave access to all databases. — [The Register](https://www.theregister.com/2024/03/18/google_firebase_cloud_security/); [SecurityWeek](https://www.securityweek.com/misconfigured-firebase-instances-expose-125-million-user-records/); [Simon Willison](https://simonwillison.net/2024/Mar/18/firebase); [Malwarebytes](https://www.malwarebytes.com/blog/news/2024/03/19-million-plaintext-passwords-exposed-by-incorrectly-configured-firebase-instances) (snippets)
- On HN, a commenter who said they worked at Firebase for many years said rules, "especially for realtime database",
  are "hard to write and don't scale well"; another said "Security rules are still a new concept, so new people who
  join a team and add data don't review the security rules"; another that moving an app "with Firebase calls
  littered through the frontend" to Postgres "is a lengthy process". — [HN 39743225](https://news.ycombinator.com/item?id=39743225); [HN 39742422](https://news.ycombinator.com/item?id=39742422) (snippets; attribution between commenters not checked)
- Lovable (Nov 2025): Firestore rules "had to mirror the Go API's permissions model", and rules can query Firebase
  data but not Spanner, which blocked authorization changes for large enterprise groups synced through SCIM. — [Lovable: Lovable Realtime service](https://lovable.dev/blog/lovable-realtime-service) (search summary)

**Hot documents and write limits**

- Google: the maximum update rate for a single document "depends highly on the workload"; contention is fixed "by
  reducing the write rate to individual documents"; indexing a monotonically increasing field (a timestamp) caps a
  collection at 500 writes/s; ramp new collections at 500 ops/s then +50% every 5 minutes ("500/50/5").
  **[vendor: Google]** — [Best practices for Cloud Firestore](https://firebase.google.com/docs/firestore/best-practices) (snippet). The widely quoted "1 write/second per document" figure was not found in current docs; treat as folklore.
- Firestore once had a 10,000 writes/s per database limit, removed in 2022 in favour of automatic scaling. **[vendor: Google]** — [Best practices](https://docs.cloud.google.com/firestore/docs/best-practices) (search summary)

**Reliability and the client (mostly Realtime Database)**

- A heavy RTDB user on HN reported frequent downtime "sometimes minutes, occasionally an hour" and that "all clients
  sometimes wouldn't get notified of document changes"; another team moved off RTDB as unreliable. — [HN 19047812](https://news.ycombinator.com/item?id=19047812) (snippet)
- "the realtime part of Firebase is CPU intense and slows down your browser"; RTDB "is not scalable, and you will
  eventually need to use sharding". — [HN 33215770](https://news.ycombinator.com/item?id=33215770) (snippets)

**Data shape migrations and testing**

- No enforced schema: changing document shape is done by versioned rewrite scripts; Fireway (Flyway-like, now
  archived) records runs in a collection and has a dry run; fs-migrator does the same. — [Fireway on GitHub](https://github.com/j1mmie/fireway); [fs-migrator](https://www.npmjs.com/package/fs-migrator); [DEV: How to migrate Firestore schema](https://dev.to/swimmingkiim/how-to-migrate-firestore-schema-1801) (snippets)
- Mobbin found validating NoSQL data before inserting into Postgres the hardest part of leaving. — [Basedash](https://www.basedash.com/blog/how-mobbin-moved-from-firebase-to-supabase) (search summary)
- Emulators exist for most Firebase services (HN reply in the 2022 thread). — [HN 33219168](https://news.ycombinator.com/item?id=33219168) (title snippet)

**Vendor lock-in and Google**

- Koptional's 2022 post, as summarized on HN: "We don't want to use GCP and we don't like that Google is integrating
  Firebase into it"; limits across Auth, Firestore, Cloud Messaging and Storage; "Firestore's SDK was slower than we
  liked in GCF". — [HN 33215770](https://news.ycombinator.com/item?id=33215770); [Koptional](https://koptional.com/article/why-we%e2%80%99re-moving-away-from-firebase/) (post not read)
- A Firebase founder replied that GCP integration was good for many customers and "necessary for the future of the
  business"; the Cloud Functions manager said Firebase is "getting better for large deployments". — [HN 33218430](https://news.ycombinator.com/item?id=33218430); [HN 33218544](https://news.ycombinator.com/item?id=33218544) (snippets)

### Inferences

- The cost complaint and the duplication complaint are one complaint seen twice: with no joins, each screen reads
  its own copy, and the bill counts documents read and rewritten, so the data's shape sets the bill.
- Security rules fail in two ways: beginners leave them open (2024 leak), and mature teams find a second
  permissions system has to mirror the backend's (Lovable).

### Gaps

- Spencer Pauly's "Why I switched away from Google Firestore" (DEV) was found but not read; its reasons are not recorded here.
- Crisp's "Reasons Not To Use Firebase" ([crisp.chat](https://crisp.chat/blog/why-you-should-never-use-firebase-realtime-database/)) and Foony's "How to migrate off Firestore in 2 days" ([foony.com](https://foony.com/posts/how-to-migrate-off-firestore-in-2-days)) surfaced only as titles.
- No source found for testing pain beyond emulator mentions (e.g. rules unit testing friction).

## 2. How teams adapted within Firebase

### Takeaway

Google's answers and the community's converge on moving work out of the read path: Cloud Functions keep copies
and counters, BigQuery holds the reporting copy, Algolia/Typesense/Elastic hold the search copy, bundles on a CDN
serve common reads, and data is shaped per screen. Since 2022 Firestore has added count/sum/average, and in
2025-26 Enterprise "Pipeline" queries with joins, but those pipelines do not run as live listeners.

### Cited Findings

- **Cloud Functions for derived data:** a trigger propagates a change "to all dependent documents automatically";
  tutorials warn that a trigger returning before its async work finishes can lose data silently, and that sync
  functions must be idempotent. — [esb1995 Flutter course](https://www.esb1995.com/en/courses/flutter-dart-development/lessons/x42BaYGj); [heynatively interview guide](https://heynatively.com/interview-questions/firebase) (snippets)
- Config-driven single triggers per collection (firestore-denormalize, the "Connect Firestore Document"
  extension) replace hand-written sync code. — [firestore-denormalize](https://github.com/fire-launch/firestore-denormalize); [Firebase extension](https://extensions.dev/extensions/yaman/firestore-connect-document) (snippets)
- Some copies are deliberately frozen (an order item's snapshot of a product) rather than synced. — [firebase.live](https://firebase.live/firestore-data-modeling-best-practices-for-scalable-apps) (snippet)
- **BigQuery for reports:** the Stream Firestore to BigQuery extension mirrors a collection "realtime and
  incremental"; a third party notes it runs a Cloud Function per write, so cost scales with writes. **[vendor: Google]** — [Stream Firestore to BigQuery](https://firebase.google.cn/products/extensions/firestore-bigquery-export); [OneUptime](https://oneuptime.com/blog/post/2026-02-17-how-to-set-up-firestore-export-to-bigquery-for-analytics/view) (snippets)
- **Aggregation in the database:** Firestore now supports `count()`, `sum()`, `average()`, cheaper than reading every
  document. **[vendor: Google]** — [Aggregation queries](https://docs.cloud.google.com/firestore/docs/query-data/aggregation-queries) (snippet; date introduced not confirmed)
- **External search:** official Algolia, Typesense (and Elastic) extensions sync Firestore into a search engine. — [Typesense guide](https://typesense.org/docs/guide/firebase-full-text-search.html) **[vendor: Typesense]**; [Firebase search docs](https://firebase.google.com/docs/firestore/solutions/search) **[vendor: Google]** (snippets)
- **Bundles on a CDN (2021):** prebuilt query results loaded into the client cache. Google's example: 100,000 daily
  users each loading the same 50 stories is 5,000,000 reads a day; with bundles, 14,400. Bundles are built by the
  server SDK and bypass rules, so only public data belongs in them. **[vendor: Google]** — [Firestore supports data bundles](https://firebase.blog/posts/2021/04/firestore-supports-data-bundles/); [Serve bundled content from a CDN](https://firebase.google.com/docs/firestore/solutions/serve-bundles) (snippets)
- **Keep a real database elsewhere:** an HN suggestion (2017) to "treat the Firebase Database as the handy real-time
  layer, but consider storing your data in a proper database elsewhere". — [HN 14962567](https://news.ycombinator.com/item?id=14962567) (snippet)
- **Pipelines (Enterprise edition):** server-side joins via correlated subqueries and grouped aggregations
  (`sum`, `min`, `count_distinct`); "to use real-time and offline capabilities" use Core operations. InfoQ (Feb 2026):
  in preview, pipelines don't work with the emulator and don't support realtime listeners or offline persistence.
  Real-time updates on Enterprise are a separate SKU per 4 KiB. **[vendor: Google]** — [Pipelines overview](https://firebase.google.com/docs/firestore/pipelines/pipelines-overview); [InfoQ](https://www.infoq.com/news/2026/02/firestore-enterprise-pipeline) (snippets)
- Google also offers Firestore with a MongoDB-compatible API, presented as an answer to lock-in. — [Wikipedia: Firebase](https://en.wikipedia.org/wiki/Firebase) (search summary)

### Inferences

- Each adaptation is a second copy kept by a trigger (search index, BigQuery mirror, denormalized field, counter);
  the app's own query surface stays small and the derived copies carry the rest, each with its own drift.
- Google's newest query power (joins, grouping) is offered only where listeners don't reach: the live path stays
  restricted to shapes it can match per write.

### Gaps

- No primary engineering blog from a large company describing a Cloud-Functions-maintained read model in depth was found.
- No source on real failure rates of trigger-based sync (at-least-once delivery, retries) was read.

## 3. Migrations away: where teams went, what they gained and lost

### Takeaway

Most documented moves go to Postgres (Supabase, Cloud SQL / Firebase Data Connect, or a team's own backend);
fewer to MongoDB, PocketBase or a purpose-built realtime service. Gains named: SQL, joins, search, cheaper writes,
one permissions model. Losses named: built-in offline, the simple listener, rules that port, password hashes, and a
few weeks of extra work. I found no team-level case study of a move from Firebase to Convex, InstantDB,
Replicache/Zero or Hasura, only vendor comparisons.

### Cited Findings

- **Supabase (14 projects, Cotera):** the lead's frustration with Firestore queries started it; operational overhead
  rose for about two months, then fell below the Firebase level; offline support "disappeared" and two projects
  needed their own SQLite layer and sync, adding three weeks. — [Cotera: Supabase vs Firebase, We Migrated 14 Projects](https://cotera.co/articles/supabase-vs-firebase-comparison) (search summary)
- **Supabase (Mobbin):** search limits drove it; data validation was the hard part. — [Basedash](https://www.basedash.com/blog/how-mobbin-moved-from-firebase-to-supabase) (search summary)
- **Supabase realtime differs:** it rides Postgres logical replication rather than native listeners; one user
  reported that after a lost connection the client reconnects but "loses any updates on server during this time"
  (single user's report). — [Supabase discussion #5641](https://github.com/orgs/supabase/discussions/5641) (snippet)
- Security rules and realtime code "don't port — they get rewritten", and "RLS-without-policies will silently block
  your reads"; passwords could not be moved (hashed), so a team sent password-reset emails to all users. — [DEV: Supabase vs Firebase in 2026](https://dev.to/libme/supabase-vs-firebase-in-2026-the-migration-questions-nobody-answers-35h8) (search summary)
- Supabase's own migration page. **[vendor: Supabase]** — [Moving from Firebase to Supabase](https://supabase.com/solutions/switch-from-firebase) (not read). PowerSync markets offline-first sync for Supabase. **[vendor: PowerSync]** — [PowerSync](https://www.powersync.com/blog/bringing-offline-first-to-supabase)
- **Cloud SQL / SQL Connect (Google's own Postgres):** see the daily.dev postmortem in §1: faster filters and far
  fewer billed writes, but the slow aggregation page stayed slow. — [daily.dev](https://daily.dev/posts/we-moved-off-firestore-the-slow-page-stayed-slow--4d6gl5l6z) (search summary)
- **Own backend (Koptional, 2022):** moved to Cloud Run; "efficient database access" listed as a lesson. — [HN 33215770](https://news.ycombinator.com/item?id=33215770) (snippet)
- **Own realtime service (Lovable, Nov 2025):** replaced browser `onSnapshot` listeners (which sent whole documents
  and needed rules mirroring the API) with a Go WebSocket service on GKE, authorization and data shape decided
  server-side, one socket per tab with multiplexed subscriptions; built in 40 working days, run first in "shadow
  mode" (new path exercised, payloads discarded, UI still rendered from Firestore), rolled out "without a single
  user-facing incident"; peaks over 2 million concurrent subscriptions, ~2.6 billion frames/month. — [Lovable](https://lovable.dev/blog/lovable-realtime-service) (search summary; a news piece gives 2.06M peak)
- **MongoDB (Ajalax, 2026):** see §1. — [Medium](https://igbiriki.medium.com/from-firebase-to-mongodb-how-we-unblocked-our-react-native-app-and-gained-engineering-velocity-b046b213628c)
- **PocketBase:** `onSnapshot` is replaced by `subscribe()` over Server-Sent Events; client state must handle create,
  update, delete events itself ("most basic but functional"; "you update your local state manually"). Real examples
  found are hobby projects, one keeping Firebase Auth. — [PocketBase Cloud migration guide](https://pocketbasecloud.com/blog/migrating-from-firebase/) **[vendor: PocketBase Cloud]**; [DEV](https://dev.to/tienbuilds/migrating-a-side-project-from-firebase-to-pocketbase-cloud-a-practical-guide-17d2); [trybuildpilot](https://trybuildpilot.com/798-convex-vs-firebase-vs-pocketbase-2026) (snippets)
- **Convex:** its comparison says Firestore realtime "takes extra work to manage the onUpdate callbacks, especially in
  React", and that all Convex reads and writes are transactions on a consistent snapshot; queries are reactive by
  default. Third parties note Convex has no SQL joins either (TypeScript queries) and Firebase stays stronger for
  offline-first mobile. **[vendor: Convex]** — [Convex vs Firebase](https://stack.convex.dev/convex-vs-firebase); [convex.dev/compare/firebase](https://www.convex.dev/compare/firebase) (snippets)
- **InstantDB:** pitched as "the modern Firebase" (YC); triple store with a query language that compiles to
  Datalog; the screen declares the nested shape it needs rather than hand-writing joins; argues Supabase/Hasura
  policies become "impossible to reason about" and slow. **[vendor: InstantDB]** — [stopa.io/post/296](https://stopa.io/post/296); [YC launch](https://www.ycombinator.com/launches/H1p-instant-the-modern-firebase); [TechCrunch](https://techcrunch.com/2024/10/02/instant-harkens-back-to-a-pre-google-firebase/) (snippets)

### Inferences

- The gain teams name most is the query (joins, search, aggregation); the loss they name most is the client
  (offline, listeners, auth carry-over). Postgres targets give back the query and take away the client.
- Lovable's move shows a large team keeping the listener model while moving permissions and shape to the server:
  what it dropped was the client reading the database directly, not live subscriptions.

### Gaps

- No first-hand team account found for migrations to Replicache/Zero, Hasura or InstantDB; only vendor material.
- Search found no Firebase-to-Convex case study (Convex's listed case studies, Nut Tree and Tunnel, are not
  Firebase moves, per search summary).

## 4. What teams said they missed after leaving Firebase

### Takeaway

What is missed is the client: listeners that "just" push changes, offline persistence that works without design,
and auth bundled in. Every move to Postgres had to rebuild one of these.

### Cited Findings

- "Firebase's real-time listeners are dead simple. You subscribe to a document or collection, and you get updates
  pushed to the client"; offline support disappeared after moving to Supabase. — [Cotera](https://cotera.co/articles/supabase-vs-firebase-comparison) (search summary)
- Firestore's offline persistence "is more built-in than Supabase's, so an app that leaned on it needs an explicit
  local-cache strategy". — [DEV: Supabase vs Firebase in 2026](https://dev.to/libme/supabase-vs-firebase-in-2026-the-migration-questions-nobody-answers-35h8) (search summary)
- Firestore listeners and offline sync "have no direct equivalent outside Firebase"; Convex's subscriptions cover
  "the part of Firestore many apps miss most". **[vendor: Encore]** — [Encore: Best Firebase alternatives](https://encore.dev/articles/firebase-alternatives) (snippet)
- In the 2022 thread a commenter: "For me, Firebase is mostly about convenience/development ease: 1. Authentication...";
  another: the appeal is "you can get away without your own backend". — [HN 33216412](https://news.ycombinator.com/item?id=33216412); [HN 33216390](https://news.ycombinator.com/item?id=33216390) (title snippets)
- InstantDB concedes the document store's advantage: "It's simpler to support optimistic updates and offline mode
  for document stores." **[vendor: InstantDB]** — [stopa.io/post/296](https://stopa.io/post/296) (snippet)
- Offline has its own edge: writes queued offline are sent with the last auth credential on reconnect, and fail if
  it has expired (Firebase engineer, firebase-talk); RTDB pauses writes until re-authentication. — [firebase-talk](https://groups.google.com/g/firebase-talk/c/ckw2oLZOaTE); [RTDB offline docs](https://firebase.google.com/docs/database/android/offline-capabilities) **[vendor: Google]** (snippets)

### Inferences

- The things missed are the things that made the no-joins model tolerable: a client cache of whole documents is
  easy to keep live and offline precisely because there are no joins to recompute.

### Gaps

- No retrospective found written specifically as "what we miss about Firebase" by a named company.

## 5. Which query shapes realtime systems can keep live cheaply, and which they cannot

### Takeaway

Firestore's restrictions are the price of matching each write against registered queries ("reverse" querying)
rather than re-running queries: a query must be decidable from one changed document plus an index range, so
results scale with the result set. Joins, grouped aggregates and full-text search need more than one document per
decision, and Google offers them only outside the listener path.

### Cited Findings

- "Performance scales with the size of the result set, not the underlying data set"; "virtually impossible to
  create a slow query" (2019). Caveats: 2000 documents at 75 KB is 150 MB to download; locally, queries scale with the
  cached collection's size; default mobile cache 100 MB. **[vendor: Google]** — [Why is my Cloud Firestore query slow?](https://firebase.blog/posts/2019/08/why-is-my-cloud-firestore-query-slow) (snippets)
- Real-time queries "work in reverse": active queries are stored and each committed write, ordered in a commit-time
  changelog, fans out to subscription handlers whose matcher checks the changed document against registered
  listeners; one change can serve millions of queries; the changelog is split across servers when write rates
  exceed one server; keep documents, result sets and batches small; write hotspots can stall reads waiting on the
  changelog. **[vendor: Google]** — [Per Jacobsson, Google Cloud blog, Oct 2022](https://cloud.google.com/blog/products/databases/building-scalable-real-time-applications-with-firestore/); [Understand real-time queries at scale](https://firebase.google.com/docs/firestore/real-time_queries_at_scale) (snippets)
- A 2026 VLDB paper, "The Live Database: Firestore's Scalable and Consistent Realtime Queries", claims to be the first
  to explain a production system offering "automatically scalable, highly available, strongly consistent and low
  latency realtime queries". **[vendor: Google authors]** — [VLDB vol 19 p4130](https://www.vldb.org/pvldb/vol19/p4130-jacobsson.pdf); [Google Research](https://research.google/pubs/the-live-database-firestores-scalable-and-consistent-realtime-queries/) (snippets; paper text not read)
- Pipeline queries (joins, grouping) do not run as listeners or offline; real-time and offline are for Core
  operations. **[vendor: Google]** — [Pipelines overview](https://firebase.google.com/docs/firestore/pipelines/pipelines-overview); [InfoQ](https://www.infoq.com/news/2026/02/firestore-enterprise-pipeline) (snippets)
- The counterpoint from relational targets: Supabase realtime follows the Postgres change stream (logical
  replication) per table, and Supabase/Hasura permission policies on relational live queries are argued by InstantDB to
  become slow and hard to reason about. **[vendor: InstantDB]** — [Supabase discussion #5641](https://github.com/orgs/supabase/discussions/5641); [stopa.io/post/296](https://stopa.io/post/296) (snippets)

### Inferences

- A live query is cheap when a single changed row can decide, alone, whether and where it enters a result (a filter
  plus an order on one index). It is costly when the decision needs other rows: a join (the other side may change),
  an aggregate (every member counts), a text match ranked across documents. Firestore's rules (no joins, limited
  `OR`/`!=`, one range field, index per query) read as the boundary of the first kind.
- Teams that left for SQL gained the second kind of query but, by their own accounts, had to rebuild liveness for it
  themselves or settle for table-level change feeds.

### Gaps

- The VLDB paper's own account of which query shapes the matcher supports, and why, was not read (fetch refused).
- No independent (non-Google, non-vendor) analysis of incremental view maintenance costs for live joins was found in
  this pass; Materialize/Noria/Zero-style IVM literature would be the place to look.
