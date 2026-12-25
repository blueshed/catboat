// Files, the trail and undo on PostgreSQL (`catboat/postgres`): what each does is said in `files.ts`, `trail.ts` and
// `undo.ts`, whose words and rules these use; here is what they ask of the store.
import type { TransactionSQL } from "bun";

import { both, type Catboat, viewOf, type Who } from "./catboat.ts";
import filesTablesSql from "./files.pg.sql" with { type: "text" };
import { addresses, fileRoutes, type FilesOptions, type Store } from "./files.ts";
import { type Hand, handOf, type InWrite, type Keeping } from "./in-write.ts";
import { issuePgPass, verifyPgPass } from "./postgres-pass.ts";
import { qi, rowsPg } from "./postgres-sql.ts";
import { type PgAround, type PgRecorded, type PostgresDocStore, reading, valuesIn } from "./postgres-store.ts";
import { soon } from "./step.ts";
import { hooksOf } from "./store.ts";
import trailRulesSql from "./trail.pg.rules.sql" with { type: "text" };
import trailTablesSql from "./trail.pg.sql" with { type: "text" };
import { limitOf, trailing, type TrailOptions, trimming } from "./trail.ts";
import undoRulesSql from "./undo.pg.rules.sql" with { type: "text" };
import undoTablesSql from "./undo.pg.sql" with { type: "text" };
import { undoBy, undoing, type UndoOptions, type UndoStep } from "./undo.ts";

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
export const previewCopies = new WeakMap<Catboat, (pass: string) => Promise<{ who: Who; t: Catboat } | undefined>>();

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
      const tried = await previewCopies.get(s)?.(pass);
      return tried ? { who: tried.who, copy: tried.t } : verifyPgPass(store, s, pass, "file");
    },
  });
}

/** Inside a write on PostgreSQL (`in-write.ts`). */
const inPostgres = (tx: TransactionSQL, store: PostgresDocStore): InWrite => {
  const rows = rowsPg(tx);
  return {
    rows,
    key: (n) => `$${n}::text::jsonb`,
    names: (n) => `(select jsonb_array_elements_text($${n}::text::jsonb))`,
    kept: (key) => (key == null ? null : JSON.stringify(key)),
    has: async (doc) =>
      (await rows<{ is: boolean }>(`select to_regclass($1) is not null as is`, qi(viewOf(doc))))[0]!.is,
    keys: async (me, { doc, kind }) =>
      (
        await rows<{ key: string | number }>(
          `select distinct to_jsonb(key) as key from ${qi(viewOf(doc))} where who::text = $1 and doc = $2 and kind = $3`,
          ...[String(me), doc, kind],
        )
      ).map((r) => r.key),
    thing: async (me, { doc, kind, key }) =>
      (
        await rows<{ fields: string | null }>(
          `select fields::jsonb::text as fields from ${qi(viewOf(doc))}
           where who::text = $1 and doc = $2 and kind = $3 and to_jsonb(key) in ($4::text::jsonb, $5::text::jsonb) limit 1`,
          ...[String(me), doc, kind, ...both(key).map((k) => JSON.stringify(k))],
        )
      )[0],
    hand: async (me) => (await rows<Hand>(handOf("= $1"), String(me)))[0],
    write: (me, w) => store.applyInTx(tx, me, w),
    within: (work) => tx.savepoint((sp) => soon(work(inPostgres(sp, store)))),
  };
};

/** What a store on PostgreSQL is told to record, to keep it. */
const keptOnPostgres =
  (store: PostgresDocStore, keep: Keeping): PgRecorded =>
  async (me, w, tx) => {
    const after = await soon(keep(inPostgres(tx, store), me, w));
    return after && (() => soon(after()));
  };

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
      store.recorded(keptOnPostgres(store, trailing(options)));
      trimming(s, options, (work) => store.mutate((tx) => soon(work(inPostgres(tx, store)))));
    },
  };
}

/** Keep an app's steps, and take them (`attachUndo`, on PostgreSQL). */
export function attachUndoPg(s: Catboat, store: PostgresDocStore, options: UndoOptions = {}) {
  let dropped: Promise<unknown> = Promise.resolve();
  const { around, keeping } = undoing(
    {
      next: (t, me, back) =>
        t.rows<UndoStep>(
          `select u.*, o.by as whose from catboat_undo_of o join catboat_undo u on u.id = o.id
           where o.who = $1 and o.undone = $2 order by o.id ${back ? "desc" : "asc"} limit 1`,
          ...[String(me), back ? 0 : 1],
        ),
      // asked once for them all: a doc many share has many, and the store may be a network away
      gone: async (t, doc, steps) => {
        const gone = await t.rows<{ id: number }>(
          `select u.id from catboat_undo u where u.id in (select jsonb_array_elements_text($1::text::jsonb)::int)
           and not exists (select 1 from ${qi(viewOf(doc))} v
             where v.who::text = u.who and v.doc = $2 and v.kind = u.kind and to_jsonb(v.key) #>> '{}' = u.key #>> '{}')`,
          ...[JSON.stringify(steps.map((step) => step.id)), doc],
        );
        const ids = new Set(gone.map((g) => g.id));
        return steps.filter((step) => ids.has(step.id));
      },
      drop(ids) {
        const gone = store.mutate((tx) => tx`delete from catboat_undo where id = any(${ids}::int[])`);
        // one that couldn't be dropped is found over again when it is next come to
        dropped = Promise.allSettled([dropped, gone]);
      },
    },
    undoBy(s, options),
  );
  s.onStop(async () => void (await dropped));
  const taking: PgAround = (me, w, run, tx) =>
    soon(
      around(inPostgres(tx, store), me, w, run, (who, again) =>
        store.applyInTx(tx, who, again, { withHooks: true, skipAround: taking, skipRecorder: kept }),
      ),
    );
  const kept = keptOnPostgres(store, keeping);
  store.around(taking);
  store.recorded(kept);
}

/** Undo around an app's SQL (`undo`, on PostgreSQL). */
export const postgresUndo = (appSql: PgAppSql = "", options: UndoOptions = {}) => ({
  sql: async (tx: TransactionSQL) => {
    await tx.unsafe(undoTablesSql);
    return `${await evalAppSql(appSql, tx)}\n;\n${undoRulesSql}`;
  },
  serve: (s: Catboat, store: PostgresDocStore) => attachUndoPg(s, store, options),
});
