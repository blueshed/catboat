// The trail: a record of every write that changed something. It says who made it, by which agent if one did, and what it said, and is
// made in the same transaction as the write.
//
//   const t = trail(db, sql);
//   const { s } = app(db, t.sql, { root });
//   t.serve(s);
//
// The first member reads it as the doc `trail`. The app can say who else may, and can read the table `catboat_trail` in its own SQL.
import type { Database } from "bun:sqlite";

import { hourly } from "../../../runtime/feature.ts";
import type { Catboat } from "../../../runtime/loop.ts";
import { type Hand, type InWrite, type Step, trackAdded, waitFor } from "../../../store/in-write.ts";
import type { PatchOp } from "../../../store/patch.ts";
import { has, migrations, withoutViews } from "../../../store/sqlite/migrations.ts";
import { recordedBy, runStep } from "../../../store/sqlite/write/in-write.ts";
import { madeAround, type SQL, type SqliteDocStore, type Who } from "../../../store/store.ts";
import { type Write } from "../../../store/write.ts";
import { OWN_DOCS } from "../catboat-docs.ts";
import rules from "./trail.rules.sql" with { type: "text" };
import tables from "./trail.sql" with { type: "text" };

export type TrailOptions = {
  /** The most that is kept of what a write said, in bytes of JSON (default: 4096). Of a longer one, only the names of its fields are. */
  maxFields?: number;
  /** Changes what is kept of a write's fields. It answers what to keep, `null` to keep none of them, or `undefined` to keep them as
   * they are. */
  redact?: (w: Write) => object | null | undefined;
  /** Delete the oldest entries, every hour, to keep this many `rows`, or those of this many `days`. By default all are kept. */
  keep?: { rows?: number; days?: number };
  /** How many entries the doc `trail` shows (default: 200). */
  limit?: number;
};

const DAY = 86_400_000;
/** A guest is no member, and has no name. */
const GUEST: Hand = { by: null, by_name: null, via: null };

/** What a write does, as the trail says it: `add`, `edit` or `remove`. */
export const doing = (w: Write) => {
  if (w.key == null) return "add";
  return w.fields == null && w.patch == null ? "remove" : "edit";
};

/** How many entries the doc `trail` shows. */
export function limitOf({ limit = 200 }: TrailOptions) {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("trail limit is a whole number above zero");
  return limit;
}

/** What records each write, on either database. It is a `WriteHook`: it runs before the write, and answers what runs after. */
export const trailing = (options: TrailOptions) =>
  function* (t: InWrite, me: Who, w: Write): Step<void | (() => Step<void>)> {
    // an undo makes a write of its own, and that one is recorded
    if (w.doc === "undo" && w.kind === "the-undo") return undefined;
    // This is asked before the write, which may remove the member or their agent
    const { by, by_name, via } = (yield* waitFor(t.handOf(me))) ?? GUEST;
    function* record(key: string | number | null): Step<void> {
      yield* waitFor(
        t.rows(
          `insert into catboat_trail (who, by, by_name, via, op, doc, kind, key, fields)
           values ($1, $2, $3, $4, $5, $6, $7, ${t.keyParam(8)}, $9)`,
          ...[String(me), by, by_name, via, doing(w), w.doc, w.kind, t.keyValue(key), fieldsToKeep(w, options)],
        ),
      );
    }
    if (w.key != null) return () => record(w.key!);
    const added = yield* trackAdded(t, me, w);
    return function* () {
      const [key, ...others] = yield* added();
      yield* record(key == null || others.length ? null : key);
    };
  };

/** What is kept of what a write said, as JSON. */
function fieldsToKeep(w: Write, { maxFields = 4096, redact }: TrailOptions): string | null {
  const said = w.patch ?? w.fields;
  if (said == null) return null;
  // what is private in catboat's own docs isn't recorded, whatever `redact` says
  const hidden = OWN_DOCS[w.doc]?.hidden;
  if (hidden) return JSON.stringify(withoutFields(said, hidden));

  const redacted = redact?.(w);
  if (redacted === null) return null;
  const isAssembly = w.doc === "assemblies" && w.kind === "an-assembly";
  const kept = redacted ?? (isAssembly ? withoutCode(said) : said);
  const json = JSON.stringify(kept);
  const bytes = Buffer.byteLength(json);
  if (bytes <= maxFields) return json;
  const outline = Array.isArray(kept) ? { ops: kept.length } : { keys: Object.keys(kept) };
  return JSON.stringify({ _truncated: true, bytes, ...outline });
}

/** The fields that aren't `hidden`. A patch could have a hidden value in any of its steps, so only their number is kept. */
const withoutFields = (said: object, hidden: string[]) =>
  Array.isArray(said)
    ? { ops: said.length }
    : Object.fromEntries(Object.entries(said).filter(([name]) => !hidden.includes(name)));

/** What was said of an assembly, with the names of its files in place of its code, which is kept already
 * (`catboat_assembly_code`). */
function withoutCode(said: object): object {
  const namesIn = (code: unknown) => (code && typeof code === "object" ? Object.keys(code) : "[code]");
  if (!Array.isArray(said)) return "code" in said ? { ...said, code: namesIn(said.code) } : said;
  return (said as PatchOp[]).map((op) => {
    if (!("value" in op)) return op;
    if (op.path === "") return { ...op, value: withoutCode(op.value as object) };
    if (op.path === "/code") return { ...op, value: namesIn(op.value) };
    return op.path.startsWith("/code/") ? { ...op, value: "[code]" } : op;
  });
}

/** Delete the entries that `keep` doesn't keep, now and every hour. `commit` does some work in a transaction of its own. */
export function trimming(
  s: Catboat,
  { keep }: TrailOptions,
  commit: (work: (t: InWrite) => Step<void>) => Promise<unknown>,
) {
  if (!keep) return;
  const { rows, days } = keep;
  hourly(s, "sweeping the trail", () =>
    commit(function* (t) {
      if (days != null) {
        const oldest = new Date(Date.now() - days * DAY).toISOString().replace(/\.\d+Z$/, "Z");
        yield* waitFor(t.rows(`delete from catboat_trail where at < $1`, oldest));
      }
      if (rows != null) {
        const newest = `select id from catboat_trail order by id desc limit $1`;
        yield* waitFor(t.rows(`delete from catboat_trail where id not in (${newest})`, rows));
      }
    }),
  );
}

/** Put the trail around an app's SQL. Give `sql` to `app()` in its place, and call `serve(s)` before the app is served. */
export function trail(db: Database, sql: SQL = "", options: TrailOptions = {}) {
  const limit = limitOf(options);
  const runOnce = migrations(db);
  runOnce("catboat's own trail table is catboat_trail", () => {
    // the name it had before 0.4.0
    if (!has(db, "trail_entry") || has(db, "catboat_trail")) return;
    withoutViews(db, () => {
      db.run(`drop index if exists trail_entry_doc; drop index if exists trail_entry_who;
        alter table trail_entry rename to catboat_trail`);
    });
  });
  runOnce("catboat's trail table", tables);
  // the same SQL again, for a store that ran it before it had the table of the limit
  runOnce("catboat's trail limit table", tables);
  db.run(`insert into catboat_trail_limit (id, n) values (1, ?) on conflict (id) do update set n = excluded.n`, [
    limit,
  ]);

  return {
    sql: madeAround(sql, (on: Database) => `${typeof sql === "string" ? sql : sql(on)}\n;\n${rules}`),
    serve(s: Catboat) {
      s.recorded(recordedBy(trailing(options)));
      trimming(s, options, (work) => (s.store as SqliteDocStore).mutate((on) => runStep(on, work)));
    },
  };
}
