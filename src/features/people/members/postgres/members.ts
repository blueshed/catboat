// The trust network on PostgreSQL (`src/features/people/members/members.ts` is SQLite's): the members' tables, the first member and their link, and
// the views and triggers over them, the app's among them, made again at each start.
import { randomBytes } from "node:crypto";

import type { SQL, TransactionSQL } from "bun";

import { dropMadePg, evalAppSql, makingPg, type PgAppSql } from "../../../../store/postgres/migrations.ts";
import { checkIdent, quoteName } from "../../../../store/postgres/sql.ts";
import { lockSchema } from "../../../../store/postgres/transaction.ts";
import { linkOpensPg } from "../../../../store/postgres/who/links.ts";
import { installPgTriggers } from "../../../../store/postgres/write/touched.ts";
import { NO_LINK, SEALED_BUT_NO_KEY, sealedWithAnother, sealer } from "../../../../store/sqlite/who/seal.ts";
import type { Migrations } from "../../../../store/store.ts";
import { USES_ACCOUNTS } from "../../links/links.ts";
import type { Agent } from "../members.ts";
import membersRulesSql from "./members.pg.rules.sql" with { type: "text" };
import membersViewsSql from "./members.pg.sql" with { type: "text" };
import membersTablesSql from "./members.pg.tables.sql" with { type: "text" };

/** Rebuild the union `docs` view across every `doc_*` view in `schema`. */
export async function rebuildPgDocsView(tx: SQL, schema: string) {
  checkIdent(schema, "schema");
  const qSchema = quoteName(schema);
  const views = (await tx`
    select c.relname as name
    from pg_class c
    join pg_namespace n on n.oid = c.relnamespace
    where n.nspname = ${schema} and c.relkind = 'v' and c.relname ~ '^doc_[a-z][a-z0-9_]*$'
    order by c.relname
  `) as { name: string }[];
  await tx.unsafe(`drop view if exists ${qSchema}.docs`);
  if (!views.length) {
    await tx.unsafe(`
      create view ${qSchema}.docs (who, doc, kind, key, fields) as
      select null::text, null::text, null::text, null::jsonb, null::jsonb where false
    `);
    return;
  }
  const union = views
    .map(
      ({ name }) =>
        `select who::text, doc::text, kind::text, to_jsonb(key), fields::jsonb from ${qSchema}.${quoteName(name)}`,
    )
    .join(" union all ");
  await tx.unsafe(`create view ${qSchema}.docs (who, doc, kind, key, fields) as ${union}`);
}

export type PostgresMembersOptions = {
  /** Target Postgres schema (default: `"public"`). */
  schema?: string;
  /** First member's sign-in link (`ROOT_TOKEN`). Required. */
  root: string;
  /** Secret used to seal links in-process (`LINK_KEY`). */
  secret?: string;
  /** First member's display name (default: `"Root"`). */
  owner?: string;
  /** `LISTEN`/`NOTIFY` channel for installed triggers (default: `catboat_<schema>`). */
  channel?: string;
  /** The app's migrations, each run once, by its name: what they make is made once, and stays. */
  migrations?: Migrations;
  /** Optional one-time hook run inside `migrate(tx)` before `migrations` (used to promote legacy live assembly SQL). */
  beforeMigrate?: (tx: TransactionSQL) => Promise<void>;
  /** Whether its people sign in with accounts (default: `false`): where they have, a start without is refused. */
  accounts?: boolean;
};

/** Makes the app's docs and rules again, in its own schema, or in a copy of it (`copy`), which tells no page of a change. */
export type PostgresRemake = ((tx: TransactionSQL, copy?: string) => Promise<void>) & {
  schema: string;
  secret: string;
};

/** The door of an agent of the first member's, as `agentDoor` (`src/features/people/members/members.ts`) says it on SQLite. Its token is sealed here,
 * so `LINK_KEY` is never sent to PostgreSQL. */
export async function agentDoorPg(tx: TransactionSQL, secret: string, { name, token }: Agent) {
  const { seal, unseal } = sealer(secret);
  if (token) {
    const kept = seal(token)!;
    await tx`delete from catboat_link where member = 1 and label = ${name} and token <> ${kept}`;
    const [there] = (await tx`select 1 from catboat_link where token = ${kept}`) as unknown[];
    if (!there) await tx`insert into catboat_link (token, member, label) values (${kept}, 1, ${name})`;
    await tx`update catboat_link set until = null where token = ${kept}`;
    return `/mcp/${token}`;
  }
  const [first] = (await tx`
    select token from catboat_link
    where member = 1 and label is not null
      and (until is null or until > to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'))
    order by id limit 1
  `) as { token: string }[];
  if (first) return `/mcp/${unseal(first.token)}`;
  const fresh = randomBytes(16).toString("hex");
  await tx`insert into catboat_link (token, member, label) values (${seal(fresh)!}, 1, ${name})`;
  return `/mcp/${fresh}`;
}

