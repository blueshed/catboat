// Audit trail: a record of who changed what, and by which hand, kept in the same transaction as each write.
// `trail(db, sql)` puts its table before the app's own SQL (so the app or an assembly can query `catboat_trail`
// directly) and its default read-only views (`auditors`, `trail`, `doc_trail`) after; `serve(s)` records every write
// that changes the store, and trims what is kept where `keep` says so.
//
//   const t = trail(db, sql);
//   const { s } = app(db, t.sql, { root });
//   t.serve(s);
import type { Database } from "bun:sqlite";

import { both, type Catboat, viewOf, type Who, type Write } from "./catboat.ts";
import { hourly } from "./hourly.ts";
import { dropViews, type SQL } from "./members.ts";
import { has, migrations } from "./migrations.ts";
import type { PatchOp } from "./patch.ts";
import type { SqliteDocStore } from "./store.ts";
import rules from "./trail.rules.sql" with { type: "text" };
import tables from "./trail.sql" with { type: "text" };

export type TrailOptions = {
  /** Max JSON bytes stored in `fields` before summarizing (default: 4096; `Infinity` for verbatim). */
  maxFields?: number;
  /** Transform or omit `fields` before storing: return `undefined` to keep the default, `null` to omit. */
  redact?: (w: Write) => object | null | undefined;
  /** Optional retention trim: keep at most `rows` entries and/or entries newer than `days`. Unset keeps all. */
  keep?: { rows?: number; days?: number };
  /** How many recent entries `doc_trail` serves (default: 200). */
  limit?: number;
};

/** Whose hand made a write: the member's, by name, and the agent's that acted for them. A guest's is nobody's. */
export type Hand = { by: number | null; by_name: string | null; via: string | null };
export const NOBODY: Hand = { by: null, by_name: null, via: null };

/** What a trail never keeps, by doc: a credential's value, which is said nowhere again, and what a member's cell holds,
 * which is theirs to share. That it was written is kept, and what it is called. */
const PRIVATE: Record<string, string[]> = { credentials: ["value"], cells: ["json", "formula"] };

/** What is said of an assembly, with its code by the names of its files: the code itself is in `catboat_assembly_code`. */
function codeNamed(said: object): object {
  const names = (code: unknown) => (code && typeof code === "object" ? Object.keys(code) : "[code]");
  if (!Array.isArray(said)) return "code" in said ? { ...said, code: names(said.code) } : said;
  return (said as PatchOp[]).map((op) => {
    if (!("value" in op)) return op;
    if (op.path === "") return { ...op, value: codeNamed(op.value as object) };
    if (op.path === "/code") return { ...op, value: names(op.value) };
    return op.path.startsWith("/code/") ? { ...op, value: "[code]" } : op;
  });
}

/** How what a write says is kept, once it is written: in full, or past `maxFields` bytes by its size and its names (a
 * patch, by how many ops it has). */
export function kept(w: Write, { maxFields = 4096, redact }: TrailOptions): string | null {
  const said = w.patch ?? w.fields;
  if (said == null) return null;
  // whatever `redact` says
  const hidden = PRIVATE[w.doc];
  if (hidden)
    return JSON.stringify(
      Array.isArray(said)
        ? { ops: said.length }
        : Object.fromEntries(Object.entries(said).filter(([name]) => !hidden.includes(name))),
    );
  const redacted = redact?.(w);
  if (redacted === null) return null;
  const body = redacted ?? (w.doc === "assemblies" && w.kind === "an-assembly" ? codeNamed(said) : said);
  const text = JSON.stringify(body);
  const bytes = Buffer.byteLength(text);
  if (bytes <= maxFields) return text;
  const what = Array.isArray(body) ? { ops: body.length } : { keys: Object.keys(body) };
  return JSON.stringify({ _truncated: true, bytes, ...what });
}

/** What a write does: what the trail calls it, and undo. */
export const doing = (w: Write) => (w.key == null ? "add" : w.fields == null && w.patch == null ? "remove" : "edit");

