// What can be asked of a store inside a write (`InWrite`), answered by SQLite, at once.
import type { Database } from "bun:sqlite";

import { type Hand, handSql, type InWrite, type Rows, runSync, type Step, type WriteHook } from "../../in-write.ts";
import { both, type Recorded, viewOf, type Who } from "../../store.ts";
import { has } from "../migrations.ts";
import { viewIn } from "../read/view.ts";
import { applyWrite } from "./write.ts";

const OF_KIND = `who in (?, ?) and doc = ? and kind = ?`;

/** Runs SQL that both databases can read. */
export const rowsIn =
  (on: Database): Rows =>
  <T>(sql: string, ...values: unknown[]) =>
    on.query(sql.replace(/\$(\d)/g, "?$1")).all(...(values as (string | number | null)[])) as T[];

export const sqliteInWrite = (on: Database): InWrite => ({
  rows: rowsIn(on),
  keyParam: (n) => `$${n}`,
  listParam: (n) => `(select value from json_each($${n}))`,
  keyValue: (key) => key,
  asWho: both,
  hasView: (doc) => viewIn(on, doc) != null,
  keysOf: (who, { doc, kind }) =>
    on
      .query<{ key: string | number }, [Who, string, string, string]>(
        `select distinct key from "${viewOf(doc)}" where ${OF_KIND}`,
      )
      .all(...both(who), doc, kind)
      .map((row) => row.key),
  thing: (who, { doc, kind, key }) =>
    on
      .query<{ fields: string | null }, [Who, string, string, string, string | number, string]>(
        `select '' || json(fields) fields from "${viewOf(doc)}" where ${OF_KIND} and key in (?, ?) limit 1`,
      )
      .get(...both(who), doc, kind, ...both(key)) ?? undefined,
  handOf: (who) => {
    // a store with no members has no such table
    if (!has(on, "asks")) return undefined;
    return on.query<Hand, [Who, string]>(handSql("in (?, ?)")).get(...both(who)) ?? undefined;
  },
  write: (who, write) => applyWrite(on, viewOf(write.doc), who, write) > 0,
  savepoint: (work) => on.transaction(() => runStep(on, work))(),
});

/** Run a step inside a write. */
export const runStep = <T>(on: Database, work: (t: InWrite) => Step<T>): T => runSync(work(sqliteInWrite(on)));

/** A hook as `store.recorded` takes one. */
export const recordedBy =
  (hook: WriteHook): Recorded =>
  (who, write, on) => {
    const after = runSync(hook(sqliteInWrite(on), who, write));
    return after && (() => runSync(after()));
  };
