// Files, the trail and undo on PostgreSQL (`catboat/postgres`): what each does is said in `files.ts`, `trail.ts` and
// `undo.ts`, whose words and rules these use; here is what they ask of the store.
import type { TransactionSQL } from "bun";

import { both, type Catboat, No, viewOf, type Who, type Write } from "./catboat.ts";
import filesTablesSql from "./files.pg.sql" with { type: "text" };
import { addresses, fileRoutes, type FilesOptions, type Store } from "./files.ts";
import { hourly } from "./hourly.ts";
import { issuePgPass, verifyPgPass } from "./postgres-pass.ts";
import { qi } from "./postgres-sql.ts";
import {
  isPassing,
  isPgAppRefusal,
  type PgAround,
  type PgRecorded,
  type PostgresDocStore,
  reading,
  valuesIn,
} from "./postgres-store.ts";
import { hooksOf } from "./store.ts";
import trailRulesSql from "./trail.pg.rules.sql" with { type: "text" };
import trailTablesSql from "./trail.pg.sql" with { type: "text" };
import { doing, type Hand, isStep, kept, limitOf, NOBODY, type TrailOptions } from "./trail.ts";
import undoRulesSql from "./undo.pg.rules.sql" with { type: "text" };
import undoTablesSql from "./undo.pg.sql" with { type: "text" };
import {
  type Asked,
  askedOf,
  askedWith,
  eachWay,
  isOver,
  leftOut,
  MOST_HELD,
  mustBeAsked,
  mustBeAsLeft,
  namedBy,
  needsThing,
  NONE_NAMED,
  noStep,
  Over,
  overNow,
  parseFields,
  patchOf,
  setBeside,
  type Step,
  type Thing,
  undoBy,
  type UndoOptions,
  undoOptionsOf,
} from "./undo.ts";

export type PgAppSql = string | ((tx: TransactionSQL) => string | Promise<string>);

export const evalAppSql = async (sql: PgAppSql, tx: TransactionSQL) =>
  typeof sql === "function" ? await sql(tx) : sql;

/** Ensure `catboat_file` and `catboat_sweeping` exist in the active Postgres schema. */
export async function postgresFileTables(tx: TransactionSQL) {
  await tx.unsafe(filesTablesSql);
}

/** For the door: where an agent keeps a file and reads one, as `paths` (`files.ts`) has it, by a pass every server knows.
 * It is good while the agent's link opens the door. */
export const postgresFilePaths =
  (store: PostgresDocStore, minutes = 10) =>
  async (me: Who, at: string, link: string) =>
    addresses(at, await issuePgPass(store, me, hooksOf(store)!.seal(link)!, "file", minutes));

/** For an app that tries assemblies: whose Preview a pass is, and its copy. */
export const previews = new WeakMap<Catboat, (pass: string) => Promise<{ who: Who; t: Catboat } | undefined>>();

