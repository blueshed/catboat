// The trust network, for an app to take: `members(db, sql, { key, root })` puts it around the app's own SQL.
// Its tables and views are made first (members.sql), so the app's `document` can say who's in
// (`union all select * from members`) and ask for whom a who asks (`asks`); its rules are made after
// (members.rules.sql), on the `document` the app has made.
import type { Database } from "bun:sqlite";

import rules from "./members.rules.sql" with { type: "text" };
import tables from "./members.sql" with { type: "text" };
import { seals } from "./seal.ts";

type Options = {
  /** What links are sealed with: as `lightsail(db, key)` is told. */
  key: string;
  /** The first member's link: it is said, not made. */
  root: string;
  /** What the first member's invitation would have said, where an app makes something of it. */
  said?: object;
};

export function members(db: Database, sql: string, { key, root, said = {} }: Options) {
  if (!root) throw new Error("ROOT_TOKEN isn't set: it is the first member's link");
  seals(db, key);
  const has = (table: string, column?: string) =>
    db
      .query<{ name: string }, [string]>(`select name from pragma_table_info(?)`)
      .all(table)
      .some((c) => column == null || c.name === column);
  const table = (name: string) =>
    db.query(`select 1 from sqlite_master where type = 'table' and name = ?`).get(name) != null;
  // a store from before agents had a who of their own kept its links in a table called `link`
  if (table("link") && has("link", "id")) db.run(`alter table link rename to member_link`);
  // an example's store from when its members were its own, kept another way, isn't brought forward
  if (table("link") || (has("member_link") && !has("member_link", "who")))
    throw new Error("this store is from before members were shared: start it anew");
  db.run(tables);
  // and one from before the trust network was shared, or links were sealed, is brought forward
  if (!has("member", "agent")) db.run(`alter table member add column agent integer default 0`);
  if (!has("member", "said")) db.run(`alter table member add column said default '{}'`);
  if (!has("member_link", "until")) db.run(`alter table member_link add column until`);
  db.run(`update member_link set token = seal(token) where token not like 'sealed.%'`);
  // (the first member's own is said anew at every start, whatever sealed the last)
  const lost = db
    .query<{ n: number }, []>(
      `select count(*) n from member_link where unseal(token) is null and not (who = 1 and label is null)`,
    )
    .get()!.n;
  if (lost)
    throw new Error(
      `LINK_KEY isn't the key ${lost} of this store's links were sealed with. Say the one they were, or take those links out of member_link: each member is given a new one at the start.`,
    );

  db.run(sql);
  db.run(rules);

  db.run(`insert into member (id, name, said) values (1, 'Root', ?) on conflict do nothing`, [JSON.stringify(said)]);
  db.run(`delete from member_link where who = 1 and label is null`);
  db.run(`insert into member_link (token, who) values (seal(?), 1)`, [root]);
  // every member has a link of their own
  db.run(
    `insert into member_link (token, who) select seal(lower(hex(randomblob(16)))), id from member m
     where not exists (select 1 from member_link where who = m.id and label is null)`,
  );
}
