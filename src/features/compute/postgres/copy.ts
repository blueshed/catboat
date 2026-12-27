// A copy of what compute keeps in a schema, in a SQLite database in memory, for compute's own code to work on.
import { Database } from "bun:sqlite";

import type { TransactionSQL } from "bun";

import { seals } from "../../../store/sqlite/who/seal.ts";
import { lookup, resolve, rowOf } from "../cells/cells.ts";
import { keepReads, settle } from "../cells/settle.ts";
import type { Json } from "../cells/shinko/formula.ts";
import copyRules from "../compute.sql" with { type: "text" };
import { computeTables } from "../compute.ts";
import { MAX_VALUE } from "../sources/credentials/credentials.ts";
import { sourceOf } from "../sources/said.ts";
import { COPIED, type Copied, isRow, TABLES, workedOut } from "./tables.ts";

/** A row made or changed, or, with none, taken away. */
type Change = { tbl: Copied; owner: string; name: string; row: Record<string, unknown> | null };
/** A cell a write has changed. */
type Mark = { member: number; path: string };
/** What a bag is still to keep, as `catboat_bag_due` has it: each by its commit's turn, with no value where there was none. */
export type Due = [turn: number, value?: Json][];
/** A row changed since, by its number: as it is now, in JSON, or gone. */
type News = { tbl: Copied; owner: string; name: string; seq: number; said: string | null };
/** What is put in the copy first: a member, and then a source's entry, as the copy's own rules change other rows after
 * them, which are then put as the store has them. */
const rank = ({ tbl, name }: News) =>
  tbl === "member" ? 0 : tbl !== "catboat_cell" ? 3 : name.startsWith("sources/") ? 1 : 2;

/** A copy of what compute keeps in a schema, to work on, its credentials sealed with `secret` as they are there. It is
 * empty until it is told what is there, by a transaction that works on it, or by `take`. */