/** The route for files (`files`, on PostgreSQL), its record shared by every server. */
export function postgresFiles(s: Catboat, store: PostgresDocStore, blobStore: Store, options: FilesOptions = {}) {
  if (store.sql.options.max === 1)
    throw new Error("files need a pool of two connections or more: a sweep holds one, and writes on another");
  const read = reading(store.sql, store.schema);
  const heldIn = async (tx: TransactionSQL) => {
    const rows = (await tx.unsafe(
      `${valuesIn("docs d where d.fields is not null")}
       select distinct v #>> '{}' as name from tree where jsonb_typeof(v) = 'string' and v #>> '{}' like 'file:%'`,
    )) as { name: string }[];
    return rows.map((r) => r.name);
  };
  const needed = async (tx: TransactionSQL, name: string, before: number) => {
    const [file] = (await tx`
      select unheld is null or unheld > ${before} as lately from catboat_file where name = ${name}
    `) as { lately: boolean }[];
    return !!file && (file.lately || (await heldIn(tx)).includes(name));
  };
  /** Claim a file (`FileRecords`), told which of theirs are `held` only where all of them come to too much. */
  async function claim(
    name: string,
    who: Who,
    size: number,
    unheld: number,
    held?: string[],
  ): Promise<{ at: number; fresh: boolean } | undefined> {
    const at = Date.now();
    const fresh = await store.mutate(async (tx) => {
      const had = (await tx`
        update catboat_file set unheld = case when unheld is null then null else ${at}::bigint end
        where name = ${name} returning 1
      `) as unknown[];
      if (had.length) return false;
      const [kept] = (await tx`
        select coalesce(sum(size), 0)::float8 as n from catboat_file
        where who = ${String(who)} and name not in (select jsonb_array_elements_text(${JSON.stringify(held ?? [])}::text::jsonb))
      `) as { n: number }[];
      if (kept!.n + size > unheld) return undefined;
      await tx`
        insert into catboat_file (name, who, size, at, unheld) values (${name}, ${String(who)}, ${size}, ${at}, ${at})
      `;
      return true;
    });
    if (fresh !== undefined) return { at, fresh };
    return held ? undefined : claim(name, who, size, unheld, await read(heldIn));
  }
  return fileRoutes(s, blobStore, options, {
    claim,
    unclaim: (name, at) => store.mutate((tx) => tx`delete from catboat_file where name = ${name} and unheld = ${at}`),
    due: (before) =>
      store.mutate(async (tx) => {
        const held = JSON.stringify(await heldIn(tx));
        const names = (await tx`
          select name from catboat_file
          where unheld <= ${before} and name not in (select jsonb_array_elements_text(${held}::text::jsonb))
          union select name from catboat_sweeping
        `) as { name: string }[];
        await tx`
          update catboat_file set unheld = null
          where unheld is not null and name in (select jsonb_array_elements_text(${held}::text::jsonb))
        `;
        await tx`
          update catboat_file set unheld = ${Date.now()}
          where unheld is null and name not in (select jsonb_array_elements_text(${held}::text::jsonb))
        `;
        return names.map((f) => f.name);
      }),
    needed: (name, before) => read((tx) => needed(tx, name, before)),
    forget: (name, before) =>
      store.mutate(async (tx) => {
        if (await needed(tx, name, before)) return false;
        await tx`delete from catboat_file where name = ${name}`;
        return true;
      }),
    isCopied: (name) =>
      read(async (tx) => ((await tx`select 1 from catboat_sweeping where name = ${name}`) as unknown[]).length > 0),
    copied: (name) => store.mutate((tx) => tx`insert into catboat_sweeping (name) values (${name})`),
    swept: (name) => store.mutate((tx) => tx`delete from catboat_sweeping where name = ${name}`),
    // one server sweeps at a time: another, whose turn comes meanwhile, leaves it to the one that is. A server that stops
    // lets go as its connection closes
    async alone(sweep) {
      const conn = await store.sql.reserve();
      try {
        const [mine] = (await conn`
          select pg_try_advisory_lock(hashtextextended(${`catboat sweeps ${store.schema}`}, 0)) as yes
        `) as { yes: boolean }[];
        if (mine!.yes) await sweep();
      } finally {
        await Promise.allSettled([conn`select pg_advisory_unlock_all()`]);
        await Promise.allSettled([conn.release()]);
      }
    },
    async bearer(pass) {
      const tried = await previews.get(s)?.(pass);
      return tried ? { who: tried.who, copy: tried.t } : verifyPgPass(store, s, pass, "file");
    },
  });
}

/** The things a doc says to someone, by key: what is answered says which have been added since. */
async function added(tx: TransactionSQL, me: Who, { doc, kind }: Pick<Write, "doc" | "kind">) {
  const keys = async () => {
    const rows = (await tx.unsafe(
      `select distinct to_jsonb(key)::text as key from ${qi(viewOf(doc))} where who::text = $1 and doc = $2 and kind = $3`,
      [String(me), doc, kind],
    )) as { key: string }[];
    return rows.map((r) => JSON.parse(r.key) as string | number);
  };
  const before = new Set((await keys()).map(String));
  return async () => (await keys()).filter((key) => !before.has(String(key)));
}

