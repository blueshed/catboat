// Notes which tables each write changes. A trigger on every table adds its name to a list that PostgreSQL keeps for the
// transaction (`catboat.touched`). A write that catboat didn't make, from `psql` say, is told to the servers by the same trigger.
import { createHash } from "node:crypto";

import type { SQL, TransactionSQL } from "bun";

import { checkIdent, quoteName } from "../sql.ts";

/** The triggers on each table: what its name ends with, what it is for, and whether it runs for each row. */
const TRIGGERS = [
  ["i", "insert", true],
  ["u", "update", true],
  ["d", "delete", true],
  ["t", "truncate", false],
] as const;

/** PostgreSQL cuts a longer name off, in bytes. */
const MAX_NAME = 63;

/** What the names of a table's triggers begin with. A long table name is hashed, or the four would be cut to the same name. */
function prefixFor(table: string) {
  const isLong = Buffer.byteLength(table) > MAX_NAME - "catboat_touched__i".length;
  return `catboat_touched_${isLong ? createHash("sha256").update(table).digest("hex").slice(0, 16) : table}`;
}

/** Put the triggers on every table in the schema, and take away any that are no longer right. */
export async function installPgTriggers(tx: SQL, schema: string, channel: string) {
  checkIdent(schema, "schema");
  checkIdent(channel, "channel");
  const inSchema = (name: string) => `${quoteName(schema)}.${quoteName(name)}`;
  await tx.unsafe(touchFunction(inSchema("catboat_touch"), channel));

  const tables = (await tx`
    select c.relname as name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind in ('r', 'p') and not c.relispartition
      and c.relname not in ('catboat_pass', 'catboat_preview')
    order by c.relname
  `) as { name: string }[];
  const prefixes = new Map(tables.map(({ name }) => [name, prefixFor(name)]));

  const right = new Set<string>();
  for (const { table, name, isOurs, isEnabled } of await touchTriggers(tx, schema)) {
    const prefix = prefixes.get(table);
    const isWanted = prefix != null && TRIGGERS.some(([suffix]) => name === `${prefix}_${suffix}`);
    if (isWanted && isOurs && isEnabled) right.add(`${table}:${name}`);
    else if (isWanted || isOurs) await tx.unsafe(`drop trigger ${quoteName(name)} on ${inSchema(table)}`);
  }

  for (const [table, prefix] of prefixes)
    for (const [suffix, op, isEachRow] of TRIGGERS) {
      const name = `${prefix}_${suffix}`;
      if (right.has(`${table}:${name}`)) continue;
      // asked in `when`, so that the function is called for the first row alone
      const scope = isEachRow
        ? `for each row when (${isNotNoted(`'${table.replaceAll("'", "''")}'`)})`
        : "for each statement";
      await tx.unsafe(`create trigger ${quoteName(name)} after ${op} on ${inSchema(table)}
        ${scope} execute function ${inSchema("catboat_touch")}()`);
    }
}

/** The SQL for whether a table isn't yet in the transaction's list. */
const isNotNoted = (table: string) =>
  `position(',' || ${table} || ',' in ',' || coalesce(current_setting('catboat.touched', true), '') || ',') = 0`;

const touchFunction = (name: string, channel: string) => `
  create or replace function ${name}()
  returns trigger language plpgsql as $$
  declare
    noted text := coalesce(current_setting('catboat.touched', true), '');
  begin
    if ${isNotNoted("TG_TABLE_NAME")} then
      perform set_config(
        'catboat.touched',
        case when noted = '' then TG_TABLE_NAME else noted || ',' || TG_TABLE_NAME end,
        true
      );
    end if;
    if coalesce(current_setting('catboat.in_write', true), '') <> '1' then
      perform pg_notify('${channel}', TG_TABLE_NAME);
    end if;
    return null;
  end;
  $$;
`;

/** The triggers in the schema that are named as these are, and whether each calls this schema's own function. */
const touchTriggers = async (tx: SQL, schema: string) =>
  (await tx`
    select c.relname as table, t.tgname as name,
      (p.proname = 'catboat_touch' and pn.nspname = ${schema}) as "isOurs",
      t.tgenabled = 'O' as "isEnabled"
    from pg_trigger t
    join pg_class c on c.oid = t.tgrelid
    join pg_namespace n on n.oid = c.relnamespace
    join pg_proc p on p.oid = t.tgfoid
    join pg_namespace pn on pn.oid = p.pronamespace
    where n.nspname = ${schema} and not t.tgisinternal and t.tgparentid = 0 and t.tgname ~ '^catboat_touched_'
  `) as { table: string; name: string; isOurs: boolean; isEnabled: boolean }[];

/** The tables that this transaction has changed so far. */
export const readTouched = async (tx: TransactionSQL) => {
  const [row] = (await tx`select coalesce(current_setting('catboat.touched', true), '') as touched`) as {
    touched: string;
  }[];
  return row!.touched.split(",").filter(Boolean);
};
