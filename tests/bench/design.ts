// The delta of docs/12/design.md, built for the bench alone, beside a store with no catboat on it: each doc view
// split at its top-level `union all`, each branch's tables from SQLite's `explain`, and after a write only the
// branches that read a table it changed asked again, for everyone who has one of the view's docs open, and kept as a
// hash per thing. Asked two ways: all at once, joined to a temp table `asking (who, doc)`; or one open doc at a time.
// `oracle` asks every open doc whole, as today's catboat does, and says where what is kept differs from it.
import type { Database } from "bun:sqlite";

import type { Who, Write } from "catboat";

/** A view's SQL after its `as`, cut at each top-level `union all`; one piece (and why) where that isn't safe. */
export function split(sql: string): { branches: string[]; whole?: string } {
  const words: { word: string; at: number; end: number }[] = [];
  let depth = 0;
  let body = -1;
  for (let i = 0; i < sql.length;) {
    const c = sql[i]!;
    if (c === "'" || c === '"' || c === "`" || c === "[") {
      const close = c === "[" ? "]" : c;
      i = sql.indexOf(close, i + 1);
      // a quote doubled is one quote inside, and the string goes on
      while (i >= 0 && close !== "]" && sql[i + 1] === close) i = sql.indexOf(close, i + 2);
      i = i < 0 ? sql.length : i + 1;
    } else if (sql.startsWith("--", i)) i = (sql.indexOf("\n", i) + 1 || sql.length + 1) - 1;
    else if (sql.startsWith("/*", i)) i = sql.indexOf("*/", i) < 0 ? sql.length : sql.indexOf("*/", i) + 2;
    else if (c === "(") (depth++, i++);
    else if (c === ")") (depth--, i++);
    else if (/[A-Za-z_]/.test(c)) {
      const word = /^[A-Za-z_][A-Za-z0-9_]*/.exec(sql.slice(i))![0];
      if (depth === 0) {
        if (body < 0 && word.toLowerCase() === "as") body = i + word.length;
        else if (body >= 0) words.push({ word: word.toLowerCase(), at: i, end: i + word.length });
      }
      i += word.length;
    } else i++;
  }
  const text = sql.slice(body);
  const cuts: [number, number][] = [];
  for (let w = 0; w < words.length; w++) {
    const { word, at } = words[w]!;
    if (word === "with" && w === 0) return { branches: [text], whole: "a with before it" };
    if (word === "intersect" || word === "except") return { branches: [text], whole: word };
    if (word === "union") {
      if (words[w + 1]?.word !== "all") return { branches: [text], whole: "a union, not union all" };
      cuts.push([at - body, words[w + 1]!.end - body]);
    }
    if ((word === "order" || word === "limit") && cuts.length) return { branches: [text], whole: `an outer ${word}` };
  }
  const branches: string[] = [];
  let from = 0;
  for (const [at, end] of cuts) (branches.push(text.slice(from, at)), (from = end));
  branches.push(text.slice(from));
  return { branches };
}

/** The `main` tables one query reads, by SQLite's plan of it, and whether it reads the clock; null tables if it
 * reads a virtual one (then every write may change it). */
