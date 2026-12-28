// A copy of the app's schema, `trial_…`, for an assembly to be made live on: for its trial (`bg`), and for each Preview of it
// (`pv`). Nothing in the copy lets anyone into the app: each link in it is replaced, every credential is empty, and the tables
// that say who did what, or how people sign in, have no rows.
import { randomBytes } from "node:crypto";

import type { SQL, TransactionSQL } from "bun";

import { copyMadePg, migratedPg } from "../../store/postgres/migrations.ts";
import { checkIdent, quoteName } from "../../store/postgres/sql.ts";
import { sealer } from "../../store/sqlite/who/seal.ts";
import { isPassing } from "../../store/write.ts";
import { CLEARED } from "../schema/catboat-tables.ts";

const TRIAL_NAME_RE = /^trial_(bg|pv)_([0-9a-z]+)_[0-9a-f]{12}$/;

/** Name a copy `trial_<kind>_<when>_<random>`, where `when` is seconds in base 36. A server that is lost can't drop its copies,
 * and another tells how old each is by its name alone. */
export function makeTrialSchemaName(kind: "bg" | "pv", nowMs = Date.now()): string {
  const seconds = Math.floor(nowMs / 1000).toString(36);
  return `trial_${kind}_${seconds}_${randomBytes(6).toString("hex")}`;
}

/** Drop the copies that are older than any still in use, and answer their names. One that can't be dropped is logged. */
export async function sweepTrialSchemas(
  sql: SQL,
  {
    bgMaxAgeMs = 15 * 60_000,
    pvMaxAgeMs = 25 * 60 * 60_000,
    nowMs = Date.now(),
  }: { bgMaxAgeMs?: number; pvMaxAgeMs?: number; nowMs?: number } = {},
): Promise<string[]> {
  const rows = (await sql`
    select nspname as name from pg_namespace where nspname like 'trial_%' order by nspname
  `) as { name: string }[];
  const dropped: string[] = [];
  for (const { name } of rows) {
    const [, kind, seconds] = TRIAL_NAME_RE.exec(name) ?? [];
    if (!seconds) continue;
    const ageMs = nowMs - Number.parseInt(seconds, 36) * 1000;
    if (ageMs < (kind === "bg" ? bgMaxAgeMs : pvMaxAgeMs)) continue;
    try {
      await dropTrialSchema(sql, name);
      dropped.push(name);
    } catch (e) {
      console.error(`${name} couldn't be dropped:`, (e as Error).message);
    }
  }
  return dropped;
}

/** A copy being made, in the transaction `tx`, of the schema `from`. */
type Copying = { tx: TransactionSQL; from: string; to: string };

/** Copy a schema: its tables, their rows, sequences and constraints, and what its migrations made. It is read as it is at one
 * moment. The foreign keys come after the rows, so that the tables can be filled in any order. A partitioned table becomes
 * one plain table. The copy is then `trialRole`'s, if one is given. */
export async function cloneTrialSchema(
  sql: SQL,
  fromSchema: string,
  trialSchema: string,
  { secret = "", trialRole }: { secret?: string; trialRole?: string } = {},
) {
  checkIdent(fromSchema, "fromSchema");
  checkIdent(trialSchema, "trialSchema");
  if (!trialSchema.startsWith("trial_")) throw new Error("trial schema name must start with trial_");
  if (trialRole) checkIdent(trialRole, "trialRole");

  await sql.begin("isolation level repeatable read", async (tx) => {
    const copying = { tx, from: fromSchema, to: trialSchema };
    await tx.unsafe(`drop schema if exists ${quoteName(trialSchema)} cascade`);
    await tx.unsafe(`create schema ${quoteName(trialSchema)}`);
    const tables = await tablesOf(tx, fromSchema);
    const sequences = new Set<string>();
    for (const table of tables) {
      await copyShape(copying, table);
      for (const name of await copySequences(copying, table)) sequences.add(name);
      if (!CLEARED.includes(table)) await copyRows(copying, table);
    }
    await moveSequencesOn(copying);
    await tx.unsafe(`set local search_path to ${quoteName(fromSchema)}`);
    const keys = await foreignKeysOf(tx, fromSchema);
    const migrated = await migratedPg(tx, fromSchema);
    await tx.unsafe(`set local search_path to ${quoteName(trialSchema)}`);
    for (const { table, name, def } of keys)
      await tx.unsafe(
        `alter table ${quoteName(trialSchema)}.${quoteName(table)} add constraint ${quoteName(name)} ${def}`,
      );
    await replaceTokens(copying, secret);
    if (tables.includes("catboat_compute_credential"))
      await tx.unsafe(`update ${quoteName(trialSchema)}.catboat_compute_credential set value = ''`);
    if (trialRole) await giveTo(copying, trialRole, tables, sequences);
    await copyMadePg(tx, migrated);
  });
}

/** The names of a schema's tables, without the partitions of one. */
async function tablesOf(tx: TransactionSQL, schema: string) {
  const tables = (await tx`
    select c.relname as name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind in ('r', 'p') and not c.relispartition
    order by c.relname
  `) as { name: string }[];
  return tables.map(({ name }) => name);
}

/** Make a table in the copy, with its columns, checks and indexes, and no rows. */
const copyShape = ({ tx, from, to }: Copying, table: string) =>
  tx.unsafe(
    `create table ${quoteName(to)}.${quoteName(table)} (like ${quoteName(from)}.${quoteName(table)} including all)`,
  );

