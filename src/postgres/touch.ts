// Which tables a write on PostgreSQL changed (docs/spec.md, runtime 8): a trigger on each table notes its name in the
// transaction, and tells the other servers of a write that isn't catboat's own.
import { createHash } from "node:crypto";

import type { SQL, TransactionSQL } from "bun";

import { checkIdent, qi } from "../postgres-sql.ts";

/** The four change-tracking triggers installed per base table: suffix, SQL event, and whether it fires per row. */
const TOUCH_TRIGGERS = [
  ["i", "insert", true],
  ["u", "update", true],
  ["d", "delete", true],
  ["t", "truncate", false],
] as const;

/** Install `catboat_touch` and per-table change-tracking triggers on every base table in `schema`. */
export async function installPgTriggers(tx: SQL, schema: string, channel: string) {
  checkIdent(schema, "schema");
  checkIdent(channel, "channel");
  const qSchema = qi(schema);
  await tx.unsafe(`
    create or replace function ${qSchema}.catboat_touch()
    returns trigger language plpgsql as $$
    declare
      cur text := coalesce(current_setting('catboat.touched', true), '');
    begin
      if position(',' || TG_TABLE_NAME || ',' in ',' || cur || ',') = 0 then
        perform set_config(
          'catboat.touched',
          case when cur = '' then TG_TABLE_NAME else cur || ',' || TG_TABLE_NAME end,
          true
        );
      end if;
      if coalesce(current_setting('catboat.in_write', true), '') <> '1' then
        perform pg_notify('${channel}', TG_TABLE_NAME);
      end if;
      return null;
    end;
    $$;
  `);
  const tables = (await tx`
    select c.relname as name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind in ('r', 'p') and not c.relispartition
      and c.relname not in ('catboat_pass', 'catboat_preview')
    order by c.relname
  `) as { name: string }[];
  // Postgres cuts a name at 63 bytes, which would make these four the same: a long one is said by its hash
  const wanted = new Map<string, string>();
  for (const { name } of tables) {
    const long = Buffer.byteLength(name) > 63 - "catboat_touched__i".length;
    const heard = `catboat_touched_${long ? createHash("sha256").update(name).digest("hex").slice(0, 16) : name}`;
    wanted.set(name, heard);
  }
  const existing = (await tx`
    select c.relname as tbl, t.tgname as name,
      (p.proname = 'catboat_touch' and pn.nspname = ${schema}) as ours,
      t.tgenabled = 'O' as enabled
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    join pg_namespace pn on pn.oid = p.pronamespace
    where n.nspname = ${schema} and not t.tgisinternal and t.tgparentid = 0 and t.tgname ~ '^catboat_touched_'
  `) as { tbl: string; name: string; ours: boolean; enabled: boolean }[];
  const kept = new Set<string>();
  for (const { tbl, name, ours, enabled } of existing) {
    const heard = wanted.get(tbl);
    const expected = heard != null && TOUCH_TRIGGERS.some(([s]) => name === `${heard}_${s}`);
    if (expected && ours && enabled) kept.add(`${tbl}:${name}`);
    else if (expected || ours) await tx.unsafe(`drop trigger ${qi(name)} on ${qSchema}.${qi(tbl)}`);
  }
  for (const [name, heard] of wanted) {
    const qTable = `${qSchema}.${qi(name)}`;
    const safeName = name.replaceAll("'", "''");
    for (const [suffix, op, eachRow] of TOUCH_TRIGGERS) {
      const trigName = `${heard}_${suffix}`;
      if (kept.has(`${name}:${trigName}`)) continue;
      const scope = eachRow
        ? `for each row
        when (position(',${safeName},' in ',' || coalesce(current_setting('catboat.touched', true), '') || ',') = 0)`
        : "for each statement";
      await tx.unsafe(`
        create trigger ${qi(trigName)} after ${op} on ${qTable}
        ${scope}
        execute function ${qSchema}.catboat_touch();
      `);
    }
  }
}

/** The tables noted so far in a transaction. */
export const readTouched = async (tx: TransactionSQL) => {
  const [r] = (await tx`select coalesce(current_setting('catboat.touched', true), '') as t`) as { t: string }[];
  return r!.t ? r!.t.split(",").filter(Boolean) : [];
};
