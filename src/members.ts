// The trust network, for an app to take: `members(db, sql, { key, root })` puts it around the app's own SQL.
// Its tables and views are made first (members.sql): who's in is the document `members` (`doc_members`), and
// `asks` says for whom a who asks; its rules are made after (members.rules.sql). Then `document` is made of every
// document's own view, `doc_…`, the app's and these. A store from before is brought forward
// (`forward`): an app whose members were once its own, kept another way, has a step of its own before this.
import type { Database } from "bun:sqlite";

import { forward, has } from "./forward.ts";
import rules from "./members.rules.sql" with { type: "text" };
import tables from "./members.sql" with { type: "text" };
import { plain, seals } from "./seal.ts";

type Options = {
  /** What links are sealed with, if they are: as `lightsail(db, key)` is told. */
  key?: string;
  /** The first member's link: it is said, not made. */
  root: string;
  /** What the first member's invitation would have said, where an app makes something of it. */
  said?: object;
};

/** `document`: every document's own view (`doc_…`), one after another, made again after the SQL that makes them.
 * What is read across documents (who's told what changed) is read through it; a write goes to the document's own. */
function documents(on: Database) {
  const views = on
    .query<{ name: string }, []>(
      `select name from sqlite_master where type = 'view' and name glob 'doc_*' order by name`,
    )
    .all();
  on.run(`drop view if exists document`);
  on.run(
    `create view document (who, doc, kind, id, body) as ${views.map((v) => `select who, doc, kind, id, body from "${v.name}"`).join(" union all ")}`,
  );
}

/** The app's SQL: as it is, or as a store says it (`lightsail/assemblies`: what is everyone's of its migrations). */
type SQL = string | ((on: Database) => string);

/** Puts the trust network around the app's SQL, and answers what makes what is said, and what a write means,
 * again: on this store, or on a copy of it (`lightsail/assemblies` tries an assembly so). */
export function members(db: Database, sql: SQL, { key, root, said = {} }: Options) {
  if (!root) throw new Error("ROOT_TOKEN isn't set: it is the first member's link");
  const { sealed } = seals(db, key ?? "");
  // with no key said the SQL is as it reads without `seal` and `unseal`: plain SQLite
  const said_ = (text: string) => (sealed ? text : plain(text));
  const step = forward(db);
  step("links are kept in member_link", () => {
    // a store from before agents had a who of their own kept them in a table called `link`
    if (has(db, "link", "id")) db.run(`alter table link rename to member_link`);
  });
  db.run(said_(tables));
  step("a member may be an agent, and keeps what their invitation said", () => {
    if (!has(db, "member", "agent")) db.run(`alter table member add column agent integer default 0`);
    if (!has(db, "member", "said")) db.run(`alter table member add column said default '{}'`);
  });
  step("a link may have an end", () => {
    if (!has(db, "member_link", "until")) db.run(`alter table member_link add column until`);
  });
  // With a key said, each link is sealed where it stands, so it opens what it did: at the first start, or
  // whenever a key is first said. With none, links are kept as they are; but a store whose links were sealed
  // opens nothing without its key, and says so
  if (!sealed) {
    if (db.query(`select 1 from member_link where token like 'sealed.%'`).get())
      throw new Error("This store's links are sealed: say LINK_KEY, the key they were sealed with.");
  } else db.run(`update member_link set token = seal(token) where token not like 'sealed.%'`);
  // (the first member's own is said anew at every start, whatever sealed the last)
  const lost = !sealed
    ? 0
    : db
        .query<{ n: number }, []>(
          `select count(*) n from member_link where unseal(token) is null and not (who = 1 and label is null)`,
        )
        .get()!.n;
  if (lost)
    throw new Error(
      `LINK_KEY isn't the key ${lost} of this store's links were sealed with. Say the one they were, or take those links out of member_link: each member is given a new one at the start.`,
    );

  const app = typeof sql === "string" ? () => sql : sql;
  const remake = Object.assign(
    (on: Database) => {
      // every document's view is made again by the SQL that says it, so one no longer said (an assembly taken back)
      // is gone; then `document` of them all, and the members' as the app says it or as it is (members.rules.sql).
      // Dropped, each takes its triggers with it
      const said = on.query<{ name: string }, []>(
        `select name from sqlite_master where type = 'view' and name glob 'doc_*'`,
      );
      for (const { name } of said.all()) on.run(`drop view "${name}"`);
      on.run(`drop view if exists document`);
      const own = app(on);
      // an app may have no document of its own: who's in, and what else is said around it, are enough
      if (own.trim()) on.run(said_(own));
      on.run(said_(rules));
      documents(on);
    },
    // a copy of the store opens and seals links as the store does
    { ready: (on: Database) => void seals(on, key ?? "") },
  );
  remake(db);

  db.run(`insert into member (id, name, said) values (1, 'Root', ?) on conflict do nothing`, [JSON.stringify(said)]);
  db.run(`delete from member_link where who = 1 and label is null`);
  db.run(`insert into member_link (token, who) values (seal(?), 1)`, [root]);
  // every member has a link of their own
  db.run(
    `insert into member_link (token, who) select seal(lower(hex(randomblob(16)))), id from member m
     where not exists (select 1 from member_link where who = m.id and label is null)`,
  );
  return remake;
}
