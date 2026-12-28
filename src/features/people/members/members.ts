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

import { has, inOne, making, migrations } from "../../../store/sqlite/migrations.ts";
import { quote } from "../../../store/sqlite/sql.ts";
import { enforceEncrypted } from "../../../store/sqlite/who/links.ts";
import { checkLink, plain, seals } from "../../../store/sqlite/who/seal.ts";
import { type Migrations, type SQL } from "../../../store/store.ts";
import { giveLinks, seatFirstMember } from "./first-member.ts";
import { checkKeys, encryptLinks } from "./keys.ts";
import rules from "./members.rules.sql" with { type: "text" };
import views from "./members.sql" with { type: "text" };
import { makeMemberTables } from "./tables.ts";

export { type Agent, agentDoor } from "./first-member.ts";
export { checkKeys } from "./keys.ts";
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
  const once = { ...(typeof sql === "function" ? sql.migrations : undefined), ...appMigrations };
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