/** Give each `serial` column of a copied table a sequence of the copy's own, and answer their names. The column still takes its
 * numbers from the app's sequence until this is done. */
async function copySequences({ tx, to }: Copying, table: string) {
  const at = `${quoteName(to)}.${quoteName(table)}`;
  const defaults = (await tx`
    select a.attname as col, s.relname as seq
    from pg_attrdef d
    join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
    join pg_class c on c.oid = d.adrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_depend u on u.classid = 'pg_attrdef'::regclass and u.objid = d.oid and u.refclassid = 'pg_class'::regclass
    join pg_class s on s.oid = u.refobjid and s.relkind = 'S'
    where n.nspname = ${to} and c.relname = ${table} and pg_get_expr(d.adbin, d.adrelid) ~* '^nextval\\('
  `) as { col: string; seq: string }[];
  for (const { col, seq } of defaults) {
    const sequence = `${quoteName(to)}.${quoteName(seq)}`;
    await tx.unsafe(`create sequence if not exists ${sequence} owned by ${at}.${quoteName(col)}`);
    await tx.unsafe(
      `alter table ${at} alter column ${quoteName(col)} set default nextval('${sequence.replaceAll("'", "''")}'::regclass)`,
    );
  }
  return defaults.map(({ seq }) => seq);
}

/** Copy a table's rows. A generated column is left out, as PostgreSQL works it out and won't be given it. */
async function copyRows({ tx, from, to }: Copying, table: string) {
  const columns = (await tx`
    select a.attname as col
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${to} and c.relname = ${table}
      and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
    order by a.attnum
  `) as { col: string }[];
  if (!columns.length) return;
  const list = columns.map(({ col }) => quoteName(col)).join(", ");
  await tx.unsafe(
    `insert into ${quoteName(to)}.${quoteName(table)} (${list}) overriding system value select ${list} from ${quoteName(from)}.${quoteName(table)}`,
  );
}

/** Move each of the copy's sequences past the highest number in its column. */
async function moveSequencesOn({ tx, to }: Copying) {
  const columns = (await tx`
    select c.relname as tbl, a.attname as col
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${to} and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
      and (a.attidentity <> '' or exists (
        select 1 from pg_attrdef d where d.adrelid = c.oid and d.adnum = a.attnum
          and pg_get_expr(d.adbin, d.adrelid) ~* '^nextval\\('
      ))
  `) as { tbl: string; col: string }[];
  for (const { tbl, col } of columns) {
    const at = `${quoteName(to)}.${quoteName(tbl)}`;
    const [found] = (await tx`select pg_get_serial_sequence(${at}, ${col}) as seq`) as { seq: string | null }[];
    if (found?.seq)
      await tx.unsafe(
        `select setval($1::regclass, greatest(max(${quoteName(col)}), 1), max(${quoteName(col)}) is not null) from ${at}`,
        [found.seq],
      );
  }
}

/** A schema's foreign keys. They are read with that schema in the search path, so that none names its table's schema: made
 * again with the copy in the path, each points within the copy. */
const foreignKeysOf = async (tx: TransactionSQL, schema: string) =>
  (await tx`
    select c.relname as "table", con.conname as name, pg_get_constraintdef(con.oid) as def
    from pg_constraint con
    join pg_class c on c.oid = con.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and con.contype = 'f' and con.conparentid = 0
    order by c.relname, con.conname
  `) as { table: string; name: string; def: string }[];

/** Replace every link. Each is in a column named `token`, whether the table is catboat's or the app's. */
async function replaceTokens({ tx, to }: Copying, secret: string) {
  const { seal } = sealer(secret);
  const tables = (await tx`
    select c.relname as name
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${to} and c.relkind = 'r' and a.attname = 'token' and a.attnum > 0 and not a.attisdropped
  `) as { name: string }[];
  for (const { name } of tables) {
    const at = `${quoteName(to)}.${quoteName(name)}`;
    const rows = (await tx.unsafe(`select ctid::text as "row" from ${at} where token is not null`)) as {
      row: string;
    }[];
    for (const { row } of rows)
      await tx.unsafe(`update ${at} set token = $1 where ctid = $2::tid`, [
        seal(`copy.${randomBytes(16).toString("hex")}`)!,
        row,
      ]);
  }
}

/** Make `role` the owner of the copy and all in it, and go on as that role: only an owner may alter a table or drop a view, and
 * this role can do nothing in the app's own schema. */
async function giveTo({ tx, to }: Copying, role: string, tables: Iterable<string>, sequences: Iterable<string>) {
  await tx.unsafe(`alter schema ${quoteName(to)} owner to ${quoteName(role)}`);
  for (const name of tables)
    await tx.unsafe(`alter table ${quoteName(to)}.${quoteName(name)} owner to ${quoteName(role)}`);
  for (const name of sequences)
    await tx.unsafe(`alter sequence ${quoteName(to)}.${quoteName(name)} owner to ${quoteName(role)}`);
  await tx.unsafe(`set local role ${quoteName(role)}`);
}

/** Drop a copy, and all in it. */
export async function dropTrialSchema(sql: SQL, trialSchema: string) {
  checkIdent(trialSchema, "trialSchema");
  if (!trialSchema.startsWith("trial_")) throw new Error("refusing to drop non-trial schema");
  const drop = () => sql.unsafe(`drop schema if exists ${quoteName(trialSchema)} cascade`);
  // somebody may be reading it still, on another server too, and PostgreSQL ends one of two that wait for each other
  await drop().catch((e: unknown) => {
    if (!isPassing(e)) throw e;
    return drop();
  });
}