/** Whose hand a write is, as it is now, as `handOf` says on SQLite (`trail.ts`). */
async function handOfPg(tx: TransactionSQL, me: Who): Promise<Hand> {
  const [hand] = (await tx`
    select a.member as by, m.name as by_name, n.name as via from asks a join member m on m.id = a.member
    left join catboat_agent_name n on n.who = a.who where a.who = ${String(me)} limit 1
  `) as Hand[];
  return hand ?? NOBODY;
}

/** The audit trail (`trail`, on PostgreSQL). */
export function postgresTrail(appSql: PgAppSql = "", options: TrailOptions = {}) {
  const limit = limitOf(options);
  return {
    sql: async (tx: TransactionSQL) => {
      await tx.unsafe(trailTablesSql);
      await tx`
        insert into catboat_trail_limit (id, n) values (1, ${limit}) on conflict (id) do update set n = excluded.n
      `;
      return `${await evalAppSql(appSql, tx)}\n;\n${trailRulesSql}`;
    },
    serve(s: Catboat, store: PostgresDocStore) {
      store.recorded(async (me, w, tx) => {
        if (isStep(w)) return;
        const { by, by_name, via } = await handOfPg(tx, me);
        const put = async (key: string | number | null) => {
          const at = key == null ? null : JSON.stringify(both(key)[0]);
          await tx`
            insert into catboat_trail (who, by, by_name, via, op, doc, kind, key, fields)
            values (${String(me)}, ${by}, ${by_name}, ${via}, ${doing(w)}, ${w.doc}, ${w.kind}, ${at}::text::jsonb, ${kept(w, options)})
          `;
        };
        if (w.key != null) return () => put(w.key!);
        const since = await added(tx, me, w);
        return async () => {
          const [key, ...others] = await since();
          await put(key == null || others.length ? null : key);
        };
      });
      const { keep } = options;
      if (keep)
        hourly(s, "sweeping the trail", () =>
          store.mutate(async (tx) => {
            if (keep.days != null)
              await tx`
                delete from catboat_trail where at < to_char(
                  (now() - ${keep.days}::float8 * interval '1 day') at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')
              `;
            if (keep.rows != null)
              await tx`
                delete from catboat_trail where id not in (select id from catboat_trail order by id desc limit ${keep.rows})
              `;
          }),
        );
    },
  };
}

async function readThing(tx: TransactionSQL, me: Who, { doc, kind, key }: Thing) {
  const rows = (await tx.unsafe(
    `select fields::jsonb::text as fields from ${qi(viewOf(doc))}
     where who::text = $1 and doc = $2 and kind = $3 and to_jsonb(key) in ($4::text::jsonb, $5::text::jsonb) limit 1`,
    [String(me), doc, kind, ...both(key).map((k) => JSON.stringify(k))],
  )) as { fields: string | null }[];
  return rows[0];
}

async function kin(tx: TransactionSQL, who: string) {
  const links = (await tx`
    select member::text as member, 'agent/' || id as who from catboat_link
    where label is not null and member::text = coalesce(
      (select member::text from catboat_link where label is not null and 'agent/' || id = ${who}), ${who})
  `) as { member: string; who: string }[];
  const member = links[0]?.member ?? who;
  return { member, all: [member, ...links.map((l) => l.who)] };
}

/** The steps on one thing, of some: as a query is given them by `these`. */
const THESE = `who = any($1::text[]) and doc = $2 and kind = $3 and key in ($4::text::jsonb, $5::text::jsonb)`;
const these = (tx: TransactionSQL, whos: string[], { doc, kind, key }: Thing) => [
  tx.array(whos, "text"),
  doc,
  kind,
  ...both(key).map((k) => JSON.stringify(k)),
];

