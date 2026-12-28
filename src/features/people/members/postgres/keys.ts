// The secret that a store's links are encrypted with (`LINK_KEY`), at a start on PostgreSQL (`src/features/people/members/keys.ts` is
// SQLite's). A start stops if the secret doesn't open the store's links, and encrypts those that were kept before there was one.
// PostgreSQL is never told the secret.
import type { TransactionSQL } from "bun";

import { quoteName } from "../../../../store/postgres/sql.ts";
import { SEALED_BUT_NO_KEY, sealedWithAnother, sealer } from "../../../../store/sqlite/who/seal.ts";

type Kept = { token: string; isLive: boolean };
const isEncrypted = (kept: string) => kept.startsWith("sealed.");

/** Do this for the members' own links. */
export const encryptMemberLinks = (tx: TransactionSQL, secret: string) => encryptIn(tx, secret, "catboat_link", "true");

/** Do this for the links that the app keeps in tables of its own, once the view `link` says which they are; and encrypt each
 * credential that was given to compute. */
export async function encryptAppLinks(tx: TransactionSQL, secret: string) {
  const tables = (await tx`
    select c.relname as name
    from pg_attribute a
    join pg_class c on c.oid = a.attrelid
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = current_schema() and c.relkind in ('r', 'p')
      and c.relname not in ('catboat_link', 'catboat_session')
      and a.attname = 'token' and a.atttypid in ('text'::regtype, 'varchar'::regtype) and not a.attisdropped
  `) as { name: string }[];
  for (const { name } of tables) await encryptIn(tx, secret, name, "token in (select token from link)");
  await encryptCredentials(tx, secret);
}

async function encryptIn(tx: TransactionSQL, secret: string, table: string, which: string) {
  const { seal, unseal, sealed } = sealer(secret);
  const all = (await tx.unsafe(`
    select distinct token,
      coalesce(to_jsonb(t) ->> 'until', '9') > to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as "isLive"
    from ${quoteName(table)} t where token is not null and ${which}
  `)) as Kept[];
  const unopened = all.filter(
    ({ token, isLive }) => isLive && isEncrypted(token) && (!sealed || unseal(token) == null),
  );
  if (unopened.length) throw new Error(sealed ? sealedWithAnother(unopened.length) : SEALED_BUT_NO_KEY);
  if (!sealed) return;
  for (const { token } of all)
    if (!isEncrypted(token))
      await tx.unsafe(`update ${quoteName(table)} set token = $1 where token = $2`, [seal(token), token]);
}

async function encryptCredentials(tx: TransactionSQL, secret: string) {
  const { seal, sealed } = sealer(secret);
  const [{ hasTable }] = (await tx`select to_regclass('catboat_compute_credential') is not null as "hasTable"`) as [
    { hasTable: boolean },
  ];
  if (!hasTable || !sealed) return;
  const plain = (await tx`
    select distinct value from catboat_compute_credential where value not like 'sealed.%'
  `) as { value: string }[];
  for (const { value } of plain)
    await tx`update catboat_compute_credential set value = ${seal(value)} where value = ${value}`;
}