/** Create Postgres trust-network tables, seed owner `ROOT_TOKEN` (sealed in Bun, never passing `LINK_KEY` to PG),
 * run the app's migrations and its SQL, create `link`, `doc_members`, `docs`, and install change-tracking triggers. */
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
  if (!root || !root.trim()) throw new Error("ROOT_TOKEN is required to seed the first member");
  const { seal, unseal, sealed } = sealer(secret);
  const qSchema = quoteName(schema);

  // As a start on SQLite does: each link `table` holds is kept encrypted where a secret is said, one from before there
  // was a secret too, and a start stops where it holds one this secret can't open.
  const keepSealed = async (tx: TransactionSQL, table: string, where: string) => {
    const qTable = `${qSchema}.${quoteName(table)}`;
    const kept = (await tx.unsafe(`
      select distinct token, coalesce(to_jsonb(t) ->> 'until', '9') > to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"') as live
      from ${qTable} t where token is not null and ${where}
    `)) as { token: string; live: boolean }[];
    const closed = kept.filter((k) => k.live && k.token.startsWith("sealed.") && (!sealed || unseal(k.token) == null));
    if (closed.length) throw new Error(sealed ? sealedWithAnother(closed.length) : SEALED_BUT_NO_KEY);
    if (!sealed) return;
    for (const { token } of kept)
      if (!token.startsWith("sealed."))
        await tx.unsafe(`update ${qTable} set token = $1 where token = $2`, [seal(token), token]);
  };

  /** A credential given to compute before a secret was said is sealed with it, as a link is. */
  const keepCredentials = async (tx: TransactionSQL) => {
    const [{ kept }] = (await tx`select to_regclass('catboat_compute_credential') is not null as kept`) as [
      { kept: boolean },
    ];
    if (!kept || !sealed) return;
    const said = (await tx`select distinct value from catboat_compute_credential where value not like 'sealed.%'`) as {
      value: string;
    }[];
    for (const { value } of said)
      await tx`update catboat_compute_credential set value = ${seal(value)} where value = ${value}`;
  };

  /** Drop what the last start made, and replace catboat's views where they stand, as the app's read them. */
  const beginAgain = async (tx: TransactionSQL, on: string) => {
    await tx.unsafe(`set local search_path to ${quoteName(on)}`);
    await dropMadePg(tx, on);
    await tx.unsafe(membersViewsSql);
  };

  const remakeViews = async (tx: TransactionSQL, copy?: string) => {
    const on = copy ?? schema;
    await beginAgain(tx, on);
    await makingPg(tx, on, async () => {
      const own = await evalAppSql(appSql, tx);
      if (own.trim()) await tx.unsafe(own);
      await tx.unsafe(membersRulesSql);
      if (!(await linkOpensPg(tx, on))) throw new Error(NO_LINK);
      await rebuildPgDocsView(tx, on);
    });
    if (!copy) await installPgTriggers(tx, schema, channel);
  };

  /** Run the app's migrations, each once. They read catboat's views, and find none that a start makes besides: `link`, say,
   * may be the app's own. */
  const migrate = async (tx: TransactionSQL) => {
    await beginAgain(tx, schema);
    await beforeMigrate?.(tx);
    for (const [name, text] of Object.entries(migrations)) {
      const [ran] = (await tx`select 1 from catboat_forward where name = ${name}`) as unknown[];
      if (ran) continue;
      await tx`insert into catboat_forward (name) values (${name})`;
      await tx.unsafe(text);
    }
  };

  await sql.begin(async (tx) => {
    await tx.unsafe(`set local lock_timeout = '10s'`);
    await lockSchema(tx, schema);
    await tx.unsafe(`create schema if not exists ${qSchema}`);
    await tx.unsafe(`set local search_path to ${qSchema}`);
    await tx.unsafe(membersTablesSql);
    const marked = (await tx`select 1 from catboat_auth where mode = 'accounts'`) as unknown[];
    if (!accounts && marked.length) throw new Error(USES_ACCOUNTS);
    const sealedRoot = seal(root)!;
    const existing = (await tx`select id from member where id = 1`) as { id: number }[];
    if (!existing.length) {
      await tx`insert into member (id, name, inviter, agent) values (1, ${owner}, null, 0)`;
      await tx`select setval(pg_get_serial_sequence(${`${qSchema}.member`}, 'id'), greatest((select coalesce(max(id), 1) from member), 1))`;
      await tx`insert into catboat_link (token, member, label, until) values (${sealedRoot}, 1, null, null)`;
    } else {
      const linkRow = (await tx`select id, token from catboat_link where member = 1 and label is null`) as {
        id: number;
        token: string;
      }[];
      await keepSealed(tx, "catboat_link", "true");
      if (!linkRow.length) {
        await tx`insert into catboat_link (token, member, label, until) values (${sealedRoot}, 1, null, null)`;
      } else if (linkRow[0]!.token !== sealedRoot) {
        await tx`update catboat_link set token = ${sealedRoot}, until = null where id = ${linkRow[0]!.id}`;
        // another ROOT_TOKEN signs them out; the same one, sealed for the first time, doesn't
        if (linkRow[0]!.token !== root) {
          await tx`delete from catboat_account where member = 1`;
          await tx`delete from catboat_session where member = 1`;
        }
      }
    }
    await migrate(tx);
    await remakeViews(tx);
    const others = (await tx`
      select c.relname as name
      from pg_attribute a
      join pg_class c on c.oid = a.attrelid
      join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${schema} and c.relkind in ('r', 'p') and c.relname not in ('catboat_link', 'catboat_session')
        and a.attname = 'token' and a.atttypid in ('text'::regtype, 'varchar'::regtype) and not a.attisdropped
    `) as { name: string }[];
    for (const { name } of others) await keepSealed(tx, name, `token in (select token from ${qSchema}.link)`);
    await keepCredentials(tx);
  });

  return Object.assign(remakeViews, { schema, secret });
}
