// The stores on SQLite: on disk or in memory (`sqliteDocStore`), or kept as a snapshot in object storage
// (`snapshotDocStore`). What catboat asks of them, how a doc is written, and who is signed in.
import { Database } from "bun:sqlite";

import { enforceEncrypted } from "./members.ts";
import { has } from "./migrations.ts";
import { docKey } from "./open-doc.ts";
import { applyPatch, deepEqual } from "./patch.ts";
import { linkOpens, seals } from "./seal.ts";
import type { SnapshotStore } from "./snapshot.ts";
import {
  ANYONE,
  type Around,
  type AuthStore,
  both,
  type DocStore,
  isAppRefusal,
  type LocalDocStore,
  type Outcome,
  type Recorded,
  refusal,
  registerHooks,
  RevokedError,
  type SqliteDocStore,
  type StoreHooks,
  viewOf,
  type Watcher,
  type Who,
  type Write,
} from "./store.ts";
import { anything, type Invalidation, type Touched, touched } from "./touched.ts";
import type { Part } from "./view-parts.ts";

export type { DocStore, LocalDocStore, SqliteDocStore };

// a write and what it tells ask more than twenty statements: kept, none is worked out again at the next
Database.MAX_QUERY_CACHE_SIZE = 200;

const DOC_VIEW = /^doc_[a-z][a-z0-9_]*$/;
export type SqliteDocStoreOptions = {
  /** Secret used to seal links on every opened/deserialized `Database` handle (`catboat/seal`). */
  secret?: string;
};

const totalChanges = (db: Database) => db.query<{ n: number }, []>(`select total_changes() n`).get()!.n;

/** The view name for `doc` if a `doc_*` view exists in `db`, else `null`. */
export function viewIn(db: Database, doc: string) {
  const view = viewOf(doc);
  const there =
    DOC_VIEW.test(view) && db.query(`select 1 from sqlite_master where type = 'view' and name = ?`).get(view);
  return there ? view : null;
}

/** Whose a link is, as it is kept. */
function whoIn(db: Database, kept: string, agent = false) {
  const found = db.query<{ who: Who }, [string, number, string]>(
    `select who from link where token = ? and (agent <> 0) = ? and who <> ?`,
  );
  return found.get(kept, agent ? 1 : 0, ANYONE)?.who ?? null;
}

const DEFAULT_MAX_AGE_MS = 8 * 3_600_000;
const DEFAULT_IDLE_MS = 30 * 60_000;
const UNEXPIRED_INVITE_SQL = `label is null and until is null and member <> 1
  and member in (select id from member where not agent)
  and member not in (select member from catboat_account)`;

/** Mark a store as account mode with its session limits and give pre-existing unbound person invites a 7-day expiry. */
export function markAccountsIn(db: Database, now: number, maxAgeMs = DEFAULT_MAX_AGE_MS, idleMs = DEFAULT_IDLE_MS) {
  db.run(
    `insert into catboat_auth (mode, at, max_age, idle) values ('accounts', ?, ?, ?)
     on conflict (mode) do update set max_age = excluded.max_age, idle = excluded.idle`,
    [now, maxAgeMs, idleMs],
  );
  db.run(
    `update catboat_link set until = strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days') where ${UNEXPIRED_INVITE_SQL}`,
  );
}

