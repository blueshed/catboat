// Compute on Postgres (`catboat/postgres`): the same cells, formulas, credentials, sources and needs as on SQLite, kept
// in the app's schema and worked out by the same code (`src/compute.ts`). That code reads its database at once, and
// Postgres is read over a connection, so each server keeps a copy of what compute keeps, in a SQLite database in its
// memory (`computeCopy`), and works on that:
//
// - A write takes its turn, as every write to the schema does. What it changed of the cells is put in the copy, the
//   formulas it reaches are worked out there (`settle`), what that changed is written back in the same transaction, and
//   the copy is put back as it was: it holds only what is committed.
// - Each change to compute's tables is numbered (`catboat_compute_log`), so once a commit is heard, this server's or
//   another's, the copy asks for what came after the last it has.
// - One server runs the members' sources, for them all (`catboat_compute_lead`), while it says it is there, and another
//   takes them up once it stops. What a source sets is written only while its server still has them.
import { Database } from "bun:sqlite";

import type { TransactionSQL } from "bun";

import type { Catboat } from "./catboat.ts";
import rulesSql from "./compute.pg.rules.sql" with { type: "text" };
import tablesSql from "./compute.pg.tables.sql" with { type: "text" };
import copyRules from "./compute.sql" with { type: "text" };
import { computeTables, mayStart } from "./compute.ts";
import { lookup, resolve, rowOf } from "./compute/cells.ts";
import { type Asking, credentialWritten } from "./compute/credential.ts";
import { type Ground, readsOf } from "./compute/ground.ts";
import { type ComputeOptions, runSources } from "./compute/run.ts";
import { keepReads, settle } from "./compute/settle.ts";
import { MAX_VALUE } from "./credentials.ts";
import needsSql from "./needs.pg.sql" with { type: "text" };
import { examples } from "./needs.ts";
import { evalAppSql, type PgAppSql } from "./postgres-extras.ts";
import { viewsPg } from "./postgres-made.ts";
import { PG_SQL } from "./postgres-sql.ts";
import type { PostgresDocStore } from "./postgres-store.ts";
import { reading } from "./postgres/transaction.ts";
import { seals } from "./seal.ts";
import type { Json } from "./shinko/formula.ts";
import { FencedError } from "./snapshot/fenced.ts";
import { sourceOf } from "./sources/said.ts";
import { TIMERS } from "./sources/timers.ts";
import { viewsLeft } from "./sql.ts";
import { hooksOf, logged, viewOf } from "./store.ts";

/** What a server has a copy of: what compute keeps, and who the members are. Each table is said with the columns that say
 * whose a row is, and its name. */
export const COPIED = {
  member: ["id"],
  catboat_cell: ["member", "path"],
  catboat_source_set: ["member", "source"],
  catboat_post: ["member", "source"],
  catboat_credential_posts: ["member", "credential"],
  catboat_bag_due: ["member", "source"],
  catboat_compute_credential: ["who", "name"],
} as const;
type Copied = keyof typeof COPIED;
const TABLES = Object.entries(COPIED) as [Copied, readonly string[]][];
/** Which row, `t`, of a table's is the one `by` says, by its `owner` and `name`. */
const isRow = ([owner, name]: readonly string[], by: string) =>
  `t.${owner} = ${by}.owner::${owner === "who" ? "text" : "integer"}${name ? ` and t.${name} = ${by}.name` : ""}`;

/** A row made or changed, or, with none, taken away. */
type Change = { tbl: Copied; owner: string; name: string; row: Record<string, unknown> | null };
/** A cell a write has changed. */
type Mark = { member: number; path: string };
/** What a bag is still to keep, as `catboat_bag_due` has it: each by its commit's turn, with no value where there was none. */
type Due = [turn: number, value?: Json][];
/** A row changed since, by its number: as it is now, in JSON, or gone. */
type News = { tbl: Copied; owner: string; name: string; seq: number; said: string | null };
/** What is put in the copy first: a member, and then a source's entry, as the copy's own rules change other rows after
 * them, which are then put as the store has them. */
const rank = ({ tbl, name }: News) =>
  tbl === "member" ? 0 : tbl !== "catboat_cell" ? 3 : name.startsWith("sources/") ? 1 : 2;

/** How long a server has the members' sources from when it last said it is there, and how often it says so. */
const LEAD_MS = 60_000;
const SAID_EVERY = 20_000;

const holdsAssemblies = async (tx: TransactionSQL) =>
  ((await tx`select 1 where to_regclass('catboat_assembly_live') is not null`) as unknown[]).length > 0;

/** Told what it changes of the cells is worked out already, `tx` marks none of them to be worked out. */
export const workedOut = (tx: TransactionSQL, is: boolean) =>
  tx`select set_config('catboat.computed', ${is ? "1" : ""}, true)`;