async function comesBack(tx: TransactionSQL, step: Thing & { id: number; who: string }) {
  const found = (await tx.unsafe(
    `select 1 from catboat_undo where ${THESE}
     and ((op = 'add' and undone = 1 and id <= $6) or (op = 'remove' and undone = 0 and id > $6)) limit 1`,
    [...these(tx, (await kin(tx, step.who)).all, step), step.id],
  )) as unknown[];
  return found.length > 0;
}

async function spendRemoved(tx: TransactionSQL, who: string, thing: Thing) {
  const { member, all } = await kin(tx, who);
  const others = all.filter((a) => a !== member && a !== who);
  await tx.unsafe(
    `update catboat_undo set who = $6, by = (select label from catboat_link where 'agent/' || id = catboat_undo.who)
     where ${THESE}`,
    [...these(tx, others, thing), member],
  );
  // asked once for every thing with a step: a doc many share has many, and the store may be a network away
  const steps = (await tx.unsafe(
    `select u.id, u.who, u.doc, u.kind, u.key::text as key from (
       select distinct who, kind, key from catboat_undo
       where doc = $2 and (op <> 'remove' or undone = 1) and not (${THESE})
     ) t join catboat_undo u on u.doc = $2 and u.who = t.who and u.kind = t.kind and u.key = t.key
       and (u.op <> 'remove' or u.undone = 1)
     where not exists (select 1 from ${qi(viewOf(thing.doc))} v
       where v.who::text = t.who and v.doc = $2 and v.kind = t.kind and to_jsonb(v.key) #>> '{}' = t.key #>> '{}')`,
    these(tx, all, thing),
  )) as (Thing & { id: number; who: string; key: string })[];
  for (const step of steps)
    if (!(await comesBack(tx, { ...step, key: JSON.parse(step.key) as string | number })))
      await tx`delete from catboat_undo where id = ${step.id}`;
}

const setAside = (tx: TransactionSQL, whos: string[], thing: Thing) =>
  tx.unsafe(`update catboat_undo set key = $6::text::jsonb where ${THESE}`, [
    ...these(tx, whos, thing),
    JSON.stringify(crypto.randomUUID()),
  ]);

async function settle(
  tx: TransactionSQL,
  who: string,
  thing: Thing,
  ...[before, after, named]: Parameters<typeof setBeside>
) {
  const asNow = setBeside(before, after, named);
  if (!asNow) return;
  const held = (await tx.unsafe(
    `select id, undo_data from catboat_undo where ${THESE} and op <> 'edit'`,
    these(tx, (await kin(tx, who)).all, thing),
  )) as { id: number; undo_data: string | null }[];
  for (const { id, undo_data } of held)
    await tx`update catboat_undo set undo_data = ${asNow(undo_data)} where id = ${id}`;
}

async function follow(tx: TransactionSQL, whos: string[], step: Step, key: string | number) {
  await setAside(tx, whos, { ...step, key });
  await tx.unsafe(
    `update catboat_undo set key = $7::text::jsonb where ${THESE} and ${
      step.op === "remove"
        ? `id <= $6 and id > coalesce((select max(id) from catboat_undo where ${THESE} and op = 'remove' and undone = 0 and id < $6), 0)`
        : `id >= $6 and id < coalesce((select min(id) from catboat_undo where ${THESE} and op = 'add' and id > $6), 2147483647)`
    }`,
    [...these(tx, whos, step), step.id, JSON.stringify(both(key)[0])],
  );
}

async function wouldBe(
  tx: TransactionSQL,
  store: PostgresDocStore,
  me: Who,
  w: Write,
  so: (tx: TransactionSQL) => Promise<boolean>,
) {
  let would = false;
  await tx
    .savepoint(async (sp) => {
      would = (await store.applyInTx(sp, me, w)) && (await so(sp));
      throw new Error("taken back");
    })
    .catch(() => {});
  return would;
}

async function hasView(tx: TransactionSQL, doc: string) {
  const [view] = (await tx`select to_regclass(${qi(viewOf(doc))}) is not null as is`) as { is: boolean }[];
  return view!.is;
}

