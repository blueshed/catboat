// The members of an app on PostgreSQL. `src/members/members.ts` is SQLite's, and says what is made, in what order, and
// why; it is the same here.
import { randomBytes } from "node:crypto";

import type { SQL, TransactionSQL } from "bun";

import { type Migrations, migrationsOn } from "../core/store.ts";
import { USES_ACCOUNTS } from "../people/links.ts";
import { dropMadePg, evalAppSql, makingPg, type PgAppSql } from "../postgres/migrations.ts";
import { checkIdent, lockSchema, quoteName } from "../postgres/sql.ts";
import { installPgTriggers } from "../postgres/touched.ts";
import { linkOpensPg } from "../postgres/who.ts";
import { NO_LINK, SEALED_BUT_NO_KEY, sealedWithAnother, sealer } from "../sqlite/seal.ts";
import membersRulesSql from "./members.pg.rules.sql" with { type: "text" };
import membersViewsSql from "./members.pg.sql" with { type: "text" };
import membersTablesSql from "./members.pg.tables.sql" with { type: "text" };
import type { Agent } from "./members.ts";

export type PostgresMembersOptions = {
  /** The schema the app is in (default: `"public"`). */
  schema?: string;
  /** The first member's link (`ROOT_TOKEN`). */
  root: string;
  /** What links are encrypted with, if they are (`LINK_KEY`). */
  secret?: string;
  /** The first member's name (default: `"Root"`). */
  owner?: string;
  /** The channel that servers tell each other of changes on, by `LISTEN` and `NOTIFY` (default: `catboat_<schema>`). */
  channel?: string;
  /** The app's migrations. Each is run once, and what it makes stays. */
  migrations?: Migrations;
  /** Run before them, at every start. An app whose assemblies are from before migrations has them made migrations here. */
  beforeMigrate?: (tx: TransactionSQL) => Promise<void>;
  /** Whether people sign in with accounts (default: `false`). If they have, a start without this is refused. */
  accounts?: boolean;
};

/** Makes an app's views and rules again: in its own schema, or in a copy of it, which tells no page of a change. */
export type PostgresRemake = ((tx: TransactionSQL, copy?: string) => Promise<void>) & {
  schema: string;
  secret: string;
};

/** Make the view `docs`, which is every doc's own view (`doc_…`), one after another. */
export async function rebuildPgDocsView(tx: SQL, schema: string) {
  checkIdent(schema, "schema");
  const inSchema = (name: string) => `${quoteName(schema)}.${quoteName(name)}`;
  const views = (await tx`
    select c.relname as name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind = 'v' and c.relname ~ '^doc_[a-z][a-z0-9_]*$'
    order by c.relname
  `) as { name: string }[];
  const selects = views.map(
    ({ name }) => `select who::text, doc::text, kind::text, to_jsonb(key), fields::jsonb from ${inSchema(name)}`,
  );
  const none = "select null::text, null::text, null::text, null::jsonb, null::jsonb where false";
  await tx.unsafe(`drop view if exists ${inSchema("docs")}`);
  await tx.unsafe(
    `create view ${inSchema("docs")} (who, doc, kind, key, fields) as ${selects.join(" union all ") || none}`,
  );
}

/** Put members in a schema, around the app's SQL. It answers a function that makes the views and rules again. */
export async function postgresMembers(
  sql: SQL,
  appSql: PgAppSql,
  {
    schema = "public",
    root,
    secret = "",
    owner = "Root",
    channel = `catboat_${schema}`,
    migrations = {},
    beforeMigrate,
    accounts = false,
  }: PostgresMembersOptions,
): Promise<PostgresRemake> {
  checkIdent(schema, "schema");
  checkIdent(channel, "channel");
  if (!root?.trim()) throw new Error("ROOT_TOKEN is required to seed the first member");

  /** Drop what the last start made, and make catboat's views, which the app's read. */
  async function makeSharedViews(tx: TransactionSQL, on: string) {
    await tx.unsafe(`set local search_path to ${quoteName(on)}`);
    await dropMadePg(tx, on);
    await tx.unsafe(membersViewsSql);
  }

  async function remake(tx: TransactionSQL, copy?: string) {
    const on = copy ?? schema;
    await makeSharedViews(tx, on);
    await makingPg(tx, on, async () => {
      const views = await evalAppSql(appSql, tx);
      if (views.trim()) await tx.unsafe(views);
      await tx.unsafe(membersRulesSql);
      if (!(await linkOpensPg(tx, on))) throw new Error(NO_LINK);
      await rebuildPgDocsView(tx, on);
    });
    if (!copy) await installPgTriggers(tx, schema, channel);
  }

  async function runMigrations(tx: TransactionSQL) {
    await makeSharedViews(tx, schema);
    await beforeMigrate?.(tx);
    for (const [name, text] of Object.entries({ ...migrationsOn(appSql), ...migrations })) {
      const [hasRun] = (await tx`select 1 from catboat_forward where name = ${name}`) as unknown[];
      if (hasRun) continue;
      await tx`insert into catboat_forward (name) values (${name})`;
      await tx.unsafe(text);
    }
  }

  async function checkSignIn(tx: TransactionSQL) {
    const [usesAccounts] = (await tx`select 1 from catboat_auth where mode = 'accounts'`) as unknown[];
    if (usesAccounts && !accounts) throw new Error(USES_ACCOUNTS);
  }

  await sql.begin(async (tx) => {
    await tx.unsafe(`set local lock_timeout = '10s'`);
    // servers that start together take turns
    await lockSchema(tx, schema);
    await tx.unsafe(`create schema if not exists ${quoteName(schema)}`);
    await tx.unsafe(`set local search_path to ${quoteName(schema)}`);
    await tx.unsafe(membersTablesSql);
    await checkSignIn(tx);
    await encryptMemberLinks(tx, secret);
    await seatFirstMemberPg(tx, root, secret, owner);
    await runMigrations(tx);
    await remake(tx);
    await encryptAppLinks(tx, secret);
  });

  return Object.assign(remake, { schema, secret });
}