/** The accounts and sessions of a store on SQLite. */
function sqliteAuth(
  getDb: () => Database,
  run: <T>(work: (db: Database) => T) => Promise<T>,
  secret?: string,
): AuthStore {
  const invitee = (db: Database, rawToken: string) => {
    const sealed = seals(db, secret).seal(rawToken)!;
    return (
      db
        .query<{ who: number }, [string]>(
          `select who from member_links where token = ? and agent = 0 and who not in (select member from catboat_account)`,
        )
        .get(sealed)?.who ?? null
    );
  };
  return {
    markAccounts(now, maxAgeMs = DEFAULT_MAX_AGE_MS, idleMs = DEFAULT_IDLE_MS) {
      const cur = getDb();
      const row = cur
        .query<{ max_age: number; idle: number }, []>(`select max_age, idle from catboat_auth where mode = 'accounts'`)
        .get();
      if (
        row?.max_age === maxAgeMs &&
        row.idle === idleMs &&
        !cur.query(`select 1 from catboat_link where ${UNEXPIRED_INVITE_SQL}`).get()
      )
        return Promise.resolve();
      return run((db) => void markAccountsIn(db, now, maxAgeMs, idleMs));
    },
    findSession(tokenHash, madeAfter, usedAfter) {
      return getDb()
        .query<{ member: number; sid: string }, [string, number, number]>(
          `select member, sid from catboat_session where token = ? and made > ? and used > ?`,
        )
        .get(tokenHash, madeAfter, usedAfter);
    },
    touchSession(tokenHash, now, staleBefore = now) {
      const row = getDb()
        .query<{ used: number }, [string]>(`select used from catboat_session where token = ?`)
        .get(tokenHash);
      if (!row || row.used >= staleBefore) return Promise.resolve();
      return run((db) => {
        db.run(`update catboat_session set used = ? where token = ? and used < ?`, [now, tokenHash, staleBefore]);
      });
    },
    createSession(tokenHash, sid, member, now, madeBefore, usedBefore, replaceTokenHash = "") {
      return run((db) => {
        db.run(`delete from catboat_session where made <= ? or used <= ? or token = ?`, [
          madeBefore,
          usedBefore,
          replaceTokenHash,
        ]);
        db.run(`insert into catboat_session (token, member, made, used, sid) values (?, ?, ?, ?, ?)`, [
          tokenHash,
          member,
          now,
          now,
          sid,
        ]);
      });
    },
    deleteSession(tokenHash) {
      return run((db) => {
        db.run(`delete from catboat_session where token = ?`, [tokenHash]);
      });
    },
    findAccount(issuer, subject) {
      return (
        getDb()
          .query<{ member: number }, [string, string]>(
            `select member from catboat_account where issuer = ? and subject = ?`,
          )
          .get(issuer, subject)?.member ?? null
      );
    },
    checkInvite(rawToken) {
      return invitee(getDb(), rawToken) != null;
    },
    bindInvite(rawToken, issuer, subject) {
      return run((db) => {
        const existing = db
          .query<{ member: number }, [string, string]>(
            `select member from catboat_account where issuer = ? and subject = ?`,
          )
          .get(issuer, subject)?.member;
        if (existing != null) return existing;
        const who = invitee(db, rawToken);
        if (who == null) return null;
        db.run(`insert into catboat_account (issuer, subject, member) values (?, ?, ?)`, [issuer, subject, who]);
        return who;
      });
    },
  };
}

/** What catboat asks of a store on SQLite; how it writes is its own. `database` is asked each time: a snapshot store has
 * another after each write. */
