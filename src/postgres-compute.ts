// Compute on Postgres (`catboat/postgres`): the same cells, formulas, credentials, sources and needs as on SQLite, kept
// in the app's schema and worked out by the same code (`src/compute.ts`). That code reads a cell and goes on, and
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
import {
  type Asking,
  type ComputeOptions,
  computeTables,
  credentialWritten,
  type Ground,
  keepReads,
  lookup,
  mayStart,
  noDoc,
  readsOf,
  runSources,
  settle,
} from "./compute.ts";
import { MAX_VALUE } from "./credentials.ts";
import needsSql from "./needs.pg.sql" with { type: "text" };
import { examples } from "./needs.ts";
import { evalAppSql, type PgAppSql } from "./postgres-extras.ts";
import { type PostgresDocStore, reading } from "./postgres.ts";
import { seals } from "./seal.ts";
import type { Json } from "./shinko/formula.ts";
import { FencedError } from "./snapshot.ts";
import { TIMERS } from "./sources.ts";
import { asyncHooks, viewOf } from "./store.ts";

/** What compute keeps of the store's own, and who its members are: what a server has a copy of, each table by the columns
 * that say whose a row is and its name. */
export const COPIED = {
  member: ["id"],
  catboat_cell: ["member", "path"],
  catboat_source_set: ["member", "source"],
  catboat_source_posts: ["member", "source"],
  catboat_credential_posts: ["member", "credential"],
  catboat_bag_due: ["member", "source"],
  catboat_compute_left: ["member"],
  catboat_compute_credential: ["who", "name"],
} as const;
type Copied = keyof typeof COPIED;
/** A row made or changed, or, with none, taken away. */
type Change = { tbl: Copied; owner: string; name: string; row: Record<string, unknown> | null };
/** A cell a write has changed. */
type Mark = { member: number; path: string };
/** What a bag is still to keep, as `catboat_bag_due` has it: each by its commit's turn, with no value where there was none. */
type Due = [turn: number, value?: Json][];
type News = { tbl: Copied; owner: string; name: string; seq: number; said: string | null };
/** What is put in the copy first: what the copy's own rules change as a member goes, then as a source's entry changes, is
 * put after it, as the store has it. */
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

/** Compute's tables, made where they aren't, and what follows each change of them. */
export const computeTablesPg = (tx: TransactionSQL) => tx.unsafe(tablesSql);

/** Compute's docs and rules, run after the app's SQL, with its tables made where they aren't; and, where the store holds
 * assemblies, what they need of each member's compute. */
export async function computeSqlPg(tx: TransactionSQL) {
  await computeTablesPg(tx);
  return [rulesSql, ...((await holdsAssemblies(tx)) ? [needsSql] : [])].join("\n;\n");
}

/** A copy of what compute keeps in a schema, to work on: credentials sealed with `secret` as they are there. It holds
 * nothing until it is told what is there, by a transaction that works on it, or by `take`. */
