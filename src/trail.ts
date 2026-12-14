// Audit trail: a record of who changed what, and by which hand, kept in the same transaction as each write.
// `trail(db, sql)` puts its table before the app's own SQL (so the app or an assembly can query `trail_entry`
// directly) and its default read-only views (`auditors`, `trail`, `doc_trail`) after; `serve(s)` records every write
// that changes the store and runs any configured retention sweep.
//
//   const t = trail(db, sql);
//   const { s } = app(db, t.sql, { root });
//   t.serve(s);
import type { Database } from "bun:sqlite";

import { both, type Catboat, viewOf, type Who, type Write } from "./catboat.ts";
import type { SQL } from "./members.ts";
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

/** How a write's `fields` are kept: an assembly's `code` is summarized as its file names (the code itself is already
 * in `assembly_code`), and anything past `maxFields` bytes is kept by its size and keys. */
function kept(w: Write, maxFields: number, redact?: (w: Write) => object | null | undefined): string | null {
  if (w.fields == null) return null;
  const given = redact ? redact(w) : undefined;
  if (given === null) return null;
  let body: object = given ?? w.fields;
  if (
    given === undefined &&
    w.doc === "assemblies" &&
    w.kind === "an-assembly" &&
    "code" in body &&
    body.code &&
    typeof body.code === "object" &&
    !Array.isArray(body.code)
  )
    body = { ...body, code: Object.keys(body.code) };
  const text = JSON.stringify(body);
  const bytes = Buffer.byteLength(text);
  if (bytes > maxFields) return JSON.stringify({ _truncated: true, bytes, keys: Object.keys(body) });
  return text;
}

/** Puts the audit trail around an app's SQL: `sql` to pass to `app(db, t.sql)`, `serve(s)` to record writes, and
 * `sweep()` to trim old entries when `keep` is set. */
export function trail(db: Database, sql: SQL = "", options: TrailOptions = {}) {
  const { maxFields = 4096, redact, keep, limit = 200 } = options;
  if (!Number.isInteger(limit) || limit < 1) throw new Error("trail limit is a whole number above zero");
  const own = typeof sql === "string" ? () => sql : sql;
  const views = rules.replace("limit 200", `limit ${limit}`);

  // ensure the table exists even when `trail` is used directly without `members`/`app`
  db.run(tables);

  let server: Catboat | undefined;

  /** Whose hand made a write, snapshotted before the write runs so history survives link rotation and removal. */
  function hand(me: Who): Hand {
    const keys = both(me);
    const hasAsks = db.query(`select 1 from sqlite_master where type in ('table', 'view') and name = 'asks'`).get();
    if (hasAsks) {
      const m = db
        .query<{ by: number; by_name: string; via: string | null }, [Who, string]>(
          `select a.member by, m.name by_name,
             (select label from link where who in (?1, ?2) and label is not null limit 1) via
           from asks a join member m on m.id = a.member where a.who in (?1, ?2) limit 1`,
        )
        .get(...keys);
      if (m) return m;
    }
    const via =
      db
        .query<{ label: string }, [Who, string]>(
          `select label from link where who in (?1, ?2) and label is not null limit 1`,
        )
        .get(...keys)?.label ?? null;
    return { by: null, by_name: null, via };
  }

  /** Trim entries past `keep.days` or `keep.rows`, and tell any open `trail` docs if rows went. */
  function sweep() {
    if (!keep) return 0;
    let removed = 0;
    if (keep.days != null)
      removed += db.run(`delete from trail_entry where at < strftime('%Y-%m-%dT%H:%M:%SZ', 'now', ?)`, [
        `-${keep.days} days`,
      ]).changes;
    if (keep.rows != null)
      removed += db.run(
        `delete from trail_entry where id not in (select id from trail_entry order by id desc limit ?)`,
        [keep.rows],
      ).changes;
    if (removed > 0) server?.changed();
    return removed;
  }

  return {
    /** The app's SQL with the trail's table before it and default views after it, as `app` / `members` takes it. */
    sql: (on: Database) => `${tables}\n${own(on)}\n;\n${views}`,
    sweep,
    /** Record every committed write on `s` in the same transaction, and start the retention sweep if `keep` is set. */
    serve(s: Catboat) {
      server = s;
      const put = db.query(
        `insert into trail_entry (who, by, by_name, via, op, doc, kind, key, fields) values (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      );
      // one prepared query per doc view to learn an add's key by what newly appears to the writer
      type KeyQuery = ReturnType<typeof db.query<{ key: string | number }, [Who, string, string, string]>>;
      const keyQueries = new Map<string, KeyQuery>();
      const keysFor = (doc: string) => {
        const view = viewOf(doc);
        let q = keyQueries.get(view);
        if (!q) {
          q = db.query<{ key: string | number }, [Who, string, string, string]>(
            `select key from "${view}" where who in (?, ?) and doc = ? and kind = ?`,
          );
          keyQueries.set(view, q);
        }
        return q;
      };
      s.recorded((me, w) => {
        const who = hand(me);
        const key = w.key;
        const op = key == null ? "add" : w.fields == null ? "remove" : "edit";
        const fields = kept(w, maxFields, redact);
        if (key != null) return () => put.run(String(me), who.by, who.by_name, who.via, op, w.doc, w.kind, key, fields);
        const ask = keysFor(w.doc);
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
        sweep();
        setInterval(sweep, HOUR).unref();
      }
    },
  };
}