/** Compute's tables, made where they aren't, and each change of those a server copies numbered. */
export async function computeTablesPg(tx: TransactionSQL) {
  await tx.unsafe(tablesSql);
  await tx.unsafe(
    TABLES.map(
      ([tbl, keys]) => `create or replace trigger catboat_change_turn before insert or update or delete on ${tbl}
          for each statement execute function catboat_compute_turn();
        create or replace trigger catboat_change after insert or update or delete on ${tbl}
          for each row execute function catboat_compute_logged(${keys.map((key) => `'${key}'`).join(", ")});`,
    ).join("\n"),
  );
}

/** Compute's docs and rules, run after the app's SQL, with its tables made where they aren't; and, where the store holds
 * assemblies, what they need of each member's compute. */
export async function computeSqlPg(tx: TransactionSQL) {
  await computeTablesPg(tx);
  return [rulesSql, ...((await holdsAssemblies(tx)) ? [needsSql] : [])].join("\n;\n");
}

/** A copy of what compute keeps in a schema, to work on, its credentials sealed with `secret` as they are there. It is
 * empty until it is told what is there, by a transaction that works on it, or by `take`. */
function computeCopy(secret: string) {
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

/** This server's copy of what compute keeps in `store`'s schema, brought up to date as each commit is heard. */
function liveCopy(store: PostgresDocStore, secret: string) {
  const { db, newsIn, take, worked, settled } = computeCopy(secret);
  const read = reading(store.sql, store.schema);
  // the copy is brought up to date, and each commit told, one after another
  let tail: Promise<unknown> = Promise.resolve();
  let marking: Promise<unknown> = tail;
  const hearing = new Set<(tables: string[]) => void>();
  const inTurn = (work: () => Promise<void>) => {
    const done = tail.then(work);
    tail = done.catch((e: unknown) => logged("reading what compute keeps failed, to be tried again:", e));
    return done;
  };
  /** Bring the copy up to what is committed; and where the app's own SQL changed a cell, as no write did, work it out. */
  const catchUp = async () => {
    const { news, marked } = await read(async (tx) => {
      const news = await newsIn(tx);
      const marked = news.length
        ? ((await tx`select 1 from catboat_cell_dirty limit 1`) as unknown[]).length > 0
        : false;
      return { news, marked };
    });
    if (news.length) take(news);
    if (marked)
      marking = store
        .mutate((tx) => settled(tx, true))
        .catch((e: unknown) => logged("working out what the app's SQL changed failed:", e));
  };
  const heard = (tables: string[]) =>
    void inTurn(async () => {
      if (tables.includes("*") || tables.includes("catboat_compute_log")) await catchUp();
      for (const hear of [...hearing]) hear(tables);
    }).catch(() => undefined);
  const unwatch = store.watch(heard, () => heard(["*"]));

  return {
    db,
    worked,
    settled,
    /** Resolves once the copy has all that was committed and heard before it was asked. */
    upToDate: () => inTurn(() => Promise.resolve()),
    /** Resolves once it has all that was committed, heard of or not, with what the app's own SQL changed worked out: a
     * source would send what a formula said before that. */
    caughtUp: async () => {
      await inTurn(catchUp);
      await marking;
      await inTurn(catchUp);
    },
    hear: (hear: (tables: string[]) => void) => (hearing.add(hear), () => void hearing.delete(hear)),
    close: () => {
      unwatch();
      return inTurn(async () => {
        await marking;
        db.close();
      });
    },
  };
}
type LiveCopy = ReturnType<typeof liveCopy>;

/** Each write on `s` works out the formulas it reaches, inside its transaction, and a credential is checked, and sealed,
 * before it is sent. A Preview, which runs no source, is given its live needs files (`shows`): the example each gives of
 * what a source brings is put in the cell it feeds. */
export async function attachComputePg(
  s: Catboat,
  store: PostgresDocStore,
  secret: string,
  shows?: { name: string; code: string }[],
) {
  const copy = liveCopy(store, secret);
  await copy.caughtUp();
  if (shows) {
    copy.db.run(`create table catboat_assembly_live (name text primary key, assembly integer);
      create table catboat_assembly_code (assembly integer, name text, code text)`);
    for (const { name, code } of shows) {
      copy.db.run(`insert into catboat_assembly_live values (?, 1)`, [name]);
      copy.db.run(`insert into catboat_assembly_code values (1, ?, ?)`, [name, code]);
    }
  }
  const hooks = hooksOf(store)!;
  store.recorded(async (me, write, tx) => {
    if (write.doc === "credentials") {
      const [asks] = (await tx`select member, agent from asks where who = ${String(me)}`) as Asking[];
      await copy.worked(tx, (on) => credentialWritten(on, asks, me, write));
      const fields = write.fields as Record<string, unknown> | null | undefined;
      if (typeof fields?.value === "string" && fields.value)
        write.fields = { ...fields, value: hooks.seal(fields.value) };
    }
    return () => copy.settled(tx, false, shows && examples);
  });
  return copy;
}

/** Compute put beside an app's SQL on Postgres: `sql` to pass on, and `serve(s, store)`, which works each write out and
 * runs the members' sources, on one server at a time. */
export function postgresCompute(appSql: PgAppSql, secret: string, options: ComputeOptions = {}) {
  let on: boolean | undefined;
  return {
    sql: async (tx: TransactionSQL) => {
      const own = await evalAppSql(appSql, tx);
      // a doc that a migration made stands already, and one of this SQL's isn't made yet
      on ??= mayStart((await viewsPg(tx)).union(viewsLeft([own], PG_SQL)), await holdsAssemblies(tx));
      return on ? `${own}\n;\n${await computeSqlPg(tx)}` : own;
    },
    /** Whether it started: not beside an assembly with a doc that compute says too (`mayStart`). */
    on: () => !!on,
    async serve(s: Catboat, store: PostgresDocStore) {
      const copy = await attachComputePg(s, store, secret);
      await leads(s, store, copy, options);
      s.onStop(copy.close);
    },
  };
}

/** Run the members' sources while this server has them, and try for them while it hasn't. */
async function leads(s: Catboat, store: PostgresDocStore, copy: LiveCopy, options: ComputeOptions) {
  const { timers = TIMERS } = options;
  const hooks = hooksOf(store)!;
  /** Until when this server has them, by its own clock, from before it asked: never later than the store says. */
  let until = 0;
  const mine = () => performance.now() < until;
  const has = async (tx: TransactionSQL) =>
    (
      (await tx`select 1 from catboat_compute_lead
        where instance = ${store.instance} and until > (extract(epoch from clock_timestamp()) * 1000)::bigint`) as unknown[]
    ).length > 0;
  /** The last turn each bag has been told, of what it is to keep; and what it is still to keep, and be told. */
  const told = new Map<string, number>();
  const dueOf = (db: Database, member: number, source: string) => {
    const kept = db
      .query<{ due: string }, [number, string]>(`select due from catboat_bag_due where member = ? and source = ?`)
      .get(member, source);
    const due = JSON.parse(kept?.due ?? "[]") as Due;
    return { due, untold: due.filter(([turn]) => turn > (told.get(`${member} ${source}`) ?? 0)) };
  };
  const ground: Ground = {
    db: () => copy.db,
    mutate: async (work) => {
      await store.mutate(async (tx) => {
        if (!(await has(tx))) throw new FencedError("another server runs the members' sources");
        await copy.worked(tx, work);
      });
      await copy.upToDate();
    },
    watch: copy.hear,
    fenced: () => !mine(),
    bags: {
      been(member, id) {
        const { untold } = dueOf(copy.db, member, id);
        if (untold.length) told.set(`${member} ${id}`, untold.at(-1)![0]);
        return untold.map(([, value]) => value);
      },
      kept(on, member, id) {
        const { due, untold } = dueOf(on, member, id);
        if (untold.length === due.length) return;
        if (untold.length)
          on.run(`update catboat_bag_due set due = ? where member = ? and source = ?`, [
            JSON.stringify(untold),
            member,
            id,
          ]);
        else on.run(`delete from catboat_bag_due where member = ? and source = ?`, [member, id]);
      },
    },
    async read(who, doc) {
      const reads = readsOf(doc, await hooks.partsOf(viewOf(doc)));
      return { things: await s.readAsync(who, doc), ...reads };
    },
  };

  let running: ReturnType<typeof runSources> | undefined;
  let stopped = false;
  const turn = async () => {
    const asked = performance.now();
    const got = await store.mutate(
      async (tx) =>
        (await tx`
          insert into catboat_compute_lead (one, instance, until)
          values (1, ${store.instance}, (extract(epoch from clock_timestamp()) * 1000)::bigint + ${LEAD_MS})
          on conflict (one) do update set instance = excluded.instance, until = excluded.until
          where catboat_compute_lead.instance = excluded.instance
            or catboat_compute_lead.until < (extract(epoch from clock_timestamp()) * 1000)::bigint
          returning 1
        `) as unknown[],
    );
    if (stopped) return;
    if (!got.length) {
      until = 0;
      return running?.stop();
    }
    until = asked + LEAD_MS;
    if (running && !running.stopped) return;
    await copy.caughtUp();
    // stopped as it caught up, it begins none: its copy closes next
    if (stopped) return;
    told.clear();
    running = runSources(ground, options);
  };
  let taking: Promise<void> | undefined;
  const take = () =>
    (taking ??= turn()
      .catch((e: unknown) => logged("asking to run the members' sources failed, to be tried again:", e))
      .finally(() => (taking = undefined)));
  let unsay: (() => void) | undefined;
  const say = () =>
    void (unsay = timers.after(SAID_EVERY, () => {
      void take();
      say();
    }));
  say();
  // one that stops says so, and another takes them up at once
  const unhear = copy.hear((tables) => {
    if (!mine() && (tables.includes("*") || tables.includes("catboat_compute_lead"))) void take();
  });
  s.onStop(async () => {
    stopped = true;
    unsay?.();
    unhear();
    running?.stop();
    await taking;
    await store.mutate((tx) => tx`delete from catboat_compute_lead where instance = ${store.instance}`);
  });
  await take();
}
