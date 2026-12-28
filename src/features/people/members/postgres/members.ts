// The members of an app on PostgreSQL. `src/features/people/members/members.ts` is SQLite's, and says what is made, in what order, and
// why; it is the same here.
import type { SQL, TransactionSQL } from "bun";

import { dropMadePg, evalAppSql, makingPg, type PgAppSql } from "../../../../store/postgres/migrations.ts";
import { checkIdent, quoteName } from "../../../../store/postgres/sql.ts";
import { lockSchema } from "../../../../store/postgres/transaction.ts";
import { linkOpensPg } from "../../../../store/postgres/who/links.ts";
import { installPgTriggers } from "../../../../store/postgres/write/touched.ts";
import { NO_LINK } from "../../../../store/sqlite/who/seal.ts";
import { type Migrations, migrationsOn } from "../../../../store/store.ts";
import { USES_ACCOUNTS } from "../../links/links.ts";
import { seatFirstMemberPg } from "./first-member.ts";
import { encryptAppLinks, encryptMemberLinks } from "./keys.ts";
import membersRulesSql from "./members.pg.rules.sql" with { type: "text" };
import membersViewsSql from "./members.pg.sql" with { type: "text" };
import membersTablesSql from "./members.pg.tables.sql" with { type: "text" };

export { agentDoorPg } from "./first-member.ts";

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