export function reads(db: Database, sql: string) {
  const roots = new Map(
    db
      .query<{ rootpage: number; tbl_name: string }, []>(`select rootpage, tbl_name from sqlite_master where rootpage`)
      .all()
      .map((r) => [r.rootpage, r.tbl_name]),
  );
  const ops = db.query<{ opcode: string; p2: number; p3: number; p4: string | null }, []>(`explain ${sql}`).all();
  const tables = new Set<string>();
  let virtual = false;
  for (const o of ops) {
    if (o.opcode === "VOpen") virtual = true;
    if ((o.opcode === "OpenRead" || o.opcode === "ReopenIdx") && o.p3 === 0) {
      const t = roots.get(o.p2);
      if (t) tables.add(t);
    }
  }
  const clock =
    ops.some((o) => /Function/.test(o.opcode) && /^current_(time|date|timestamp)\(/.test(o.p4 ?? "")) ||
    ops.some((o) => o.opcode === "String8" && o.p4?.toLowerCase() === "now");
  return { tables: virtual ? null : tables, clock };
}

const COLUMNS = "who, doc, kind, key, fields";
const asBranch = (branch: string) => `with b (${COLUMNS}) as (${branch}) select ${COLUMNS} from b`;
const pair = (who: Who, doc: string) => `${typeof who}:${who}\u0000${doc}`;
const thing = (kind: string, key: unknown) => `${kind}\u0000${key}`;
const hash = (fields: string | null) => BigInt(Bun.hash(fields ?? "null"));

type Branch = { sql: string; tables: Set<string> | null; clock: boolean; plan: string };
export type View = { name: string; branches: Branch[]; whole?: string };
type Row = { who: Who; doc: string; kind: string; key: unknown; fields: string | null };

export function design(db: Database, mode: "together" | "each" | "whole") {
  // what a write changed: a temp trigger on each main table notes its name
  db.run(`create temp table if not exists dirty (name text primary key) without rowid`);
  for (const { name } of db
    .query<{ name: string }, []>(
      `select name from pragma_table_list where schema = 'main' and type = 'table' and name not like 'sqlite_%'`,
    )
    .all())
    for (const op of ["insert", "update", "delete"])
      db.run(
        `create temp trigger if not exists "dirty ${name} ${op}" after ${op} on main."${name}" begin insert or ignore into dirty values ('${name}'); end`,
      );
  db.run(`create temp table if not exists asking (who, doc, primary key (who, doc)) without rowid`);

  const views = new Map<string, View>();
  for (const { name, sql } of db
    .query<{ name: string; sql: string }, []>(
      `select name, sql from sqlite_master where type = 'view' and name like 'doc\\_%' escape '\\'`,
    )
    .all()) {
    const cut = mode === "whole" ? { branches: [`select * from ${name}`], whole: "asked whole" } : split(sql);
    const branches = cut.branches.map((b) => {
      const sql = mode === "whole" ? b : asBranch(b);
      const r = reads(db, sql);
      const plan = db
        .query<{ detail: string }, []>(`explain query plan ${sql}`)
        .all()
        .map((p) => p.detail)
        .filter((d) => /^SCAN /.test(d) && !/USING (COVERING )?INDEX|CO-ROUTINE/.test(d))
        .join("; ");
      return { sql, tables: r.tables, clock: r.clock, plan };
    });
    views.set(name, { name, branches, whole: cut.whole });
  }

  /** What is kept of each open doc: for each of its view's branches, a hash per thing. */
  const kept = new Map<string, Map<string, bigint>[]>();
  const open: { who: Who; doc: string; view: string }[] = [];

  /** Open docs, as pages do: what each holds now is kept, each view's branches asked once for them all. */
  function join(docs: [Who, string][]) {
    for (const [who, doc] of docs) {
      open.push({ who, doc, view: `doc_${doc.split("/")[0]}` });
      db.run(`insert or ignore into asking values (?, ?)`, [who, doc]);
      kept.set(
        pair(who, doc),
        views.get(`doc_${doc.split("/")[0]}`)!.branches.map(() => new Map()),
      );
    }
    for (const name of new Set(open.map((o) => o.view)))
      views.get(name)!.branches.forEach((b, i) => {
        for (const r of db
          .query<Row, []>(`select d.* from (${b.sql}) d join asking q on q.who = d.who and q.doc = d.doc`)
          .all())
          kept.get(pair(r.who, r.doc))![i]!.set(thing(r.kind, r.key), hash(r.fields));
      });
  }

  /** A write, as catboat's own `write` makes it through a doc's view. */
  function write(me: Who, { doc, kind, key, fields }: Write) {
    const view = `doc_${doc.split("/")[0]}`;
    const at = `who = ? and doc = ? and kind = ? and cast(key as text) = cast(? as text)`;
    const json = JSON.stringify(fields ?? {});
    if (key == null) db.run(`insert into ${view} (who, doc, kind, fields) values (?, ?, ?, ?)`, [me, doc, kind, json]);
    else if (fields == null) db.run(`delete from ${view} where ${at}`, [me, doc, kind, key]);
    else db.run(`update ${view} set fields = json_patch(fields, ?) where ${at}`, [json, me, doc, kind, key]);
  }

  /** After a write: each branch that reads a table it changed is asked again, and each open doc's things in it
   * compared with what is kept. Answers how many things changed, came or went, and how many rows were asked. */
  function changed() {
    const dirty = new Set(
      db
        .query<{ name: string }, []>(`select name from dirty`)
        .all()
        .map((d) => d.name),
    );
    db.run(`delete from dirty`);
    let told = 0;
    let rows = 0;
    let branches = 0;
    const byView = Map.groupBy(open, (o) => o.view);
    for (const [name, docs] of byView) {
      views.get(name)!.branches.forEach((b, i) => {
        if (b.tables && ![...b.tables].some((t) => dirty.has(t))) return;
        branches++;
        const now = new Map<string, Map<string, bigint>>();
        const got =
          mode === "each"
            ? docs.flatMap(({ who, doc }) =>
                db.query<Row, [Who, string]>(`select * from (${b.sql}) where who = ? and doc = ?`).all(who, doc),
              )
            : db.query<Row, []>(`select d.* from (${b.sql}) d join asking q on q.who = d.who and q.doc = d.doc`).all();
        rows += got.length;
        for (const r of got) {
          const p = pair(r.who, r.doc);
          if (!now.has(p)) now.set(p, new Map());
          now.get(p)!.set(thing(r.kind, r.key), hash(r.fields));
        }
        for (const { who, doc } of docs) {
          const p = pair(who, doc);
          const has = kept.get(p)![i]!;
          const is = now.get(p) ?? new Map<string, bigint>();
          for (const k of has.keys()) if (!is.has(k)) (has.delete(k), told++);
          for (const [k, h] of is) if (has.get(k) !== h) (has.set(k, h), told++);
        }
      });
    }
    return { told, rows, branches };
  }

  /** Every open doc asked whole, as today: the docs whose things or hashes differ from what is kept. */
  function oracle() {
    let wrong = 0;
    for (const { who, doc, view } of open) {
      const is = new Map<string, bigint>();
      for (const r of db.query<Row, [Who, string]>(`select * from ${view} where who = ? and doc = ?`).all(who, doc))
        is.set(thing(r.kind, r.key), hash(r.fields));
      const has = new Map<string, bigint>();
      for (const branch of kept.get(pair(who, doc))!) for (const [k, h] of branch) has.set(k, h);
      const same = is.size === has.size && [...is].every(([k, h]) => has.get(k) === h);
      if (!same) wrong++;
    }
    return wrong;
  }

  return { views, join, write, changed, oracle };
}