function computeCopy(secret: string) {
  const db = new Database(":memory:");
  seals(db, secret);
  db.run(`create table member (id integer primary key, name text, agent integer not null);
    create view asks (who, member, agent) as select id, id, agent from member`);
  computeTables(db);
  db.run(`create table catboat_bag_due (member integer, source text, due text not null, primary key (member, source));
    create table bag (member integer, source text, of integer, path text, "from" text, primary key (member, source))`);
  db.run(copyRules);
  // what is worked out here, to be written back
  db.run(`create table catboat_compute_log (tbl text not null, owner text not null, name text not null,
    primary key (tbl, owner, name)) without rowid`);
  for (const [tbl, [owner, name]] of Object.entries(COPIED) as [Copied, readonly [string, string?]][])
    for (const [op, row] of [
      ["insert", "new"],
      ["update", "new"],
      ["delete", "old"],
    ] as const)
      db.run(`create trigger catboat_change_${tbl}_${op} after ${op} on ${tbl} begin
        insert into catboat_compute_log (tbl, owner, name)
        select '${tbl}', ${row}.${owner}, ${name ? `${row}.${name}` : "''"} where not exists (select 1
          from catboat_compute_log where tbl = '${tbl}' and owner = '' || ${row}.${owner} and name = ${name ? `${row}.${name}` : "''"});
      end`);
  const columns = Object.fromEntries(
    Object.keys(COPIED).map((tbl) => [
      tbl,
      db
        .query<{ name: string }, []>(`pragma table_info(${tbl})`)
        .all()
        .map((c) => c.name),
    ]),
  ) as Record<Copied, string[]>;

  /** The last change the copy has. */
  let last = 0;

  /** What has changed since the last the copy has, as `tx` reads it, in the order it did. */
  const newsIn = async (tx: TransactionSQL) =>
    (await tx.unsafe(
      `select c.tbl, c.owner, c.name, c.seq::float8 as seq, case c.tbl ${Object.entries(COPIED)
        .map(
          ([tbl, [owner, name]]: [string, readonly [string, string?]]) =>
            `when '${tbl}' then (select to_jsonb(t) from ${tbl} t where t.${owner} = c.owner::${owner === "who" ? "text" : "integer"}${name ? ` and t.${name} = c.name` : ""})`,
        )
        .join(" ")} end::text as said
       from catboat_compute_log c where c.seq > $1 order by c.seq`,
      [last],
    )) as News[];

  /** Put what has changed in the copy: each row as it is now, or gone, and what each formula reads. */
  function take(news: News[]) {
    for (const { tbl, owner, name, said } of news.toSorted((a, b) => rank(a) - rank(b))) {
      const [byOwner, byName] = COPIED[tbl] as readonly [string, string?];
      if (said === null)
        db.query(`delete from ${tbl} where ${byOwner} = ?1${byName ? ` and ${byName} = ?2` : ""}`).run(
          ...(byName ? [owner, name] : [owner]),
        );
      else {
        const row = JSON.parse(said) as Record<string, unknown>;
        const keys = byName ? `${byOwner}, ${byName}` : byOwner;
        db.query(
          `insert into ${tbl} (${columns[tbl].join(", ")}) values (${columns[tbl].map(() => "?").join(", ")})
           on conflict (${keys}) do update set ${columns[tbl].map((c) => `${c} = excluded.${c}`).join(", ")}`,
        ).run(
          ...columns[tbl].map((c) => (c === "shared" ? JSON.stringify(row[c]) : (row[c] as string | number | null))),
        );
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

  /** Keep whose cells the bag at `path` reads, and which, where it is one, so a change of them is kept for it. */
  function keepBag(member: number, path: string) {
    const source = path.slice("sources/".length);
    db.query(`delete from bag where member = ? and source = ?`).run(member, source);
    const { value } = db
      .query<{ value: string | null }, [number, string]>(`select value from catboat_cell where member = ? and path = ?`)
      .get(member, path) ?? { value: null };
    const entry = JSON.parse(value ?? "null") as { kind?: Json; from?: Json } | null;
    const [, , of, below] = (entry?.kind === "bag" && /^(~|\/(\d+|\*))\/(\S+)$/.exec(String(entry.from))) || [];
    if (below)
      db.query(`insert into bag values (?, ?, ?, ?, ?)`).run(
        member,
        source,
        of === "*" ? null : Number(of ?? member),
        below,
        String(entry!.from),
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
      .query<Omit<Change, "row">, []>(`select tbl, owner, name from catboat_compute_log`)
      .all()
      .map(({ tbl, owner, name }): Change => {
        const [byOwner, byName] = COPIED[tbl] as readonly [string, string?];
        const row = db
          .query<Record<string, unknown>, string[]>(
            `select * from ${tbl} where ${byOwner} = ?1${byName ? ` and ${byName} = ?2` : ""}`,
          )
          .get(...(byName ? [owner, name] : [owner]));
        return { tbl, owner, name, row };
      });

  /** Write what the copy's work changed to the store, in `tx`. */
  async function put(tx: TransactionSQL, changed: Change[]) {
    if (!changed.length) return;
    await workedOut(tx, true);
    for (const tbl of new Set(changed.map((c) => c.tbl))) {
      const [byOwner, byName] = COPIED[tbl] as readonly [string, string?];
      const of = changed.filter((c) => c.tbl === tbl);
      const gone = of.filter((c) => !c.row);
      if (gone.length)
        await tx.unsafe(
          `delete from ${tbl} t using jsonb_to_recordset($1::text::jsonb) as g (owner text, name text)
           where t.${byOwner}::text = g.owner${byName ? ` and t.${byName} = g.name` : ""}`,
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
      if (rows.length)
        await tx.unsafe(
          `insert into ${tbl} (${columns[tbl].join(", ")})
           select ${columns[tbl].join(", ")} from jsonb_populate_recordset(null::${tbl}, $1::text::jsonb)
           on conflict (${byName ? `${byOwner}, ${byName}` : byOwner}) do update set
             ${columns[tbl].map((c) => `${c} = excluded.${c}`).join(", ")}`,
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
  async function settled(tx: TransactionSQL, said = false, first?: (on: Database) => void) {
    const marks = (await tx`delete from catboat_cell_dirty returning member, path`) as Mark[];
    if (!marks.length && !first) return;
    await worked(
      tx,
      (on) => {
        const mark = on.query(`insert into catboat_cell_dirty (member, path) values (?, ?)`);
        for (const { member, path } of marks) mark.run(member, path);
        first?.(on);
        settle(on, said);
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
    tail = done.catch((e: unknown) => console.error("reading what compute keeps failed, to be tried again:", e));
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
        .catch((e: unknown) => console.error("working out what the app's SQL changed failed:", e));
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
     * source would send what a formula said before it (review 098, finding 3). */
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

/** Each write on `s` works out again the formulas it reaches, inside its transaction; a credential given is checked, and
 * sealed, before it is sent. A Preview runs no source: where `shows` its live needs files, by name, what they give as an
 * example of what each source brings is put in the cell it feeds. */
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
      copy.db.run(`insert into catboat_assembly_live (name) values (?)`, [name]);
      copy.db.run(`insert into catboat_assembly_code (name, code) values (?, ?)`, [name, code]);
    }
    copy.db.run(`update catboat_assembly_live set assembly = 1; update catboat_assembly_code set assembly = 1`);
  }
  const hooks = asyncHooks(store)!;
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
      on ??= mayStart(own, await holdsAssemblies(tx), options);
      return on ? `${own}\n;\n${await computeSqlPg(tx)}` : own;
    },
    /** Whether it started: not beside an app with a doc of its own that compute says too, where it yields to it. */
    on: () => !!on,
    async serve(s: Catboat, store: PostgresDocStore) {
      const copy = await attachComputePg(s, store, secret);
      await leads(s, store, copy, options);
      s.onStop(copy.close);
    },
  };
}

const dueOf = (db: Database, member: number, source: string) =>
  JSON.parse(
    db
      .query<{ due: string }, [number, string]>(`select due from catboat_bag_due where member = ? and source = ?`)
      .get(member, source)?.due ?? "[]",
  ) as Due;

/** Run the members' sources while this server has them, and try for them while it hasn't. */
async function leads(s: Catboat, store: PostgresDocStore, copy: LiveCopy, options: ComputeOptions) {
  const { timers = TIMERS } = options;
  const hooks = asyncHooks(store)!;
  /** Until when this server has them, by its own clock, from before it asked: never later than the store says. */
  let until = 0;
  const mine = () => performance.now() < until;
  const has = async (tx: TransactionSQL) =>
    (
      (await tx`select 1 from catboat_compute_lead
        where instance = ${store.instance} and until > (extract(epoch from clock_timestamp()) * 1000)::bigint`) as unknown[]
    ).length > 0;
  /** The last turn each bag has been told, of what it is to keep. */
  const told = new Map<string, number>();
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
        const due = dueOf(copy.db, member, id).filter(([turn]) => turn > (told.get(`${member} ${id}`) ?? 0));
        if (due.length) told.set(`${member} ${id}`, due.at(-1)![0]);
        return due.map(([, value]) => value);
      },
      kept(on, member, id) {
        const due = dueOf(on, member, id);
        const left = due.filter(([turn]) => turn > (told.get(`${member} ${id}`) ?? 0));
        if (left.length === due.length) return;
        if (left.length)
          on.run(`update catboat_bag_due set due = ? where member = ? and source = ?`, [
            JSON.stringify(left),
            member,
            id,
          ]);
        else on.run(`delete from catboat_bag_due where member = ? and source = ?`, [member, id]);
      },
    },
    async read(who, doc) {
      if (!(await hooks.hasView(doc))) throw noDoc(doc);
      const things = (await s.readAsync(who, doc)) as Json;
      return { things, ...readsOf(await hooks.partsOf(viewOf(doc))) };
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
      .catch((e: unknown) => console.error("asking to run the members' sources failed, to be tried again:", e))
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