async function nextStep(tx: TransactionSQL, me: Who, asked: Asked, over: number[]) {
  for (;;) {
    const [next] = (await tx.unsafe(
      `select u.id, u.who, u.doc, u.kind, u.key::text as key, u.op, u.undo_data, u.redo_data, o.by as whose
       from catboat_undo_of o join catboat_undo u on u.id = o.id where o.who = $1 and o.undone = $2
       order by o.id ${asked.back ? "desc" : "asc"} limit 1`,
      [String(me), asked.back ? 0 : 1],
    )) as (Step & { key: string })[];
    if (!next) throw noStep(asked.back, over);
    const step: Step = { ...next, key: JSON.parse(next.key) as string | number };
    if (!needsThing(step, asked.back) || ((await hasView(tx, step.doc)) && (await readThing(tx, me, step)))) {
      mustBeAsked(asked, step);
      return step;
    }
    over.push(step.id);
    await tx`delete from catboat_undo where id = ${step.id}`;
  }
}

export { undoOptionsOf as undoOptionsOfPg };

/** Keep an app's steps, and take them (`attachUndo`, on PostgreSQL). */
export function attachUndoPg(s: Catboat, store: PostgresDocStore, options: UndoOptions = {}) {
  const { max, skip } = undoBy(s, options);

  let dropped: Promise<unknown> = Promise.resolve();
  /** Drop the steps that are over, in a transaction of its own: the one that found them so is taken back. */
  function drop(ids: number[]) {
    if (!ids.length) return;
    const gone = store.mutate((tx) => tx`delete from catboat_undo where id = any(${ids}::int[])`);
    // one that couldn't be dropped is found over again when it is next come to
    dropped = Promise.allSettled([dropped, gone]).then(() => {});
  }
  s.onStop(async () => void (await dropped));

  async function take(tx: TransactionSQL, me: Who, step: Step, back: boolean) {
    const { doc, kind, key } = step;
    const who = String(me);
    const write = async (w: Write) => {
      const hooks = { withHooks: true, skipAround: around, skipRecorder: recorded };
      if (!(await store.applyInTx(tx, me, w, hooks))) throw new Over("its doc doesn't take it");
    };
    if (step.op === "edit") {
      const { fields: was } = (await readThing(tx, me, step))!;
      const again = { doc, kind, key, patch: patchOf(step, back, was) };
      await write(again);
      const now = await readThing(tx, me, step);
      if (now) await settle(tx, who, step, was, now.fields, namedBy(again));
    } else if (needsThing(step, back)) {
      mustBeAsLeft(step, (await readThing(tx, me, step))!.fields);
      await write({ doc, kind, key, fields: null });
      await spendRemoved(tx, who, step);
    } else {
      if (!(await hasView(tx, doc))) throw new Over("its doc is gone");
      const since = await added(tx, me, step);
      await write({ doc, kind, fields: askedWith(step) });
      const [made, ...others] = await since();
      if (made == null) throw new Over("it wasn't added");
      if (!others.length) await addedAgain(tx, me, step, made);
    }
  }

  async function addedAgain(tx: TransactionSQL, me: Who, step: Step, key: string | number) {
    const who = String(me);
    const thing = { doc: step.doc, kind: step.kind, key };
    let { fields } = (await readThing(tx, me, thing))!;
    const patch = leftOut(step, fields);
    try {
      if (patch.length)
        await tx.savepoint(async (sp) => {
          await store.applyInTx(sp, me, { ...thing, patch });
          const whole = await readThing(sp, me, thing);
          if (!whole) throw new No("it is hidden so");
          fields = whole.fields;
        });
    } catch (e) {
      if (!isPgAppRefusal(e)) throw e;
    }
    await settle(tx, who, step, step.undo_data, fields, NONE_NAMED);
    await tx`update catboat_undo set undo_data = ${fields} where id = ${step.id}`;
    if (String(key) !== String(step.key)) await follow(tx, (await kin(tx, who)).all, step, key);
  }

  const around: PgAround = async (me, w, run, tx) => {
    if (w.doc !== "undo") return run();
    const asked = askedOf(me, w);
    if (!asked) return;
    const over: number[] = [];
    let step: Step | undefined;
    try {
      step = await nextStep(tx, me, asked, over);
      await take(tx, me, step, asked.back);
      await run();
    } catch (e) {
      // one the app refuses in its own words may be taken later, or one the database couldn't take just then; any other is
      // over, or it would stay in the way
      if (step && (isOver(e) || !(isPgAppRefusal(e) || isPassing(e)))) over.push(step.id);
      drop(over);
      throw isOver(e) ? overNow(asked.back, e) : e;
    }
  };
  store.around(around);

  async function keep(tx: TransactionSQL, who: string, step: Thing & Pick<Step, "op" | "undo_data" | "redo_data">) {
    const { member, all } = await kin(tx, who);
    if (step.op === "add") await setAside(tx, all, step);
    await tx.unsafe(
      `delete from catboat_undo where who = any($1::text[]) and undone = 1 and ($6::boolean or (${THESE}))`,
      [...these(tx, all, step), who === member],
    );
    await tx`
      insert into catboat_undo (who, doc, kind, key, op, undo_data, redo_data)
      values (${who}, ${step.doc}, ${step.kind}, ${JSON.stringify(both(step.key)[0])}::text::jsonb, ${step.op},
        ${step.undo_data}, ${step.redo_data})
    `;
    await tx`
      delete from catboat_undo where id in (select id from (
        select id, row_number() over last as nth,
          sum(coalesce(octet_length(undo_data), 0) + coalesce(octet_length(redo_data), 0)) over last as held
        from catboat_undo where who = any(${all}::text[]) and undone = 0
        window last as (order by id desc)) s where nth > ${max} or nth > 1 and held > ${MOST_HELD})
    `;
  }

  const recorded: PgRecorded = async (me, w, tx) => {
    const { doc, kind, key } = w;
    if (skip.has(doc.split("/")[0]!)) return;
    const who = String(me);
    const op = doing(w);
    if (key == null) {
      const since = await added(tx, me, w);
      return async () => {
        const [made, ...others] = await since();
        if (made == null || others.length) return;
        const thing = { doc, kind, key: made };
        const gone = async (sp: TransactionSQL) => !(await readThing(sp, me, thing));
        if (!(await wouldBe(tx, store, me, { ...thing, fields: null }, gone))) return;
        const { fields } = (await readThing(tx, me, thing))!;
        await keep(tx, who, { ...thing, op, undo_data: fields, redo_data: JSON.stringify(w.fields ?? {}) });
      };
    }
    const thing = { doc, kind, key };
    const before = await readThing(tx, me, thing);
    if (!before) return;
    if (op === "remove")
      return async () => {
        if (await readThing(tx, me, thing)) return;
        await spendRemoved(tx, who, thing);
        const since = await added(tx, me, w);
        const one = async () => (await since()).length === 1;
        if (await wouldBe(tx, store, me, { doc, kind, fields: parseFields(before.fields) }, one))
          await keep(tx, who, { ...thing, op, undo_data: before.fields, redo_data: null });
      };
    const named = namedBy(w);
    return async () => {
      const after = await readThing(tx, me, thing);
      if (!after) return;
      await settle(tx, who, thing, before.fields, after.fields, named);
      const ways = eachWay(w, named, before.fields, after.fields);
      if (ways) await keep(tx, who, { ...thing, op, undo_data: ways[0], redo_data: ways[1] });
    };
  };
  store.recorded(recorded);
}

/** Undo around an app's SQL (`undo`, on PostgreSQL). */
export const postgresUndo = (appSql: PgAppSql = "", options: UndoOptions = {}) => ({
  sql: async (tx: TransactionSQL) => {
    await tx.unsafe(undoTablesSql);
    return `${await evalAppSql(appSql, tx)}\n;\n${undoRulesSql}`;
  },
  serve: (s: Catboat, store: PostgresDocStore) => attachUndoPg(s, store, options),
});
