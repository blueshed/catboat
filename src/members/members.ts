// The members of an app: who they are, their links, and what each may do to the others. `members(db, sql, { root })` puts them in a
// store, around the app's own SQL.
//
// The order matters, as the app's views read catboat's, and catboat's rules are on views that the app may have made its own:
//
//   1. the tables (`tables.ts`), each made once
//   2. catboat's views: `asks`, which says who is asking, and those in `members.sql`
//   3. the app's SQL, and its assemblies'
//   4. the rules of a write to the doc `members` (`members.rules.sql`), with `link` and `doc_members` if the app has none of its own
//   5. `docs`, made from the view of every doc
//
// 2 to 5 are dropped and made again at every start, so what they are is what this code says.
import type { Database } from "bun:sqlite";

import { type Migrations, migrationsOn, type SQL } from "../core/store.ts";
import { enforceEncrypted, linkTables } from "../sqlite/links.ts";
import { has, inOne, making, migrations } from "../sqlite/migrations.ts";
import { checkLink, plain, SEALED_BUT_NO_KEY, sealedWithAnother, seals } from "../sqlite/seal.ts";
import { foldCase, quote } from "../sqlite/sql.ts";
import rules from "./members.rules.sql" with { type: "text" };
import views from "./members.sql" with { type: "text" };
import { makeMemberTables } from "./tables.ts";

export { enforceEncrypted };
export type { Migrations, SQL };

export type Options = {
  /** What links are encrypted with, if they are (`LINK_KEY`). It is the one given to `catboat(db, secret)`. */
  secret?: string;
  /** The first member's link. The app gives it, as nobody is there yet to invite them. */
  root: string;
  /** What is put in `member.said` for the first member, as an invitation is for the others: `{ front: 1 }`, say. */
  owner?: object;
  /** The app's migrations. Each is run once, and what it makes stays. */
  migrations?: Migrations;
};

/** The SQL that a start runs, in its order: steps 2 to 4 above. */
export type Parts = Iterable<string>;

/** Make a store's views and rules again, or those of a copy of it. Tables, and what is in them, aren't touched. */
export const makeAgain = (on: Database, parts: Parts) =>
  on.transaction(() => {
    making(on, () => {
      for (const part of parts) if (part.trim()) on.run(part);
      docs(on);
    });
    checkLink(on);
    enforceEncrypted(on);
  })();

/** Make the view `docs`, which is every doc's own view (`doc_…`), one after another. It is what says which docs somebody can read. A
 * doc is written through its own view. */
export function docs(on: Database) {
  const all = on
    .query<{ name: string }, []>(
      `select name from sqlite_master where type = 'view' and name glob 'doc_*' order by name`,
    )
    .all();
  const union = all.map(({ name }) => `select who, doc, kind, key, fields from ${quote(name)}`).join(" union all ");
  on.run(`drop view if exists docs`);
  on.run(`create view docs (who, doc, kind, key, fields) as ${union}`);
}

/** The view `asks`: everyone who can ask for a doc (`who`), and the member they ask for. A member asks for themself. An agent with a
 * member's link asks for that member, and may do what they may, except with links. Where the store has cells to compute, a member's
 * doc sources ask too, as an agent, so that no cell is told a link. */
const asks = (hasCompute: boolean) => `create view asks (who, member, agent) as
select id, id, agent from member
union all
select 'agent/' || id, member, 1 from catboat_link where label is not null
${hasCompute ? "union all select 'compute/' || id, id, 1 from member where not agent" : ""};`;

/** What links are encrypted with in a copy of the store, if they are in the store. It is another secret, so that no link in a copy
 * opens the app. */
const COPY_SECRET = crypto.randomUUID();

/** Put members in a store, around the app's SQL. It answers a function that makes the views and rules again (`makeAgain`), on this
 * store or on a copy of it, which is how an assembly is tried. */
