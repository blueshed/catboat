// A copy of a schema, for an assembly to be tried on: its tables and rows, with no link in it that opens anything, and dropped
// when it is done with.
import { randomBytes } from "node:crypto";

import type { SQL } from "bun";

import { copyMadePg, migratedPg } from "./postgres-made.ts";
import { checkIdent, qi } from "./postgres-sql.ts";
import { sealer } from "./seal.ts";

const TRIAL_CLEARED = new Set([
  "catboat_trail",
  "catboat_undo",
  "catboat_session",
  "catboat_account",
  "catboat_auth",
  "catboat_pass",
  "catboat_preview",
  "catboat_present_instance",
  "catboat_compute_lead",
]);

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
  const qFrom = qi(fromSchema);
  const qTrial = qi(trialSchema);
  const { seal } = sealer(secret);

  await sql.begin("isolation level repeatable read", async (tx) => {
    await tx.unsafe(`drop schema if exists ${qTrial} cascade`);
    await tx.unsafe(`create schema ${qTrial}`);
    const tables = (await tx`
      select c.relname as name
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${fromSchema} and c.relkind in ('r', 'p') and not c.relispartition
      order by c.relname
    `) as { name: string }[];

    const createdSeqs = new Set<string>();
    for (const { name } of tables) {
      const qT = qi(name);
      await tx.unsafe(`create table ${qTrial}.${qT} (like ${qFrom}.${qT} including all)`);
      // Detach any serial nextval() defaults that still reference sequences in `fromSchema` and bind ownership to the column.
      const defaults = (await tx`
        select a.attname as col, s.relname as seq
        from pg_attrdef d
        join pg_attribute a on a.attrelid = d.adrelid and a.attnum = d.adnum
        join pg_class c on c.oid = d.adrelid
        join pg_namespace n on n.oid = c.relnamespace
        join pg_depend u on u.classid = 'pg_attrdef'::regclass and u.objid = d.oid and u.refclassid = 'pg_class'::regclass
        join pg_class s on s.oid = u.refobjid and s.relkind = 'S'
        where n.nspname = ${trialSchema} and c.relname = ${name} and pg_get_expr(d.adbin, d.adrelid) ~* '^nextval\\('
      `) as { col: string; seq: string }[];
      for (const { col, seq } of defaults) {
        const qSeq = `${qTrial}.${qi(seq)}`;
        await tx.unsafe(`create sequence if not exists ${qSeq} owned by ${qTrial}.${qT}.${qi(col)}`);
        await tx.unsafe(
          `alter table ${qTrial}.${qT} alter column ${qi(col)} set default nextval('${qSeq.replaceAll("'", "''")}'::regclass)`,
        );
        createdSeqs.add(seq);
      }
      if (!TRIAL_CLEARED.has(name)) {
        // Copy non-generated columns explicitly so tables with `GENERATED ALWAYS AS (...) STORED` copy cleanly.
        const copyCols = (await tx`
          select a.attname as col
          from pg_attribute a
          join pg_class c on c.oid = a.attrelid
          join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = ${trialSchema} and c.relname = ${name}
            and a.attnum > 0 and not a.attisdropped and a.attgenerated = ''
          order by a.attnum
        `) as { col: string }[];
        if (copyCols.length) {
          const colList = copyCols.map((c) => qi(c.col)).join(", ");
          await tx.unsafe(
            `insert into ${qTrial}.${qT} (${colList}) overriding system value select ${colList} from ${qFrom}.${qT}`,
          );
        }
      }
    }

    // Sync identity and serial sequences inside `trialSchema`.
    const seqCols = (await tx`
      select c.relname as tbl, a.attname as col
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${trialSchema} and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
        and (a.attidentity <> '' or exists (
          select 1 from pg_attrdef d where d.adrelid = c.oid and d.adnum = a.attnum
            and pg_get_expr(d.adbin, d.adrelid) ~* '^nextval\\('
        ))
    `) as { tbl: string; col: string }[];
    for (const { tbl, col } of seqCols) {
      const [sRow] = (await tx`select pg_get_serial_sequence(${`${qTrial}.${qi(tbl)}`}, ${col}) as seq`) as {
        seq: string | null;
      }[];
      if (sRow?.seq) {
        await tx.unsafe(
          `select setval($1::regclass, greatest(max(${qi(col)}), 1), max(${qi(col)}) is not null) from ${qTrial}.${qi(tbl)}`,
          [sRow.seq],
        );
      }
    }

    // Recreate foreign keys pointing within `trialSchema` (not back to `fromSchema`): read from `fromSchema`, where a
    // key names its table alone, and made in `trialSchema`, where that name is the copy's.
    await tx.unsafe(`set local search_path to ${qFrom}`);
    const fks = (await tx`
      select c.relname as tbl, con.conname as name, pg_get_constraintdef(con.oid) as def
      from pg_constraint con
      join pg_class c on c.oid = con.conrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${fromSchema} and con.contype = 'f' and con.conparentid = 0
      order by c.relname, con.conname
    `) as { tbl: string; name: string; def: string }[];
    const migrated = await migratedPg(tx, fromSchema);
    await tx.unsafe(`set local search_path to ${qTrial}`);
    for (const fk of fks)
      await tx.unsafe(`alter table ${qTrial}.${qi(fk.tbl)} add constraint ${qi(fk.name)} ${fk.def}`);

    // Scrub every `token` column in any cloned table so no production link opens anything in the trial.
    const tokenTables = (await tx`
      select c.relname as tbl
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${trialSchema} and c.relkind = 'r' and a.attname = 'token' and a.attnum > 0 and not a.attisdropped
    `) as { tbl: string }[];
    for (const { tbl } of tokenTables) {
      const ids = (await tx.unsafe(`select ctid::text as cid from ${qTrial}.${qi(tbl)} where token is not null`)) as {
        cid: string;
      }[];
      for (const { cid } of ids) {
        const fake = seal(`copy.${randomBytes(16).toString("hex")}`)!;
        await tx.unsafe(`update ${qTrial}.${qi(tbl)} set token = $1 where ctid = $2::tid`, [fake, cid]);
      }
    }

    // nor is a member's credential, though sealed, any draft's to read
    if (tables.some((t) => t.name === "catboat_compute_credential"))
      await tx.unsafe(`update ${qTrial}.catboat_compute_credential set value = ''`);

    if (trialRole) {
      const qRole = qi(trialRole);
      // Transfer ownership of the schema and every cloned table/sequence to `trialRole` so migrations and view remakes
      // (`ALTER TABLE`, `DROP VIEW`, `CREATE INDEX`, etc.) succeed cleanly while `trialRole` holds zero live privileges.
      await tx.unsafe(`alter schema ${qTrial} owner to ${qRole}`);
      for (const { name } of tables) await tx.unsafe(`alter table ${qTrial}.${qi(name)} owner to ${qRole}`);
      for (const seqName of createdSeqs) await tx.unsafe(`alter sequence ${qTrial}.${qi(seqName)} owner to ${qRole}`);
      await tx.unsafe(`set local role ${qRole}`);
    }
    await copyMadePg(tx, migrated);
  });
}

/** Drop an isolated `trial_*` schema and every object inside it. */
export async function dropTrialSchema(sql: SQL, trialSchema: string) {
  checkIdent(trialSchema, "trialSchema");
  if (!trialSchema.startsWith("trial_")) throw new Error("refusing to drop non-trial schema");
  await sql.unsafe(`drop schema if exists ${qi(trialSchema)} cascade`);
}
