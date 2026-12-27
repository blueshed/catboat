// What catboat asks of a store on SQLite (`StoreHooks`): who a link is, a doc, which docs someone has, and what one holds.
import type { Database } from "bun:sqlite";

import { linkOpens, seals } from "../seal.ts";
import { ANYONE, both, type StoreHooks, type Who } from "../store.ts";
import { usesAccounts } from "./auth.ts";
import { askParts } from "./read/ask.ts";
import { DOC_VIEW, viewIn } from "./read/view.ts";
import type { Touched } from "./write/touched.ts";

/** Whose a link is, as it is kept. */
function whoIn(db: Database, kept: string, agent = false) {
  const found = db.query<{ who: Who }, [string, number, string]>(
    `select who from link where token = ? and (agent <> 0) = ? and who <> ?`,
  );
  return found.get(kept, agent ? 1 : 0, ANYONE)?.who ?? null;
}

/** What catboat asks of a store on SQLite; how it writes is its own. `database` is asked each time: a snapshot store has
 * another after each write. */
export function asksOf(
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
