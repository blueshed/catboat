// The trust network, for an app to take: `members(db, sql, { secret, root })` puts it around the app's own SQL.
// Its tables and views are made first (members.sql): who's in is the doc `members` (`doc_members`), and
// `asks` says for whom a who asks; its rules are made after (members.rules.sql). Then `docs` is made of every
// doc's own view, `doc_…`, the app's and these. A store from before is brought forward
// (`forward`): an app whose members were once its own, kept another way, has a step of its own before this.
import type { Database } from "bun:sqlite";

import { forward, has } from "./forward.ts";
import rules from "./members.rules.sql" with { type: "text" };
import tables from "./members.sql" with { type: "text" };
import { plain, seals } from "./seal.ts";

export type Options = {
  /** What links are sealed with, if they are (`LINK_KEY`): as `catboat(db, secret)` is told. */
  secret?: string;
  /** The first member's link: it is said, not made. */
  root: string;
  /** What the first member's invitation would have said, where an app makes something of it. */
  said?: object;
};

/** `docs`: every doc's own view (`doc_…`), one after another, made again after the SQL that makes them. What is
 * read across docs (which docs someone can read) is read through it; a write goes to the doc's own. */
export function docs(on: Database) {
  const views = on
    .query<{ name: string }, []>(
      `select name from sqlite_master where type = 'view' and name glob 'doc_*' order by name`,
    )
    .all();
  on.run(`drop view if exists docs`);
  on.run(
    `create view docs (who, doc, kind, key, fields) as ${views.map((v) => `select who, doc, kind, key, fields from "${v.name}"`).join(" union all ")}`,
  );
}

/** What a copy of a store seals with, where the store is sealed: one for every copy, made new at each start. */
const COPY = crypto.randomUUID();

/** The app's SQL: as it is, or as a store says it (`catboat/assemblies`: what is everyone's of its migrations). */
export type SQL = string | ((on: Database) => string);

/** Puts the trust network around the app's SQL, and answers what makes what is said, and what a write means,
 * again: on this store, or on a copy of it (`catboat/assemblies` tries an assembly so). */
export function members(db: Database, sql: SQL, { secret, root, said = {} }: Options) {
  if (!root) throw new Error("ROOT_TOKEN isn't set: it is the first member's link");
  const { sealed } = seals(db, secret ?? "");
  // with no secret said the SQL is as it reads without `seal` and `unseal`: plain SQLite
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
  const app = typeof sql === "string" ? () => sql : sql;
  const remake = Object.assign(
    (on: Database) =>
      on.transaction(() => {
        // every view and trigger is made again by the SQL that says it, so one no longer said (an assembly taken
        // back) is gone, and nothing it made is left behind (todo 57). Tables are never dropped: what they hold
        // stays. Then the members' own, the app's, the members' rules (as the app says them or as they are) and
        // `docs` of every doc's view
        const made = on.query<{ type: string; name: string }, []>(
          `select type, name from sqlite_master where type in ('view', 'trigger') and name not glob 'sqlite_*'`,
        );
        // a view dropped takes its triggers with it: what is gone already is let be
        for (const { type, name } of made.all()) on.run(`drop ${type} if exists "${name.replaceAll('"', '""')}"`);
        on.run(said_(tables));
        const own = app(on);
        // an app may have no doc of its own: who's in, and what else is said around it, are enough
        if (own.trim()) on.run(said_(own));
        on.run(said_(rules));
        docs(on);
      })(),
    // a copy of the store seals links as the store does, by a secret of its own: it opens none of the store's
    {
      ready: (on: Database) => void seals(on, secret && COPY),
      parts: (on: Database) => [said_(tables), said_(app(on)), said_(rules)],
      seal: secret ? COPY : undefined,
    },
  );
  remake(db);

  // A link is what the `link` view says opens something: a member's, or one of the app's own (a customer's). With a
  // secret said, each is sealed where it stands, a table's `token`, so it opens what it did: at the first start, or
  // whenever a secret is first said. With none, links are kept as they are; but a store whose links were sealed
  // opens nothing without its secret, and says so
  if (!sealed) {
    if (db.query(`select 1 from link where token like 'sealed.%'`).get())
      throw new Error("This store's links are sealed: say LINK_KEY, the secret they were sealed with.");
  } else
    for (const { name } of db
      .query<{ name: string }, []>(
        `select m.name from sqlite_master m join pragma_table_info(m.name) c on c.name = 'token' where m.type = 'table'`,
      )
      .all())
      // every member's link, ended or not (one given back its days opens again); an app's own, those it says
      db.run(
        `update "${name}" set token = seal(token) where token not like 'sealed.%'` +
          (name === "member_link" ? "" : ` and token in (select token from link)`),
      );
  // (the first member's own is said anew at every start, whatever sealed the last)
  const lost = !sealed
    ? 0
    : db
        .query<{ n: number }, []>(
          `select count(*) n from link where unseal(token) is null and not (who = 1 and label is null)`,
        )
        .get()!.n;
  if (lost)
    throw new Error(
      `LINK_KEY isn't the secret ${lost} of this store's links were sealed with. Say the one they were, or take those links away: each member is given a new one at the start.`,
    );

  db.run(`insert into member (id, name, said) values (1, 'Root', ?) on conflict do nothing`, [JSON.stringify(said)]);
  // a new ROOT_TOKEN is the first member's link replaced: it signs them out everywhere, as a replaced link does
  db.run(
    `delete from member_session where member = 1
      and not exists (select 1 from member_link where who = 1 and label is null and token = seal(?))`,
    [root],
  );
  db.run(`delete from member_link where who = 1 and label is null`);
  db.run(`insert into member_link (token, who) values (seal(?), 1)`, [root]);
  // every member has a link of their own
  db.run(
    `insert into member_link (token, who) select seal(lower(hex(randomblob(16)))), id from member m
     where not exists (select 1 from member_link where who = m.id and label is null)`,
  );
  return remake;
}
