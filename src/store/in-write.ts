// A store as it is inside one write, to what catboat keeps there: the trail (`trail.ts`), undo (`undo.ts`) and the record of
// files (`files.ts`). What each keeps is said once, as steps (`step.ts`), and each database answers here: SQLite at once,
// PostgreSQL later (`postgres-extras.ts`). SQL given to `rows` is read by both.
import type { Database } from "bun:sqlite";

import { has } from "./sqlite/migrations.ts";
import { viewIn } from "./sqlite/read/view.ts";
import { applyWrite } from "./sqlite/write/write.ts";
import { now, of, type Soon, type Step } from "./step.ts";
import { both, type Recorded, viewOf, type Who, type Write } from "./store.ts";

/** Things of a kind, in a doc; and one of them. */
export type Of = Pick<Write, "doc" | "kind">;
export type Thing = Of & { key: string | number };

/** Whose hand made a write: the member's, by name, and the agent's that acted for them. */
export type Hand = { by: number | null; by_name: string | null; via: string | null };

/** Runs some SQL, with what it is given as `$1`, `$2`…, and answers its rows. */
export type Rows = <T>(sql: string, ...given: unknown[]) => Soon<T[]>;

export type InWrite = {
  rows: Rows;
  /** How SQL has the thing's key it is given (as `kept` gives it), and the list of names (as JSON). */
  key: (n: number) => string;
  names: (n: number) => string;
  kept: (key: string | number | null) => unknown;
  /** Someone, both ways a row may have them, for `who in ($1, $2)`. */
  asWho: (me: Who) => [Who, Who];
  /** Whether a doc has a view; the keys of the things it says to someone; and one of them, its fields as JSON. */
  has: (doc: string) => Soon<boolean>;
  keys: (me: Who, of: Of) => Soon<(string | number)[]>;
  thing: (me: Who, thing: Thing) => Soon<{ fields: string | null } | undefined>;
  /** Whose hand someone's is; nobody's, if they are no member and no member's agent. */
  hand: (me: Who) => Soon<Hand | undefined>;
  /** Write to a doc, with nothing done around it or recorded: whether it changed anything. */
  write: (me: Who, w: Write) => Soon<boolean>;
  /** Do some of the write's work so that, if it fails, it alone is taken back. */
  within: <T>(work: (t: InWrite) => Step<T>) => Soon<T>;
};

/** What is kept with a write: asked before it is made, and what it answers, if anything, is done once it is. */
export type Keeping = (t: InWrite, me: Who, w: Write) => Step<void | (() => Step<void>)>;

/** The things a doc says to someone, by key: what is answered says which have been added since. */
export function* added(t: InWrite, me: Who, things: Of): Step<() => Step<(string | number)[]>> {
  const before = new Set((yield* of(t.keys(me, things))).map(String));
  return function* () {
    return (yield* of(t.keys(me, things))).filter((key) => !before.has(String(key)));
  };
}

/** Whose hand someone's is, of those `asks` says `whose`. */
export const handOf = (whose: string) => `select a.member as by, m.name as by_name, n.name as via from asks a
  join member m on m.id = a.member left join catboat_agent_name n on n.who = a.who where a.who ${whose} limit 1`;

const AT = `who in (?, ?) and doc = ? and kind = ?`;

/** Run SQL that both databases read, on SQLite. */
export const rowsIn =
  (on: Database): Rows =>
  <T>(sql: string, ...given: unknown[]) =>
    on.query(sql.replace(/\$(\d)/g, "?$1")).all(...(given as (string | number | null)[])) as T[];

/** Inside a write on SQLite. */
export const inSqlite = (on: Database): InWrite => ({
  rows: rowsIn(on),
  key: (n) => `$${n}`,
  names: (n) => `(select value from json_each($${n}))`,
  kept: (key) => key,
  asWho: both,
  has: (doc) => viewIn(on, doc) != null,
  keys: (me, { doc, kind }) =>
    on
      .query<{ key: string | number }, [Who, string, string, string]>(
        `select distinct key from "${viewOf(doc)}" where ${AT}`,
      )
      .all(...both(me), doc, kind)
      .map((r) => r.key),
  thing: (me, { doc, kind, key }) =>
    on
      .query<{ fields: string | null }, [Who, string, string, string, string | number, string]>(
        `select '' || json(fields) fields from "${viewOf(doc)}" where ${AT} and key in (?, ?) limit 1`,
      )
      .get(...both(me), doc, kind, ...both(key)) ?? undefined,
  // `catboat()` alone has no members
  hand: (me) =>
    has(on, "asks") ? (on.query<Hand, [Who, string]>(handOf("in (?, ?)")).get(...both(me)) ?? undefined) : undefined,
  write: (me, w) => applyWrite(on, viewOf(w.doc), me, w) > 0,
  within: (work) => on.transaction(() => now(work(inSqlite(on))))(),
});

/** What a store on SQLite is told to record, to keep it. */
export const keptOnSqlite =
  (keep: Keeping): Recorded =>
  (me, w, on) => {
    const after = now(keep(inSqlite(on), me, w));
    return after && (() => now(after()));
  };