function asksOf(
  database: () => Database,
  tracked: () => Touched,
  secret: string | undefined,
  its: Pick<StoreHooks, "write" | "present">,
): StoreHooks {
  const has = (name: string) =>
    database().query(`select 1 from sqlite_master where type in ('table', 'view') and name = ?`).get(name) != null;
  const partsOf = (view: string) => (DOC_VIEW.test(view) ? tracked().parts(view) : []);
  return {
    ...its,
    get presence() {
      return has("catboat_present");
    },
    get hasAccountMode() {
      return usesAccounts(database());
    },
    get hasValidLink() {
      return linkOpens(database());
    },
    seal: (link) => seals(database(), secret).seal(link),
    unseal: (kept) => seals(database(), secret).unseal(kept),
    who(kept, agent, allowGuests) {
      const db = database();
      const me = whoIn(db, kept, agent);
      if (me == null || agent || allowGuests || !has("member_links")) return me;
      const members = db.query(`select 1 from member_links where token = ? and who in (?, ?) and agent = 0`);
      return members.get(kept, ...both(me)) ? me : null;
    },
    guestWhose(kept) {
      if (!kept || !has("link")) return null;
      const me = whoIn(database(), kept, false);
      // a member's or an agent's link is no guest's
      if (typeof me !== "string" || !me.trim() || Number.isFinite(Number(me)) || /^\s*agent\//i.test(me)) return null;
      const of = (table: string, column: string, value: string) =>
        has(table) && database().query(`select 1 from ${table} where ${column} = ?`).get(value);
      return of("catboat_link", "token", kept) || of("asks", "who", me) ? null : me;
    },
    ownToken: (who) =>
      database()
        .query<{ token: string }, [Who, Who]>(`select token from link where who in (?, ?) and agent = 0`)
        .get(...both(who))?.token ?? null,
    authTouched: () => true,
    partsOf,
    ask: (view, which, docs) => askParts(database(), view, partsOf(view), which, docs),
    snapshot: (work) => database().transaction(() => work((ask) => ask(undefined)))(),
    read: (work) => work(undefined),
    list: (who) =>
      database()
        .query<{ doc: string }, [Who, Who]>(`select distinct doc from docs where who in (?, ?)`)
        .all(...both(who))
        .map((d) => d.doc),
    /** Whether a doc, as someone sees it, has a thing with this value in its fields: so a file is given to whoever sees
     * its name in a doc. */
    holds(who, doc, value) {
      const view = viewIn(database(), doc);
      if (!view) return false;
      const found = database().query(
        `select 1 from ${view} d, json_tree(d.fields) f where d.who in (?, ?) and d.doc = ? and f.atom = ?`,
      );
      return found.get(...both(who), doc, value) != null;
    },
    /** The `name` said beside a value in the same fields (what a file is called); of several, the first by the alphabet. */
    called(who, doc, value) {
      const view = viewIn(database(), doc);
      if (!view) return null;
      const found = database().query<{ name: string | null }, [Who, Who, string, string]>(
        `select min((select nullif(trim(n.atom), '') from json_tree(d.fields) n
            where n.parent = f.parent and n.key = 'name')) name
          from ${view} d, json_tree(d.fields) f where d.who in (?, ?) and d.doc = ? and f.atom = ?`,
      );
      return found.get(...both(who), doc, value)!.name;
    },
    hasView: (doc) => viewIn(database(), doc) != null,
    hasAssembliesFor: (who) =>
      has("doc_assemblies") &&
      has("asks") &&
      database()
        .query(`select 1 from asks where who in (?, ?)`)
        .get(...both(who)) != null,
  };
}

/** Whether people sign in to a store with accounts (`catboat/sign-in`), not with links: it is marked so; or, from before
 * stores were marked (0.4.3), someone has one. Where the store has catboat's own table of them, one of the name that had
 * before 0.4.0 is the app's. */
export const usesAccounts = (db: Database) =>
  Object.entries({
    catboat_auth: "mode = 'accounts'",
    [has(db, "catboat_account") ? "catboat_account" : "member_account"]: "true",
  }).some(([table, where]) => has(db, table) && db.query(`select 1 from ${table} where ${where}`).get() != null);

/** How many open docs of one view are asked one by one. Each then names its who and doc, which SQLite can search by. */
const FEW = 3;
/** Two ways to ask for many docs at once: the view joined to those wanted, or the same with who narrowed first, which
 * may use an index. Which is quicker depends on the view (`bun tests/bench/run.ts`, 1,000 people: a chat room, 67 ms
 * joined and 303 by who; 30 lists of 1,000 each, 80 joined and 22 by who). A who is wanted as a number and as words
 * (`both`), and matches only its own type: else a view whose who is a number would find each row twice. */
const WANTED = `a.who = d.who and typeof(a.who) = typeof(d.who) and a.doc = d.doc`;
const TOGETHER = {
  joined: `join catboat_asking a on ${WANTED} group by d.who, d.doc`,
  "by who": `join catboat_asking a on ${WANTED} where d.who in (select who from catboat_asking) group by d.who, d.doc`,
};
type Way = "alone" | keyof typeof TOGETHER;
/** What asking has cost a doc each way, in ms, the latest counting most; by the parts asked. Each way together is tried
 * once, then the quickest is taken: one list shared by a thousand people is far quicker together (19 ms, and 42 s
 * alone), and a hundred lists of a thousand things each are quicker alone. Kept by a view's parts as they are, so a view
 * made again is measured again. */
const costs = new WeakMap<object, Map<string, Partial<Record<Way, number>>>>();

/** Some parts of a view for some open docs (`StoreHooks.ask`): each doc alone, or all of them at once. */
function askParts(db: Database, view: string, parts: Part[], which: number[], docs: { who: Who; doc: string }[]) {
  const found = new Map<string, Map<number, string>>();
  if (!which.length) return found;
  type Row = { part: number; who: Who; doc: string; things: string };
  // each question names its view first, for whoever reads what SQLite is asked
  const question = (rows: string) =>
    which
      .map((i, n) => {
        const { sql, sort } = parts[i]!;
        return `${n ? "" : `/* ${view} */ `}select ${i} part, d.who, d.doc,
          json_group_array(json_array(d.kind, d.key, json_quote('' || json(d.fields))${sort ? ", d.sort" : ""})) things
          from (${sql}) d ${rows}`;
      })
      .join(" union all ");
  const byParts = costs.get(parts) ?? costs.set(parts, new Map()).get(parts)!;
  const cost = byParts.get(which.join()) ?? byParts.set(which.join(), {}).get(which.join())!;
  const ways = Object.keys(TOGETHER) as (keyof typeof TOGETHER)[];
  const way: Way =
    docs.length < FEW
      ? "alone"
      : (ways.find((w) => cost[w] == null) ??
        (Object.keys(cost) as Way[]).reduce((a, b) => (cost[b]! < cost[a]! ? b : a)));
  const began = performance.now();
  if (way === "alone") {
    const alone = db.query<Row, [Who, string, string]>(question(`where d.who in (?1, ?2) and d.doc = ?3`));
    for (const { who, doc } of docs)
      found.set(docKey(who, doc), new Map(alone.all(...both(who), doc).map((r) => [r.part, r.things])));
  } else {
    db.run(`create temp table if not exists catboat_asking (who, doc, primary key (who, doc)) without rowid`);
    db.run(`delete from catboat_asking`);
    const want = db.query(`insert or ignore into catboat_asking values (?, ?)`);
    for (const { who, doc } of docs) for (const w of both(who)) want.run(w, doc);
    for (const r of db.query<Row, []>(question(TOGETHER[way])).all()) {
      const key = docKey(r.who, r.doc);
      (found.get(key) ?? found.set(key, new Map()).get(key)!).set(r.part, r.things);
    }
  }
  const ms = (performance.now() - began) / docs.length;
  cost[way] = cost[way] == null ? ms : (cost[way] * 2 + ms) / 3;
  return found;
}

/** Execute one doc write against `view` and return `total_changes()` delta. */
export function applyWrite(db: Database, view: string, me: Who, { doc, kind, key, fields, patch }: Write) {
  const keys = both(key ?? "");
  const at = `who in (?, ?) and doc = ? and kind = ? and key in (?, ?)`;
  const n = totalChanges(db);
  if (patch != null) {
    const row = db
      .query<{ fields: string | null }, [Who, Who, string, string, string | number, string]>(
        `select '' || json(fields) fields from ${view} where ${at} limit 1`,
      )
      .get(...both(me), doc, kind, ...keys);
    if (!row) return 0;
    const current = (row.fields ? (JSON.parse(row.fields) ?? {}) : {}) as Record<string, unknown>;
    const next = applyPatch(current, patch);
    if (deepEqual(next, current)) return 0;
    db.query(`update ${view} set fields = ? where ${at}`).run(JSON.stringify(next), ...both(me), doc, kind, ...keys);
    return totalChanges(db) - n;
  }
  const json = JSON.stringify(fields ?? {});
  if (key == null)
    db.query(`insert into ${view} (who, doc, kind, fields) values (?, ?, ?, ?)`).run(both(me)[0], doc, kind, json);
  else if (fields == null) db.query(`delete from ${view} where ${at}`).run(...both(me), doc, kind, ...keys);
  else
    db.query(`update ${view} set fields = json_patch(fields, ?) where ${at}`).run(
      json,
      ...both(me),
      doc,
      kind,
      ...keys,
    );
  return totalChanges(db) - n;
}

/** What an app does around a write, and records with it. */
type Hooks = { arounds: Around[]; recorders: Recorded[] };
const storeHooks = new WeakMap<SqliteDocStore, Hooks>();

/** Do a write (`apply` answers whether it wrote) with what is done around it, and what is recorded once it wrote. */
function hooked(db: Database, me: Who, msg: Write, { arounds, recorders }: Hooks, apply: () => boolean) {
  const step = () => {
    const done = recorders.map((f) => f(me, msg, db));
    if (apply()) for (const f of done) f?.();
  };
  // a transaction of its own only where something is recorded: in one, a trigger's `raise(rollback, …)` loses its words
  const run = () => (recorders.length && !db.inTransaction ? db.transaction(step)() : step());
  arounds.reduce<() => void>((inner, f) => () => f(me, msg, inner, db), run)();
}

/** Do a write again from inside one of the store's own hooks (`catboat/undo`), without that hook: it would hear itself. */
export function applyWithHooks(
  store: SqliteDocStore,
  db: Database,
  me: Who,
  msg: Write,
  skipAround?: Around,
  skipRecorder?: Recorded,
): number {
  const view = viewIn(db, msg.doc);
  if (!view) return 0;
  const { arounds, recorders } = storeHooks.get(store)!;
  let rows = 0;
  const others = {
    arounds: arounds.filter((f) => f !== skipAround),
    recorders: recorders.filter((f) => f !== skipRecorder),
  };
  hooked(db, me, msg, others, () => (rows = applyWrite(db, view, me, msg)) > 0);
  return rows;
}

/** One write through its doc's view. Only what the app itself refuses is answered so; anything else that fails is thrown. */
function executeWrite(db: Database, since: Touched, me: Who, msg: Write, its: Hooks): Outcome {
  const view = viewIn(db, msg.doc);
  since.drain();
  let wrote = false;
  const apply = () => {
    const rows = view ? applyWrite(db, view, me, msg) : 0;
    return (wrote = rows > 0 && since.written(rows).length > 0);
  };
  try {
    hooked(db, me, msg, view ? its : { ...its, recorders: [] }, apply);
  } catch (e) {
    // a view with no trigger for it can't be written so
    if (/^cannot modify doc_\w+ because it is a view$/.test((e as Error).message)) return { wrote: null };
    if (isAppRefusal(e)) return { no: refusal(e) };
    throw e;
  }
  // one that wrote nothing leaves what was written before it for whoever asks next
  return { wrote: wrote ? since.take() : null };
}

/** Do something else to the store, and answer it with what it wrote. */
function executeWork<T>(db: Database, since: Touched, work: (db: Database) => T) {
  since.drain();
  const before = totalChanges(db);
  const value = work(db);
  if (value != null && typeof (value as { then?: unknown }).then === "function")
    throw new Error("mutate() must be synchronous");
  const rows = totalChanges(db) - before;
  if (rows > 0) since.written(rows);
  return { value, wrote: since.take() };
}

function watchers() {
  const all = new Set<Watcher>();
  return {
    watch: (onChanged: Watcher) => {
      all.add(onChanged);
      return () => void all.delete(onChanged);
    },
    notify: (what: Invalidation, skip?: Watcher) => {
      if (!anything(what)) return;
      const names = what.whole || what.blind ? ["*"] : what.tables;
      for (const fn of [...all]) {
        if (!all.has(fn) || fn === skip) continue;
        void Promise.try(fn, names, what).catch((e: Error) => console.error("store watcher failed:", e.message));
      }
    },
  };
}

/** Stops a snapshot's commit where there is nothing to keep, and carries why. */
class Skip extends Error {
  constructor(readonly outcome: Outcome) {
    super();
  }
}

/** A store on SQLite in this process. */
export function sqliteDocStore(db: Database, { secret }: SqliteDocStoreOptions = {}): LocalDocStore {
  seals(db, secret);
  const since = touched(db);
  const { watch, notify } = watchers();
  const added: Hooks = { arounds: [], recorders: [] };
  const mutate = <T>(work: (db: Database) => T): Promise<T> =>
    Promise.try(() => {
      const { value, wrote } = db.transaction(() => executeWork(db, since, work))();
      notify(wrote);
      return value;
    });
  const store: LocalDocStore = {
    db,
    touched: since,
    auth: sqliteAuth(() => db, mutate, secret),
    watch,
    around: (f) => void added.arounds.push(f),
    recorded: (f) => void added.recorders.push(f),
    mutate,
  };
  storeHooks.set(store, added);
  const its: Pick<StoreHooks, "write" | "present"> = {
    present: (who, here) => markPresent(db, who, here),
    write(me, msg, skip, may) {
      if (may && !may()) throw new RevokedError();
      const out = executeWrite(db, since, me, msg, added);
      if ("wrote" in out && out.wrote) notify(out.wrote, skip);
      return out;
    },
  };
  const ask = asksOf(
    () => db,
    () => since,
    secret,
    its,
  );
  registerHooks(store, ask);
  return store;
}

const markPresent = (db: Database, who: Who, here: boolean) =>
  void db.run(
    here ? `insert or ignore into catboat_present (who) values (?)` : `delete from catboat_present where who = ?`,
    [who],
  );

/** A store on SQLite kept as a snapshot in object storage (`catboat/snapshot`). A write is made on a copy, the copy is
 * kept, and then it is the store: so `db` is another after each. One refused, or that changes nothing, uploads nothing. */
export function snapshotDocStore(snapshot: SnapshotStore, { secret }: SqliteDocStoreOptions = {}): SqliteDocStore {
  const { watch, notify } = watchers();
  const added: Hooks = { arounds: [], recorders: [] };
  const current = () => {
    seals(snapshot.db, secret);
    return snapshot.db;
  };
  /** Do something to the copy a commit is made from. */
  const commit = <T>(work: (db: Database, since: Touched) => T) =>
    snapshot.commit((copy) => {
      const { sealed } = seals(copy, secret);
      if (sealed && copy.query(`select 1 from sqlite_master where type = 'view' and name = 'link'`).get())
        enforceEncrypted(copy);
      return work(copy, touched(copy));
    });
  const mutate = async <T>(work: (db: Database) => T): Promise<T> => {
    const { value, wrote } = await commit((copy, since) => executeWork(copy, since, work));
    notify(wrote);
    return value;
  };
  const store: SqliteDocStore = {
    get db() {
      return current();
    },
    get fenced() {
      return snapshot.fenced;
    },
    auth: sqliteAuth(current, mutate, secret),
    watch,
    around: (f) => void added.arounds.push(f),
    recorded: (f) => void added.recorders.push(f),
    mutate,
  };
  storeHooks.set(store, added);
  const trackers = new WeakMap<Database, Touched>();
  const tracked = () => {
    const db = current();
    return trackers.get(db) ?? trackers.set(db, touched(db, false)).get(db)!;
  };
  const its: Pick<StoreHooks, "write" | "present"> = {
    present: (who, here) => store.mutate((db) => markPresent(db, who, here)),
    async write(me, msg, skip, may) {
      try {
        const out = await commit((copy, since) => {
          if (may && !may()) throw new RevokedError();
          const out = executeWrite(copy, since, me, msg, added);
          if ("no" in out || !out.wrote) throw new Skip(out);
          return { wrote: out.wrote };
        });
        notify(out.wrote, skip);
        return out;
      } catch (e) {
        if (e instanceof Skip) return e.outcome;
        throw e;
      }
    },
  };
  registerHooks(store, asksOf(current, tracked, secret, its));
  return store;
}