export function members(db: Database, sql: SQL, { secret, root, owner = {}, migrations: appMigrations = {} }: Options) {
  const isEncrypted = checkKeys(db, { root, secret });
  // with no secret, `encrypt` and `decrypt` are taken out of the SQL, so any program that reads SQLite can read the store
  const written = (text: string) => (isEncrypted ? text : plain(text));
  const runOnce = migrations(db);
  makeMemberTables(db, runOnce);

  // a store with no cells has `asks` as it was before there were any, and reads no more for it
  const hasCompute = has(db, "catboat_cell");
  // so that who a doc source is can be found without reading every member
  if (hasCompute) db.run(`create index if not exists catboat_member_compute on member ('compute/' || id)`);
  const shared = asks(hasCompute) + views;
  const appSql = typeof sql === "string" ? () => sql : sql;
  function* partsOn(on: Database) {
    yield written(shared);
    yield written(appSql(on));
    yield written(rules);
  }
  const remake = Object.assign((on: Database) => makeAgain(on, partsOn(on)), {
    /** Make a copy of the store ready to be made again. */
    ready: (on: Database) => void seals(on, secret && COPY_SECRET),
    /** The SQL that it runs, in order. */
    parts: (on: Database) => [...partsOn(on)],
    /** The secret that links are encrypted with in a copy, for a trial in another process to use too. */
    seal: secret ? COPY_SECRET : undefined,
  });

  // An app's migrations can read catboat's views, and none that comes after them: `link`, say, may be the app's own. If any of this
  // fails, all of it is undone, and the store is as it was. A migration's SQL keeps its `encrypt` and `decrypt`, as a secret may be
  // given later, when it won't be run again.
  const once = { ...migrationsOn(sql), ...appMigrations };
  inOne(db, () => {
    making(db, () => db.run(written(shared)));
    for (const [name, text] of Object.entries(once)) runOnce(name, text);
    remake(db);
  });

  if (isEncrypted) encryptLinks(db);
  seatFirstMember(db, root, owner);
  giveLinks(db);
  return remake;
}

// The first member, whom nobody invited. The app gives their link (`ROOT_TOKEN`), and may give an agent of theirs one too.
// Everybody else is given a link when they are invited.

/** Make the first member, if the store has none, and make `root` their link. If it was another, they are signed out everywhere, and
 * the account they signed in with is no longer theirs. */
function seatFirstMember(db: Database, root: string, owner: object) {
  db.run(`insert into member (id, name, said) values (1, 'Root', ?) on conflict do nothing`, [JSON.stringify(owner)]);
  for (const table of ["catboat_session", "catboat_account"])
    db.run(
      `delete from ${table} where member = 1
        and not exists (select 1 from catboat_link where member = 1 and label is null and token = encrypt(?))`,
      [root],
    );
  const { changes } = db.run(`update catboat_link set token = encrypt(?) where member = 1 and label is null`, [root]);
  if (!changes) db.run(`insert into catboat_link (token, member) values (encrypt(?), 1)`, [root]);
}

/** Give a link to each member who has neither that nor an account. Where people sign in with accounts, it is an invitation, and ends
 * after a week. */
function giveLinks(db: Database) {
  db.run(
    `insert into catboat_link (token, member, until)
     select encrypt(lower(hex(randomblob(16)))), id,
       iif(
         exists (select 1 from catboat_auth where mode = 'accounts') and not m.agent and m.id <> 1,
         strftime('%Y-%m-%dT%H:%M:%SZ', 'now', '+7 days'),
         null
       )
     from member m
     where not exists (select 1 from catboat_link where member = m.id and label is null)
       and not exists (select 1 from catboat_account where member = m.id)`,
  );
}

/** An agent of the first member's: its name, and its link if the app gives one, as it gives theirs. */
export type Agent = { name: string; token?: string };

/** The address of that agent's MCP endpoint, `/mcp/<token>`. The token is the one given, which replaces the agent's last and doesn't
 * end. If none is given, it is that of the first agent of theirs whose link still works, or a new one. */
