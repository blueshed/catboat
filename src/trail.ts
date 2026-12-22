// Audit trail: a record of who changed what, and by which hand, kept in the same transaction as each write.
// `trail(db, sql)` puts its table before the app's own SQL (so the app or an assembly can query `catboat_trail`
// directly) and its default read-only views (`auditors`, `trail`, `doc_trail`) after; `serve(s)` records every write
// that changes the store and runs any configured retention sweep.
//
//   const t = trail(db, sql);
//   const { s } = app(db, t.sql, { root });
//   t.serve(s);
import type { Database } from "bun:sqlite";

import { both, type Catboat, viewOf, type Who, type Write } from "./catboat.ts";
import { forward, has } from "./forward.ts";
import { dropViews, type SQL } from "./members.ts";
import { FencedError } from "./snapshot.ts";
import { remade } from "./sql.ts";
import { isLocalDocStore, type SqliteDocStore } from "./store.ts";
import rules from "./trail.rules.sql" with { type: "text" };
import tables from "./trail.sql" with { type: "text" };

const HOUR = 60 * 60_000;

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

type Hand = { by: number | null; by_name: string | null; via: string | null };

/** What a trail never keeps, by doc: a credential's value, which is said nowhere again, and what a member's cell holds,
 * which is theirs to share. That it was written is kept, and what it is called. */
const PRIVATE: Record<string, string[]> = { credentials: ["value"], cells: ["json", "formula"] };

/** How a write's `fields` are kept: an assembly's `code` is summarized as its file names (or `"[code]"` for individual
 * file patch ops; the code itself is already in `catboat_assembly_code`), and anything past `maxFields` bytes is kept
 * by its size and keys (or op count for patch arrays). */
export function kept(w: Write, maxFields: number, redact?: (w: Write) => object | null | undefined): string | null {
  const raw = w.patch ?? w.fields;
  if (raw == null) return null;
  // whatever `redact` says
  const hidden = PRIVATE[w.doc];
  if (hidden)
    return JSON.stringify(
      Array.isArray(raw)
        ? { ops: raw.length }
        : Object.fromEntries(Object.entries(raw).filter(([name]) => !hidden.includes(name))),
    );
  const given = redact ? redact(w) : undefined;
  if (given === null) return null;
  let body: object = given ?? raw;
  const summarizeCode = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? Object.keys(v) : "[code]");
  const isAssembly = given === undefined && w.doc === "assemblies" && w.kind === "an-assembly";
  if (isAssembly && Array.isArray(body)) {
    body = body.map((op) => {
      const step = op as { path: string; value?: unknown };
      if (!("value" in step)) return step;
      if (step.path === "" && step.value && typeof step.value === "object" && !Array.isArray(step.value)) {
        const obj = step.value as Record<string, unknown>;
        return "code" in obj ? { ...step, value: { ...obj, code: summarizeCode(obj.code) } } : step;
      }
      if (step.path === "/code") return { ...step, value: summarizeCode(step.value) };
      if (step.path.startsWith("/code/")) return { ...step, value: "[code]" };
      return step;
    });
  } else if (isAssembly && "code" in body) {
    body = { ...body, code: summarizeCode(body.code) };
  }
  const text = JSON.stringify(body);
  const bytes = Buffer.byteLength(text);
  if (bytes > maxFields)
    return Array.isArray(body)
      ? JSON.stringify({ _truncated: true, bytes, ops: body.length })
      : JSON.stringify({ _truncated: true, bytes, keys: Object.keys(body) });
  return text;
}

/** Puts the audit trail around an app's SQL: `sql` to pass to `app(db, t.sql)`, `serve(s)` to record writes, and
 * `sweep()` to trim old entries when `keep` is set. */
