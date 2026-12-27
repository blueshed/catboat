// A store on SQLite inside one write (`src/store/in-write.ts`): it answers at once.
import type { Database } from "bun:sqlite";

import { type Hand, handOf, type InWrite, type Keeping, now, type Rows, type Step } from "../../in-write.ts";
import { both, type Recorded, viewOf, type Who } from "../../store.ts";
import { has } from "../migrations.ts";
import { viewIn } from "../read/view.ts";
import { applyWrite } from "./write.ts";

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
  within: (work) => on.transaction(() => stepIn(on, work))(),
});

/** Take a step inside a write on SQLite, straight through. */
export const stepIn = <T>(on: Database, work: (t: InWrite) => Step<T>): T => now(work(inSqlite(on)));

/** What a store on SQLite is told to record, to keep it. */
export const keptOnSqlite =
  (keep: Keeping): Recorded =>
  (me, w, on) => {
    const after = now(keep(inSqlite(on), me, w));
    return after && (() => now(after()));
  };