export function agentDoor(db: Database, { name, token }: Agent) {
  if (token) {
    db.run(`delete from catboat_link where member = 1 and label = ? and decrypt(token) is not ?`, [name, token]);
    if (!db.query(`select 1 from catboat_link where decrypt(token) = ?`).get(token))
      db.run(`insert into catboat_link (token, member, label) values (encrypt(?), 1, ?)`, [token, name]);
    db.run(`update catboat_link set until = null where decrypt(token) = ?`, [token]);
    return `/mcp/${token}`;
  }
  const working = db.query<{ token: string }, []>(
    `select decrypt(token) token from catboat_link where member = 1 and label is not null
       and (until is null or until > strftime('%Y-%m-%dT%H:%M:%SZ')) order by id limit 1`,
  );
  const fresh = db.query<{ token: string }, [string]>(
    `insert into catboat_link (token, member, label) values (encrypt(lower(hex(randomblob(16)))), 1, ?)
       returning decrypt(token) token`,
  );
  return `/mcp/${(working.get() ?? fresh.get(name)!).token}`;
}

// The secret that a store's links are encrypted with (`LINK_KEY`), at a start: whether it is the right one, and links that were kept
// before there was one.

/** Tables of links that are all members'. In a table of the app's own, a token is a link only if the view `link` gives it. The second
 * is the name the first had before 0.4.0. */
const MEMBER_LINKS = ["catboat_link", "member_link"];
/** Tables with a `token` that isn't a link. */
const SESSIONS = ["catboat_session", "member_session"];

/** Refuse a start with no `root`, or with a `secret` that doesn't open the store's links, before anything in the store is changed.
 * It answers whether links are encrypted. */
export function checkKeys(on: Database, { root, secret = "" }: Pick<Options, "root" | "secret">) {
  if (!root) throw new Error("ROOT_TOKEN isn't set: it is the first member's link");
  const { sealed } = seals(on, secret);
  const hasLinkView = !!on.query(`select 1 from sqlite_master where type = 'view' and name = 'link'`).get();
  // the view may be gone, dropped by an upgrade of an old store. Then every table that could have a link is looked in
  const tables = hasLinkView ? linkTables(on) : tablesWithTokens(on);
  let unopened = 0;
  for (const table of tables) {
    const conditions = [`token like 'sealed.%'`];
    if (has(on, table, "until")) conditions.push(`(until is null or until > strftime('%Y-%m-%dT%H:%M:%SZ', 'now'))`);
    if (hasLinkView && !MEMBER_LINKS.includes(foldCase(table))) conditions.push(`token in (select token from link)`);
    if (sealed) conditions.push(`decrypt(token) is null`);
    const count = on.query<{ n: number }, []>(
      `select count(*) n from ${quote(table)} where ${conditions.join(" and ")}`,
    );
    unopened += count.get()!.n;
  }
  if (unopened) throw new Error(sealed ? sealedWithAnother(unopened) : SEALED_BUT_NO_KEY);
  return sealed;
}

function tablesWithTokens(on: Database) {
  const tables = on.query<{ name: string }, []>(
    `select name from main.sqlite_master where type = 'table' and name not glob 'sqlite_*'`,
  );
  return tables
    .all()
    .map(({ name }) => name)
    .filter((name) => !SESSIONS.includes(foldCase(name)) && has(on, name, "token"));
}

/** Encrypt each link that isn't yet, which is every one at the first start with a secret. It opens what it did before. So is each
 * credential that was given to compute. */
function encryptLinks(db: Database) {
  for (const table of linkTables(db)) {
    // a member's link that has ended is encrypted too, as it may be given more days
    const isLink = table === "catboat_link" ? "" : ` and token in (select token from link)`;
    db.run(`update ${quote(table)} set token = encrypt(token) where token not like 'sealed.%'${isLink}`);
  }
  if (has(db, "catboat_compute_credential"))
    db.run(`update catboat_compute_credential set value = encrypt(value) where value not like 'sealed.%'`);
}