export function trail(db: Database, sql: SQL = "", options: TrailOptions = {}) {
  const { maxFields = 4096, redact, keep, limit = 200 } = options;
  if (!Number.isInteger(limit) || limit < 1) throw new Error("trail limit is a whole number above zero");

  const step = forward(db);
  // rename 0.3.x `trail_entry` to `catboat_trail` before ensuring the current table
  step("catboat's own trail table is catboat_trail", () => {
    if (!has(db, "trail_entry") || has(db, "catboat_trail")) return;
    dropViews(db);
    db.run(`drop index if exists trail_entry_doc; drop index if exists trail_entry_who;
      alter table trail_entry rename to catboat_trail`);
  });
  step("catboat's trail table", () => {
    db.run(tables);
  });
  step("catboat's trail limit table", () => {
    db.run(tables);
  });
  db.run(`insert into catboat_trail_limit (id, n) values (1, ?) on conflict (id) do update set n = excluded.n`, [
    limit,
  ]);

  let server: Catboat | undefined;

  /** Whose hand made a write, snapshotted before the write runs so history survives link rotation and removal. */
  function hand(me: Who, on: Database): Hand {
    const keys = both(me);
    const hasAgents = on
      .query(`select 1 from sqlite_master where type in ('table', 'view') and name = 'catboat_agent_name'`)
      .get();
    const via = hasAgents
      ? (on
          .query<{ name: string }, [Who, string]>(`select name from catboat_agent_name where who in (?1, ?2) limit 1`)
          .get(...keys)?.name ?? null)
      : null;
    const hasAsks = on.query(`select 1 from sqlite_master where type in ('table', 'view') and name = 'asks'`).get();
    if (hasAsks) {
      const m = on
        .query<{ by: number; by_name: string }, [Who, string]>(
          `select a.member by, m.name by_name from asks a join member m on m.id = a.member where a.who in (?1, ?2) limit 1`,
        )
        .get(...keys);
      if (m) return { ...m, via };
    }
    return { by: null, by_name: null, via };
  }

  /** Trim entries past `keep.days` or `keep.rows` on `on`. */
  function trim(on: Database) {
    if (!keep) return 0;
    let removed = 0;
    if (keep.days != null)
      removed += on.run(`delete from catboat_trail where at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?)`, [
        `-${keep.days} days`,
      ]).changes;
    if (keep.rows != null)
      removed += on.run(
        `delete from catboat_trail where id not in (select id from catboat_trail order by id desc limit ?)`,
        [keep.rows],
      ).changes;
    return removed;
  }

  /** Trim entries past `keep.days` or `keep.rows`, and tell any open `trail` docs if rows went. */
  function sweep() {
    if (server && !isLocalDocStore(server.store)) throw new Error("use sweepAsync() on an async store");
    const removed = trim(db);
    if (removed > 0) server?.changed();
    return removed;
  }

  /** Async trim for `SnapshotStore` (and local SQLite), committing through `s.store.mutate()` before notifying. */
  async function sweepAsync() {
    if (!keep || !server || server.unavailable()) return 0;
    if (isLocalDocStore(server.store)) return sweep();
    return (server.store as SqliteDocStore).mutate((on) => trim(on) as never);
  }

  const composed = (on: Database) => {
    const body = typeof sql === "string" ? sql : sql(on);
    return `${remade(body)}\n;\n${remade(rules, "trail.rules.sql")}`;
  };

  return {
    /** The app's SQL with the trail's default views after it, as `app` / `members` takes it. */
    sql: composed,
    sweep,
    sweepAsync,
    /** Record every committed write on `s` in the same transaction, and start the retention sweep if `keep` is set. */
    serve(s: Catboat) {
      server = s;
      // Cache prepared statements per `Database` handle so local writes stay fast and staging copies never touch `db`.
      type KeyQuery = ReturnType<typeof db.query<{ key: string | number }, [Who, string, string, string]>>;
      type Queries = {
        put: ReturnType<typeof db.query>;
        keys: Map<string, KeyQuery>;
      };
      const byDb = new WeakMap<Database, Queries>();
      const queriesOn = (on: Database): Queries => {
        let entry = byDb.get(on);
        if (!entry) {
          entry = {
            put: on.query(
              `insert into catboat_trail (who, by, by_name, via, op, doc, kind, key, fields) values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
            ),
            keys: new Map(),
          };
          byDb.set(on, entry);
        }
        return entry;
      };
      const keysFor = (on: Database, doc: string) => {
        const entry = queriesOn(on);
        const view = viewOf(doc);
        let q = entry.keys.get(view);
        if (!q) {
          q = on.query<{ key: string | number }, [Who, string, string, string]>(
            `select key from "${view}" where who in (?, ?) and doc = ? and kind = ?`,
          );
          entry.keys.set(view, q);
        }
        return q;
      };
      s.recorded((me, w, on) => {
        if (w.doc === "undo" && w.kind === "the-undo") return;
        const who = hand(me, on);
        const put = queriesOn(on).put;
        const key = w.key;
        const op = key == null ? "add" : w.fields == null && w.patch == null ? "remove" : "edit";
        const fields = kept(w, maxFields, redact);
        if (key != null) return () => put.run(String(me), who.by, who.by_name, who.via, op, w.doc, w.kind, key, fields);
        const ask = keysFor(on, w.doc);
        const meBoth = both(me);
        const before = new Set(ask.all(...meBoth, w.doc, w.kind).map((r) => String(r.key)));
        return () => {
          const added = new Map<string, string | number>();
          for (const r of ask.all(...meBoth, w.doc, w.kind)) {
            const k = String(r.key);
            if (!before.has(k)) added.set(k, r.key);
          }
          const found = added.size === 1 ? added.values().next().value! : null;
          put.run(String(me), who.by, who.by_name, who.via, op, w.doc, w.kind, found, fields);
        };
      });
      if (keep) {
        let activeSweep: Promise<unknown> | undefined;
        const runSweep = () => {
          if (isLocalDocStore(s.store)) void sweep();
          else
            activeSweep = sweepAsync()
              .catch((e) => {
                if (!(e instanceof FencedError)) console.error("sweeping the trail failed, to be tried again:", e);
              })
              .finally(() => (activeSweep = undefined));
        };
        runSweep();
        const timer = setInterval(runSweep, HOUR);
        timer.unref();
        s.onStop(async () => {
          clearInterval(timer);
          await activeSweep;
        });
      }
    },
  };
}