/** How many entries the `trail` doc shows. */
export function limitOf({ limit = 200 }: TrailOptions) {
  if (!Number.isInteger(limit) || limit < 1) throw new Error("trail limit is a whole number above zero");
  return limit;
}

/** Whether a write is a step of undo's: what it does is kept, as the write it is, and not that it was asked for. */
export const isStep = (w: Write) => w.doc === "undo" && w.kind === "the-undo";

/** The things a doc says to someone, by key: what is answered says which have been added since. */
export function added(on: Database, me: Who, { doc, kind }: Pick<Write, "doc" | "kind">) {
  const keys = () =>
    on
      .query<{ key: string | number }, [Who, string, string, string]>(
        `select distinct key from "${viewOf(doc)}" where who in (?, ?) and doc = ? and kind = ?`,
      )
      .all(...both(me), doc, kind)
      .map((r) => r.key);
  const before = new Set(keys().map(String));
  return () => keys().filter((key) => !before.has(String(key)));
}

/** Whose hand a write is, as it is now: what is kept of them stays as links are replaced and members leave. */
function handOf(on: Database, me: Who): Hand {
  // `catboat()` alone has no members
  if (!has(on, "asks")) return NOBODY;
  return (
    on
      .query<Hand, [Who, string]>(
        `select a.member by, m.name by_name, n.name via from asks a join member m on m.id = a.member
         left join catboat_agent_name n on n.who = a.who where a.who in (?, ?) limit 1`,
      )
      .get(...both(me)) ?? NOBODY
  );
}

/** Puts the audit trail around an app's SQL: `sql` to pass to `app(db, t.sql)`, and `serve(s)` to record writes and
 * trim what is past `keep`, at a start and every hour. */
export function trail(db: Database, sql: SQL = "", options: TrailOptions = {}) {
  const limit = limitOf(options);
  const step = migrations(db);
  // rename 0.3.x `trail_entry` to `catboat_trail` before ensuring the current table
  step("catboat's own trail table is catboat_trail", () => {
    if (!has(db, "trail_entry") || has(db, "catboat_trail")) return;
    dropViews(db);
    db.run(`drop index if exists trail_entry_doc; drop index if exists trail_entry_who;
      alter table trail_entry rename to catboat_trail`);
  });
  step("catboat's trail table", tables);
  // a store may have the first of them without the second, which came after
  step("catboat's trail limit table", tables);
  db.run(`insert into catboat_trail_limit (id, n) values (1, ?) on conflict (id) do update set n = excluded.n`, [
    limit,
  ]);

  return {
    /** The app's SQL with the trail's default views after it, as `app` / `members` takes it. */
    sql: (on: Database) => `${typeof sql === "string" ? sql : sql(on)}\n;\n${rules}`,
    serve(s: Catboat) {
      s.recorded((me, w, on) => {
        if (isStep(w)) return;
        const { by, by_name, via } = handOf(on, me);
        const put = (key: string | number | null) =>
          on.run(
            `insert into catboat_trail (who, by, by_name, via, op, doc, kind, key, fields) values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            [String(me), by, by_name, via, doing(w), w.doc, w.kind, key, kept(w, options)],
          );
        if (w.key != null) return () => put(w.key!);
        const since = added(on, me, w);
        return () => {
          const [key, ...others] = since();
          put(key == null || others.length ? null : key);
        };
      });
      const { keep } = options;
      if (keep)
        hourly(s, "sweeping the trail", () =>
          (s.store as SqliteDocStore).mutate((on) => {
            if (keep.days != null)
              on.run(`delete from catboat_trail where at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?)`, [
                `-${keep.days} days`,
              ]);
            if (keep.rows != null)
              on.run(
                `delete from catboat_trail where id not in (select id from catboat_trail order by id desc limit ?)`,
                [keep.rows],
              );
          }),
        );
    },
  };
}
