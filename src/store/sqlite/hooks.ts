// What catboat asks of a store, answered by SQLite (`StoreHooks`). How a store on SQLite writes is its own to say, as one in memory
// or on disk differs from one kept as a snapshot.
//
// Every answer is a promise, because PostgreSQL's must be, but there is no `await` in any of these, so nothing can be written while
// one is worked out.
import type { Database } from "bun:sqlite";

import { type AskAgain, both, type StoreHooks, type Who } from "../store.ts";
import { askParts } from "./read/ask.ts";
import { DOC_VIEW, isThere, viewIn } from "./read/view.ts";
import { createLinks } from "./who/links.ts";
import type { ChangeTracker } from "./write/touched.ts";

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

  function askViewAgain({ view, docs, chooseParts, onParts, onWhole, onFailed }: AskAgain) {
    try {
      const parts = partsOf(view);
      const askWhole = onParts(parts, ask(view, chooseParts(parts), docs));
      if (askWhole.length) onWhole(parts, ask(view, [...parts.keys()], askWhole), askWhole);
    } catch (e) {
      onFailed(e as Error);
    }
  }

  return {
    ...writing,
    get presence() {
      return has("catboat_present");
    },
    links: createLinks(database, secret),
    partsOf: async (view) => partsOf(view),
    ask: async (view, which, docs) => ask(view, which, docs),
    askAgain: async (views) =>
      database().transaction(() => {
        for (const view of views) askViewAgain(view);
      })(),
    read: async (work) => work(undefined),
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
