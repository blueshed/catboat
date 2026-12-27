// What catboat asks of a store on SQLite (`StoreHooks`): a doc, which docs someone has, and what one holds.
import type { Database } from "bun:sqlite";

import { both, type StoreHooks, type Who } from "../store.ts";
import { askParts } from "./read/ask.ts";
import { DOC_VIEW, isThere, viewIn } from "./read/view.ts";
import { linksOf } from "./who/links.ts";
import type { Touched } from "./write/touched.ts";

/** What catboat asks of a store on SQLite; how it writes is its own. Each is a promise, as PostgreSQL's is, and runs straight
 * through: with no `await` inside, nothing else is written while it asks. `database` is asked each time: a snapshot store has
 * another after each write. */
export function asksOf(
  database: () => Database,
  tracked: () => Touched,
  secret: string | undefined,
  its: Pick<StoreHooks, "write" | "present">,
): StoreHooks {
  const has = (name: string) => isThere(database(), name);
  const partsOf = (view: string) => (DOC_VIEW.test(view) ? tracked().parts(view) : []);
  const ask = (view: string, which: number[], docs: { who: Who; doc: string }[]) =>
    askParts(database(), view, partsOf(view), which, docs);
  return {
    ...its,
    get presence() {
      return has("catboat_present");
    },
    links: linksOf(database, secret),
    partsOf: async (view) => partsOf(view),
    ask: async (view, which, docs) => ask(view, which, docs),
    askAgain: async (views) =>
      database().transaction(() => {
        for (const its of views)
          try {
            const parts = partsOf(its.view);
            const rest = its.heard(parts, ask(its.view, its.parts(parts), its.docs));
            if (rest.length) its.heardWhole(parts, ask(its.view, [...parts.keys()], rest), rest);
          } catch (e) {
            its.failed(e as Error);
          }
      })(),
    read: async (work) => work(undefined),
    list: async (who) =>
      database()
        .query<{ doc: string }, [Who, Who]>(`select distinct doc from docs where who in (?, ?)`)
        .all(...both(who))
        .map((d) => d.doc),
    /** Whether a doc, as someone sees it, has a thing with this value in its fields: so a file is given to whoever sees
     * its name in a doc. */
    async holds(who, doc, value) {
      const view = viewIn(database(), doc);
      if (!view) return false;
      const found = database().query(
        `select 1 from ${view} d, json_tree(d.fields) f where d.who in (?, ?) and d.doc = ? and f.atom = ?`,
      );
      return found.get(...both(who), doc, value) != null;
    },
    /** The `name` said beside a value in the same fields (what a file is called); of several, the first by the alphabet. */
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
    hasAssembliesFor: async (who) =>
      has("doc_assemblies") &&
      has("asks") &&
      database()
        .query(`select 1 from asks where who in (?, ?)`)
        .get(...both(who)) != null,
  };
}