export function computeCopy(secret: string) {
  const db = new Database(":memory:");
  seals(db, secret);
  db.run(`create table member (id integer primary key, name text, agent integer not null);
    create view asks (who, member, agent) as select id, id, agent from member`);
  computeTables(db);
  db.run(`create table catboat_bag_due (member integer, source text, due text not null, primary key (member, source));
    create table bag (member integer, source text, of integer, path text, "from" text, primary key (member, source))`);
  db.run(copyRules);
  // what is changed here, to be written back
  db.run(`create table catboat_compute_log (tbl text, owner text, name text)`);
  for (const [tbl, [owner, name]] of TABLES)
    for (const [op, row] of [
      ["insert", "new"],
      ["update", "new"],
      ["delete", "old"],
    ])
      db.run(`create trigger catboat_change_${tbl}_${op} after ${op} on ${tbl} begin
        insert into catboat_compute_log values ('${tbl}', ${row}.${owner}, ${name ? `${row}.${name}` : "''"});
      end`);

  /** Each table's columns, and what puts a row in it whether or not it has one there. */
  const tables = Object.fromEntries(
    TABLES.map(([tbl, keys]) => {
      const columns = db
        .query<{ name: string }, []>(`pragma table_info(${tbl})`)
        .all()
        .map(({ name }) => name);
      const upsert = `on conflict (${keys.join(", ")}) do update set ${columns.map((c) => `${c} = excluded.${c}`).join(", ")}`;
      return [tbl, { columns, upsert }];
    }),
  ) as Record<Copied, { columns: string[]; upsert: string }>;
  /** A row's keys, as the copy finds it by them. */
  const byKeys = (tbl: Copied) => COPIED[tbl].map((key: string, n: number) => `${key} = ?${n + 1}`).join(" and ");
  const keysOf = ({ tbl, owner, name }: { tbl: Copied; owner: string; name: string }) =>
    COPIED[tbl].length > 1 ? [owner, name] : [owner];

  /** The last change the copy has. */
  let last = 0;

  /** What has changed since the last the copy has, as `tx` reads it, in the order it did. */
  const newsIn = async (tx: TransactionSQL) =>
    (await tx.unsafe(
      `select c.tbl, c.owner, c.name, c.seq::float8 as seq, case c.tbl ${TABLES.map(
        ([tbl, keys]) => `when '${tbl}' then (select to_jsonb(t) from ${tbl} t where ${isRow(keys, "c")})`,
      ).join(" ")} end::text as said
       from catboat_compute_log c
       -- a server of a later version beside this one may keep more
       where c.seq > $1 and c.tbl in (${TABLES.map(([tbl]) => `'${tbl}'`).join(", ")}) order by c.seq`,
      [last],
    )) as News[];

  /** Put what has changed in the copy: each row as it is now, or gone, and what each formula reads. */
  function take(news: News[]) {
    for (const one of news.toSorted((a, b) => rank(a) - rank(b))) {
      const { tbl, owner, name, said } = one;
      if (said === null) db.query(`delete from ${tbl} where ${byKeys(tbl)}`).run(...keysOf(one));
      else {
        const { columns, upsert } = tables[tbl];
        const row = JSON.parse(said) as Record<string, string | number | null>;
        db.query(
          `insert into ${tbl} (${columns.join(", ")}) values (${columns.map(() => "?").join(", ")}) ${upsert}`,
        ).run(...columns.map((c) => (c === "shared" ? JSON.stringify(row[c]) : row[c]!)));
      }
      if (tbl === "catboat_cell") {
        try {
          keepReads(db, Number(owner), name);
        } catch {
          // one that can't be read reads nothing, and its cell says why
        }
        if (name.startsWith("sources/")) keepBag(Number(owner), name);
      }
    }
    last = Math.max(last, news.at(-1)?.seq ?? 0);
    // it was worked out where it was written, and is there already
    db.run(`delete from catboat_cell_dirty; delete from catboat_compute_log`);
  }

  /** Keep what the bag at `path` reads, where it is one, so a change of that is kept for it (`keepDue`). */
  function keepBag(member: number, path: string) {
    const id = path.slice("sources/".length);
    db.query(`delete from bag where member = ? and source = ?`).run(member, id);
    const source = sourceOf(JSON.parse(rowOf(db, member, path)?.value ?? "null") as Json);
    if (typeof source === "string" || source.kind !== "bag") return;
    const to = resolve(member, "", source.from)!;
    db.query(`insert into bag values (?, ?, ?, ?, ?)`).run(
      member,
      id,
      to.member === "*" ? null : to.member,
      to.path,
      source.from,
    );
  }

  /** Keep, for each bag that reads what this commit has changed, by `marks` or by the copy's work, what it now is. */
  function keepDue(marks: Mark[]) {
    const bags = db
      .query<{ member: number; source: string; from: string; due: string | null }, [string]>(
        `with changed (member, path) as (select value ->> 'member', value ->> 'path' from json_each(?)
           union select cast(owner as integer), name from catboat_compute_log where tbl = 'catboat_cell')
         select distinct b.member, b.source, b."from", d.due
         from bag b join changed c on (b.of is null or b.of = c.member)
             and (instr(c.path || '/', b.path || '/') = 1 or instr(b.path || '/', c.path || '/') = 1)
           left join catboat_bag_due d on d.member = b.member and d.source = b.source`,
      )
      .all(JSON.stringify(marks));
    for (const { member, source, from, due } of bags) {
      const value = lookup(db, member, "", from);
      const had = JSON.parse(due ?? "[]") as Due;
      // nothing there still, as of one another member hasn't shared: kept once, however often it changes
      if (value === undefined && had.at(-1)?.length === 1) continue;
      const all: Due = [...had, value === undefined ? [last + 1] : [last + 1, value]];
      // one that can't run keeps none of them: no more is held for it than a cell may hold
      let text = JSON.stringify(all);
      while (all.length > 1 && Buffer.byteLength(text) > MAX_VALUE) {
        all.splice(0, Math.ceil(all.length / 2));
        text = JSON.stringify(all);
      }
      db.query(`insert into catboat_bag_due values (?1, ?2, ?3) on conflict do update set due = ?3`).run(
        member,
        source,
        text,
      );
    }
  }

  /** Each row the copy's work has changed, as it now is. */
  const changes = () =>
    db
      .query<Omit<Change, "row">, []>(`select distinct tbl, owner, name from catboat_compute_log`)
      .all()
      .map((one): Change => ({
        ...one,
        row: db
          .query<Record<string, unknown>, string[]>(`select * from ${one.tbl} where ${byKeys(one.tbl)}`)
          .get(...keysOf(one)),
      }));

  /** Write what the copy's work changed to the store, in `tx`. */
  async function put(tx: TransactionSQL, changed: Change[]) {
    if (!changed.length) return;
    await workedOut(tx, true);
    for (const tbl of new Set(changed.map((c) => c.tbl))) {
      const of = changed.filter((c) => c.tbl === tbl);
      const gone = of.filter((c) => !c.row);
      if (gone.length)
        await tx.unsafe(
          `delete from ${tbl} t using jsonb_to_recordset($1::text::jsonb) as g (owner text, name text)
           where ${isRow(COPIED[tbl], "g")}`,
          [JSON.stringify(gone.map(({ owner, name }) => ({ owner, name })))],
        );
      const rows = of.flatMap(({ row }) =>
        row
          ? {
              ...Object.fromEntries(
                // Postgres keeps no NUL in text: a value's is written \u0000, and a formula's own words may hold one
                Object.entries(row).map(([k, v]) => [k, typeof v === "string" ? v.replaceAll("\0", "") : v]),
              ),
              ...(typeof row.shared === "string" && { shared: JSON.parse(row.shared) as Json }),
            }
          : [],
      );
      const columns = tables[tbl].columns.join(", ");
      if (rows.length)
        await tx.unsafe(
          `insert into ${tbl} (${columns}) select ${columns}
           from jsonb_populate_recordset(null::${tbl}, $1::text::jsonb) ${tables[tbl].upsert}`,
          [JSON.stringify(rows)],
        );
    }
    await workedOut(tx, false);
  }

  /** Do `work` on the copy as `tx` has the store, which it has in turn, and write what it changed in `tx`, which has
   * changed the cells in `marks` already. */
  async function worked(tx: TransactionSQL, work: (on: Database) => void, marks: Mark[] = []) {
    const news = await newsIn(tx);
    const had = last;
    let changed: Change[];
    db.run(`savepoint catboat_compute_turn`);
    try {
      take(news);
      work(db);
      keepDue(marks);
      changed = changes();
    } finally {
      db.run(`rollback to catboat_compute_turn`);
      db.run(`release catboat_compute_turn`);
      last = had;
    }
    await put(tx, changed);
  }

  /** Work out the formulas that what `tx` has changed of the cells reaches (`settle`), as a write is done; `first`, on a
   * Preview's copy, puts what its sources would bring. */
  async function settled(tx: TransactionSQL, bySql = false, first?: (on: Database) => void) {
    const marks = (await tx`delete from catboat_cell_dirty returning member, path`) as Mark[];
    if (!marks.length && !first) return;
    await worked(
      tx,
      (on) => {
        const mark = on.query(`insert into catboat_cell_dirty (member, path) values (?, ?)`);
        for (const { member, path } of marks) mark.run(member, path);
        first?.(on);
        settle(on, bySql);
      },
      marks,
    );
  }

  return { db, newsIn, take: (news: News[]) => db.transaction(() => take(news))(), worked, settled };
}

/** What `tx` has changed of the cells worked out, where no write did it: an assembly's migrations, as they are tried and
 * as they are approved. */
export async function settlePg(tx: TransactionSQL, secret: string) {
  const { db, settled } = computeCopy(secret);
  try {
    await settled(tx);
  } finally {
    db.close();
  }
}
