// A copy of a schema, for an assembly to be tried on: its tables and rows, with no link in it that opens anything, and dropped
// when it is done with.
import { randomBytes } from "node:crypto";

import type { SQL, TransactionSQL } from "bun";

import { copyMadePg, migratedPg } from "../../store/postgres/migrations.ts";
import { checkIdent, quoteName } from "../../store/postgres/sql.ts";
import { sealer } from "../../store/sqlite/who/seal.ts";
import { CLEARED } from "../trial/catboat-tables.ts";

const TRIAL_NAME_RE = /^trial_(bg|pv)_([0-9a-z]+)_[0-9a-f]{12}$/;

/** Generate a timestamped trial schema name (`trial_bg_<base36sec>_<hex>` or `trial_pv_<base36sec>_<hex>`) so
 * orphaned schemas from crashed processes can be swept safely without an extra bookkeeping table. */
export function makeTrialSchemaName(kind: "bg" | "pv", nowMs = Date.now()): string {
  const sec = Math.floor(nowMs / 1000).toString(36);
  return `trial_${kind}_${sec}_${randomBytes(6).toString("hex")}`;
}

/** Sweep orphaned `trial_bg_*` / `trial_pv_*` schemas older than their respective TTLs. One that can't be dropped is
 * said, and the rest are. */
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
    const m = TRIAL_NAME_RE.exec(name);
    if (!m) continue;
    const createdMs = Number.parseInt(m[2]!, 36) * 1000;
    const maxAge = m[1] === "bg" ? bgMaxAgeMs : pvMaxAgeMs;
    if (nowMs - createdMs < maxAge) continue;
    try {
      await dropTrialSchema(sql, name);
      dropped.push(name);
    } catch (e) {
      console.error(`${name} couldn't be dropped:`, (e as Error).message);
    }
  }
  return dropped;
}

/** A copy being made, in `tx`: from one schema to another. */
type Copying = { tx: TransactionSQL; from: string; to: string };

/** Clone all base tables, constraints, foreign keys, sequences, non-sensitive rows, and what migrations made, from `fromSchema` into an
 * isolated `trial_*` schema inside one `REPEATABLE READ` snapshot, scrubbing every `token` column with fake copy
 * tokens and optionally transferring ownership to `trialRole`. A partitioned table is copied as one plain table. */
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
    // nor is a member's credential, though sealed, any draft's to read
    if (tables.includes("catboat_compute_credential"))
      await tx.unsafe(`update ${quoteName(trialSchema)}.catboat_compute_credential set value = ''`);
    if (trialRole) await giveTo(copying, trialRole, tables, sequences);
    await copyMadePg(tx, migrated);
  });
}

/** A schema's tables, by name. */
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

/** Make a table as it is, with no row in it. */
const copyShape = ({ tx, from, to }: Copying, table: string) =>
  tx.unsafe(
    `create table ${quoteName(to)}.${quoteName(table)} (like ${quoteName(from)}.${quoteName(table)} including all)`,
  );

/** Detach any serial `nextval()` defaults of a copied table that still reference sequences of the schema it is from, and
 * bind ownership to the column. Answers the sequences made. */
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
    const its = `${quoteName(to)}.${quoteName(seq)}`;
    await tx.unsafe(`create sequence if not exists ${its} owned by ${at}.${quoteName(col)}`);
    await tx.unsafe(
      `alter table ${at} alter column ${quoteName(col)} set default nextval('${its.replaceAll("'", "''")}'::regclass)`,
    );
  }
  return defaults.map(({ seq }) => seq);
}

/** Copy a table's rows, naming each column that isn't generated, so one with `generated always as (...) stored` is copied. */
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

/** Put each identity and serial sequence of the copy past the rows it has. */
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
    const [its] = (await tx`select pg_get_serial_sequence(${at}, ${col}) as seq`) as { seq: string | null }[];
    if (its?.seq)
      await tx.unsafe(
        `select setval($1::regclass, greatest(max(${quoteName(col)}), 1), max(${quoteName(col)}) is not null) from ${at}`,
        [its.seq],
      );
  }
}

/** A schema's foreign keys, read with it alone in the search path: each names its table without a schema, so that, made
 * with the copy's in the path, it points within the copy. */
const foreignKeysOf = async (tx: TransactionSQL, schema: string) =>
  (await tx`
    select c.relname as "table", con.conname as name, pg_get_constraintdef(con.oid) as def
    from pg_constraint con
    join pg_class c on c.oid = con.conrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and con.contype = 'f' and con.conparentid = 0
    order by c.relname, con.conname
  `) as { table: string; name: string; def: string }[];

/** Put words of the copy's own in every `token` column, so no link of the app's opens anything in it. */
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

/** Give the schema, and every table and sequence in it, to `role`, and go on as it: migrations and view remakes (`alter
 * table`, `drop view`, `create index`) work there, while the role holds nothing of the live schema. */
async function giveTo({ tx, to }: Copying, role: string, tables: Iterable<string>, sequences: Iterable<string>) {
  await tx.unsafe(`alter schema ${quoteName(to)} owner to ${quoteName(role)}`);
  for (const name of tables)
    await tx.unsafe(`alter table ${quoteName(to)}.${quoteName(name)} owner to ${quoteName(role)}`);
  for (const name of sequences)
    await tx.unsafe(`alter sequence ${quoteName(to)}.${quoteName(name)} owner to ${quoteName(role)}`);
  await tx.unsafe(`set local role ${quoteName(role)}`);
}

/** Drop an isolated `trial_*` schema and every object inside it. */
export async function dropTrialSchema(sql: SQL, trialSchema: string) {
  checkIdent(trialSchema, "trialSchema");
  if (!trialSchema.startsWith("trial_")) throw new Error("refusing to drop non-trial schema");
  await sql.unsafe(`drop schema if exists ${quoteName(trialSchema)} cascade`);
}
