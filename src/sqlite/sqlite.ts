// A store on SQLite in this process, on disk or in memory. A doc is read through its view (`ask.ts`) and written through the view's
// triggers (`write.ts`).
import { Database } from "bun:sqlite";

import { runSync } from "../core/in-write.ts";
import { both, type LocalDocStore, type Moment, registerHooks, type StoreHooks, type Who } from "../core/store.ts";
import { sqliteAuth } from "./accounts.ts";
import { askParts, DOC_VIEW, isThere, viewIn } from "./ask.ts";
import { createLinks } from "./links.ts";
import { seals } from "./seal.ts";
import { type ChangeTracker, trackChanges } from "./touched.ts";
import {
  type AppHooks,
  appHooksOf,
  checkStillAllowed,
  createWatchers,
  executeWork,
  executeWrite,
  markPresent,
  sayKept,
} from "./write.ts";

// one write, with telling the docs it changed, is more than Bun's 20 statements: with room for all, none is prepared again
Database.MAX_QUERY_CACHE_SIZE = 200;

export type SqliteDocStoreOptions = {
  /** The secret that links are encrypted with in the store (`catboat/seal`). */
  secret?: string;
};

export function sqliteDocStore(db: Database, { secret }: SqliteDocStoreOptions = {}): LocalDocStore {
  seals(db, secret);
  const tracker = trackChanges(db);
  const { watch, notify } = createWatchers();
  const appHooks: AppHooks = { arounds: [], recorders: [] };

  const mutate = <T>(work: (db: Database) => T): Promise<T> =>
    Promise.try(() => {
      // it holds the write lock from the start, or it would fail where another connection writes once it has read something
      const done = db.transaction(() => executeWork(db, tracker, work)).immediate();
      notify(done.wrote);
      return done.value;
    });

  const store: LocalDocStore = {
    db,
    touched: tracker,
    auth: sqliteAuth(() => db, mutate, secret),
    watch,
    around: (f) => void appHooks.arounds.push(f),
    recorded: (f) => void appHooks.recorders.push(f),
    mutate,
  };
  const writing: Pick<StoreHooks, "write" | "present"> = {
    present: async (who, isHere) => markPresent(db, who, isHere),
    // there is no `await` in this, so nobody's link can change between asking who is writing and writing
    async write(me, write, skip, writer) {
      checkStillAllowed(writer, me);
      const outcome = executeWrite(db, tracker, me, write, appHooks, writer);
      if ("wrote" in outcome && outcome.wrote) {
        sayKept(writer);
        notify(outcome.wrote, skip);
      } else if (appHooks.arounds.length) notify(tracker.takeChanges()); // a hook may have written, though the write changed nothing
      return outcome;
    },
  };
  appHooksOf.set(store, appHooks);
  registerHooks(
    store,
    createHooks(
      () => db,
      () => tracker,
      secret,
      writing,
    ),
  );
  return store;
}

// What catboat asks of a store, answered by SQLite (`StoreHooks`). How a store on SQLite writes is its own to say, as one in memory
// or on disk differs from one kept as a snapshot.
//
// Every answer is a promise, because PostgreSQL's must be, but there is no `await` in any of these, so nothing can be written while
// one is worked out.

/** `database` and `tracker` are asked for each time, as a snapshot store has another after each write. */
export function createHooks(
  database: () => Database,
  tracker: () => ChangeTracker,
  secret: string | undefined,
  writing: Pick<StoreHooks, "write" | "present">,
): StoreHooks {
  const has = (name: string) => isThere(database(), name);
  const partsOf = (view: string) => (DOC_VIEW.test(view) ? tracker().parts(view) : []);
  const ask = (view: string, which: number[], docs: { who: Who; doc: string }[]) =>
    askParts(database(), view, partsOf(view), which, docs);

  const now: Moment = {
    get at() {
      return tracker().at();
    },
    isStill: (parts, at) => tracker().isStill(parts, at),
    partsOf,
    ask,
    apart: (work) => runSync(work(now)),
  };

  return {
    ...writing,
    get presence() {
      return has("catboat_present");
    },
    links: createLinks(database, secret),
    partsOf: async (view) => partsOf(view),
    ask: async (view, which, docs) => ask(view, which, docs),
    atOneMoment: async (work, then) => then(database().transaction(() => runSync(work(now)))()),
    list: async (who) =>
      database()
        .query<{ doc: string }, [Who, Who]>(`select distinct doc from docs where who in (?, ?)`)
        .all(...both(who))
        .map((row) => row.doc),
    async holds(who, doc, value) {
      const view = viewIn(database(), doc);
      if (!view) return false;
      const found = database().query(
        `select 1 from ${view} d, json_tree(d.fields) f where d.who in (?, ?) and d.doc = ? and f.atom = ?`,
      );
      return found.get(...both(who), doc, value) != null;
    },
    async called(who, doc, value) {
      const view = viewIn(database(), doc);
      if (!view) return null;
      const found = database().query<{ name: string | null }, [Who, Who, string, string]>(
        `select min((select nullif(trim(n.atom), '') from json_tree(d.fields) n
            where n.parent = f.parent and n.key = 'name')) name
          from ${view} d, json_tree(d.fields) f where d.who in (?, ?) and d.doc = ? and f.atom = ?`,
      );
      return found.get(...both(who), doc, value)!.name;
    },
    hasView: async (doc) => viewIn(database(), doc) != null,
    hasAssembliesFor: async (who) => {
      if (!has("doc_assemblies") || !has("asks")) return false;
      const asks = database().query(`select 1 from asks where who in (?, ?)`);
      return asks.get(...both(who)) != null;
    },
  };
}