// The first member on PostgreSQL, whom nobody invited (`src/members/members.ts` is SQLite's). Their link, and
// their agent's, are encrypted here, so PostgreSQL is never told either the link or the secret.

type OwnLink = { id: number; token: string };

/** Make the first member, if the store has none, and make `root` their link. If it was another, they are signed out everywhere, and
 * the account they signed in with is no longer theirs. Links are encrypted before this, so theirs is compared as it is kept. */
async function seatFirstMemberPg(tx: TransactionSQL, root: string, secret: string, name: string) {
  const { seal } = sealer(secret);
  const kept = seal(root)!;
  const giveLink = () => tx`insert into catboat_link (token, member, label, until) values (${kept}, 1, null, null)`;

  const [member] = (await tx`select id from member where id = 1`) as unknown[];
  if (!member) {
    await tx`insert into member (id, name, inviter, agent) values (1, ${name}, null, 0)`;
    // the number was given here, so PostgreSQL is told where to count on from
    await tx`
      select setval(pg_get_serial_sequence(format('%I.member', current_schema()), 'id'),
        greatest((select coalesce(max(id), 1) from member), 1))
    `;
    await giveLink();
    return;
  }
  const [link] = (await tx`select id, token from catboat_link where member = 1 and label is null`) as OwnLink[];
  if (!link) return void (await giveLink());
  if (link.token === kept) return;
  await tx`update catboat_link set token = ${kept}, until = null where id = ${link.id}`;
  await tx`delete from catboat_account where member = 1`;
  await tx`delete from catboat_session where member = 1`;
}

/** The address of an agent of theirs, as `agentDoor` answers it on SQLite. */
export async function agentDoorPg(tx: TransactionSQL, secret: string, { name, token }: Agent) {
  const { seal, unseal } = sealer(secret);
  if (token) {
    const kept = seal(token)!;
    await tx`delete from catboat_link where member = 1 and label = ${name} and token <> ${kept}`;
    const [found] = (await tx`select 1 from catboat_link where token = ${kept}`) as unknown[];
    if (!found) await tx`insert into catboat_link (token, member, label) values (${kept}, 1, ${name})`;
    await tx`update catboat_link set until = null where token = ${kept}`;
    return `/mcp/${token}`;
  }
  const [working] = (await tx`
    select token from catboat_link
    where member = 1 and label is not null
      and (until is null or until > to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
    order by id limit 1
  `) as { token: string }[];
  if (working) return `/mcp/${unseal(working.token)}`;
  const fresh = randomBytes(16).toString("hex");
  await tx`insert into catboat_link (token, member, label) values (${seal(fresh)!}, 1, ${name})`;
  return `/mcp/${fresh}`;
}

// The secret that a store's links are encrypted with (`LINK_KEY`), at a start on PostgreSQL (`src/members/members.ts` is
// SQLite's). A start stops if the secret doesn't open the store's links, and encrypts those that were kept before there was one.
// PostgreSQL is never told the secret.

type Kept = { token: string; isLive: boolean };
const isEncrypted = (kept: string) => kept.startsWith("sealed.");

/** Do this for the members' own links. */
const encryptMemberLinks = (tx: TransactionSQL, secret: string) => encryptIn(tx, secret, "catboat_link", "true");

/** Do this for the links that the app keeps in tables of its own, once the view `link` says which they are; and encrypt each
 * credential that was given to compute. */
async function encryptAppLinks(tx: TransactionSQL, secret: string) {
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
