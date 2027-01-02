// The members' doc, and what is catboat's own in a store beside an app's: who invites, names and removes whom, and whose link
// is whose.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { catboat } from "catboat";
import { members } from "catboat/members";

import { household, serve } from "../people/household.ts";

test("the trust network is a document: inviting, links, and removing", async () => {
  const { db, s } = household();
  const { page, visit } = serve(s);
  const root = await page("foo");
  // each member has a colour, one of six, by the order they joined
  const member = (id: number, body: object | null) => ({
    doc: "members",
    kind: "a-member",
    key: id,
    fields: body && { present: null, ...body, agent: null, colour: ((id - 1) % 6) + 1 },
  });
  /** One told by what changed of it. */
  const some = (id: number, fields: object) => ({ doc: "members", kind: "a-member", key: id, fields, some: 1 });
  const link = expect.stringMatching(/^\/in\/[0-9a-f]{32}$/);
  // a member is one thing: who they are, and their link, which every person is shown
  expect(await root.say({ open: "members" })).toEqual(
    member(1, { name: "Root", by: null, me: 1, yours: 0, path: "/in/foo", present: 1 }),
  );

  // you name yourself
  expect((await root.say(member(1, { name: "Peter" }))).fields!.name).toBe("Peter");
  const no = (words: string) => ({ doc: "members", no: words });
  // named what they're named, spaces or no, nothing is changed; named nothing is refused
  expect(await root.say(member(1, { name: " Peter " }))).toEqual(no("nothing changed"));
  expect(await root.say(member(1, { name: "  " }))).toEqual(no("a member needs a name"));

  // an invitation is a member, and their link is their way in
  const sams = await root.say({ doc: "members", kind: "a-member", fields: { name: "Sam" } });
  expect(sams).toEqual(member(2, { name: "Sam", by: "Peter", me: 0, yours: 1, path: link }));
  expect(await root.say({ doc: "members", kind: "a-member", fields: { name: "Sam" } })).toEqual(
    no("somebody has that name"),
  );
  expect(await root.say({ doc: "members", kind: "a-member", fields: { name: " " } })).toEqual(
    no("a member needs a name"),
  );
  expect(await root.say({ doc: "members", kind: "a-link", fields: {} })).toEqual(
    no("a link for an agent needs a name"),
  );

  // Sam comes in by it; Peter hears she is here; a second tab stays silent,
  // closing one keeps her here, closing both says she left
  let sam = await page(sams.fields!.path.slice(4));
  expect(await root.next()).toEqual([some(2, { present: 1 })]);
  const sam2 = await page(sams.fields!.path.slice(4));
  await root.quiet();
  sam2.close();
  await sam2.closed;
  await root.quiet();
  sam.close();
  await sam.closed;
  expect(await root.next()).toEqual([some(2, { present: null })]);
  // Sam comes back, and sees Peter's link as her own; she invites Luke, and Peter sees his as she does
  sam = await page(sams.fields!.path.slice(4));
  expect(await root.next()).toEqual([some(2, { present: 1 })]);
  expect(await sam.says({ open: "members" }, 2)).toEqual([
    member(1, { name: "Peter", by: null, me: 0, yours: 0, path: "/in/foo", present: 1 }),
    member(2, { name: "Sam", by: "Peter", me: 1, yours: 0, path: sams.fields!.path, present: 1 }),
  ]);
  const lukes = await sam.say({ doc: "members", kind: "a-member", fields: { name: "Luke" } });
  expect(lukes).toEqual(member(3, { name: "Luke", by: "Sam", me: 0, yours: 1, path: link }));
  // the first member may remove anyone
  expect(await root.next()).toEqual([
    member(3, { name: "Luke", by: "Sam", me: 0, yours: 1, path: lukes.fields!.path }),
  ]);
  await root.quiet();

  // the rules, in the app's words
  expect(await sam.say(member(1, { name: "Mine" }))).toEqual(no("you name only yourself"));
  for (const id of [1, 2]) expect(await sam.say(member(id, null))).toEqual(no("you remove only those you invited"));
  expect(await root.say(member(1, { replace: 1 }))).toEqual(no("the first link is ROOT_TOKEN"));
  const theirs = no("you replace only your own link, or that of somebody you may remove");
  expect(await sam.say(member(1, { replace: 1 }))).toEqual(theirs);
  // `path` is read-only; non-1 `replace` is refused
  expect(await sam.say(member(3, { path: "" }))).toEqual(no("nothing changed"));
  expect(await sam.say(member(3, { replace: "x" }))).toEqual(no("write { replace: 1 } to replace a link"));
  expect(await sam.say(member(3, { replace: 0 }))).toEqual(no("write { replace: 1 } to replace a link"));

  // a link replaced: the old one opens nothing, the new one does
  const first = await sam.say(member(3, { replace: 1 }));
  expect(first.fields!.path).not.toBe(lukes.fields!.path);
  expect(await visit(lukes.fields!.path)).toBe(401);
  expect(await visit(first.fields!.path)).toBe(302);
  expect(await root.next()).toEqual([some(3, { path: first.fields!.path })]);
  // Peter may remove Luke, so he may replace his link too, and Sam is shown the new one
  const replaced = await root.say(member(3, { replace: 1 }));
  expect(await visit(first.fields!.path)).toBe(401);
  expect(await sam.next()).toEqual([some(3, { path: replaced.fields!.path })]);

  // her own link replaced by Sam: the page that asked stays in, by the new one, and hears it (to go in by
  // it); another page of hers, still on the old one, is closed
  const other = await page(sams.fields!.path.slice(4));
  await other.says({ open: "members" }, 3); // the same doc, as the same person: it would hear the same
  const mine = await sam.say(member(2, { replace: 1 }));
  expect(mine.fields).toEqual({ path: link });
  expect(mine.fields!.path).not.toBe(sams.fields!.path);
  expect(await other.closed).toBe(4401);
  expect(other.heard.length).toBe(3); // and was told nothing of it
  expect(await visit(sams.fields!.path)).toBe(401);
  expect(await visit(mine.fields!.path)).toBe(302);
  expect((await root.next())[0]!.fields!.path).toBe(mine.fields!.path);
  sams.fields!.path = mine.fields!.path;

  // Sam removed by Peter: Luke, his link, and what Sam made, move up to Peter; Sam's page is closed
  sam.send({ open: "lists" });
  await sam.say({ doc: "lists", kind: "a-list", fields: { name: "Sam's" } });
  root.send({ open: "lists" });
  expect(await root.says(member(2, null), 3)).toEqual(
    expect.arrayContaining([
      member(2, null),
      some(3, { by: "Peter" }),
      { doc: "lists", kind: "a-list", key: 1, fields: { name: "Sam's", by: "Peter" } },
    ]),
  );
  expect(await sam.closed).toBe(4401);
  expect(await visit(sams.fields!.path)).toBe(401);
  expect(db.query(`select name, inviter from member order by id`).all()).toEqual([
    { name: "Peter", inviter: null },
    { name: "Luke", inviter: 1 },
  ]);
});

test("an app's SQL given as a function reads catboat's views in the store, a new one too", () => {
  const asked: number[] = [];
  household((on) => {
    asked.push(on.query(`select * from asks`).all().length);
    return "";
  });
  expect(asked.length).toBeGreaterThan(0);
});

test("catboat_* namespace, app table/trigger freedom, link (token, who, agent) and guest-table encryption", async () => {
  // an app's own 1-column `present (who)` table keeps its rows untouched
  const oneCol = new Database(":memory:");
  oneCol.run(`create table present (who); insert into present values (1), (2);`);
  members(oneCol, "", { root: "foo" });
  catboat(oneCol);
  expect(oneCol.query(`select who from present order by who`).all()).toEqual([{ who: 1 }, { who: 2 }]);
  oneCol.close();

  // an ambiguous `present (who not null primary key) without rowid` without old member tables is refused in words
  const ambig = new Database(":memory:");
  ambig.run(`create table present (who not null primary key) without rowid; insert into present values (1), (2);`);
  expect(() => members(ambig, "", { root: "foo" })).toThrow(
    `"present" has the same shape as catboat's old presence table: rename or drop it before starting`,
  );
  expect(ambig.query(`select who from present order by who`).all()).toEqual([{ who: 1 }, { who: 2 }]);
  ambig.close();

  // an app's own `present` table (with rows) and `invite` trigger coexist cleanly with catboat
  const db = new Database(":memory:");
  db.run(`create table present (id integer primary key, gift text);
    insert into present values (1, 'scarf');
    create table guest (id integer primary key, token unique not null);`);
  members(
    db,
    `create view doc_present (who, doc, kind, key, fields) as
       select m.id, 'present', 'a-present', p.id, json_object('gift', p.gift) from member m, present p;
     create trigger invite instead of insert on doc_present begin
       insert into present (gift) values (new.fields ->> 'gift');
     end;
     -- no drop view link needed: default link is created last if absent;
     -- reading catboat_session inside link must never attach link-encryption triggers to catboat_session
     create view link (token, who, agent) as
       select token, who, agent from member_links where not exists (select 1 from catboat_session where token = 'never')
       union all
       select token, 'guest/' || id, 0 from guest;`,
    { root: "foo", secret: "a key" },
  );
  // app's `present` rows are untouched
  expect(db.query(`select * from present`).all()).toEqual([{ id: 1, gift: "scarf" }]);
  // encrypted store refuses plaintext tokens on BOTH `catboat_link` and the app's guest table,
  // while `catboat_session` (which holds hashes, not encrypted links) stays unaffected
  expect(
    db
      .query(
        `select name from temp.sqlite_master where type = 'trigger' and name glob 'catboat_encrypted_catboat_session*'`,
      )
      .all(),
  ).toEqual([]);
  expect(() => db.run(`insert into guest (token) values ('plain-guest')`)).toThrow("a link is kept encrypted");
  db.run(`insert into guest (token) values (encrypt('guest-tok'))`);
  expect(() => db.run(`update guest set token = 'plain-guest' where id = 1`)).toThrow("a link is kept encrypted");
  expect(() => db.run(`insert into catboat_session (token, member, made) values ('a-hash', 1, 0)`)).not.toThrow();

  // a token that `link` reads and doesn't give opens nothing, and is kept as it is
  const phones = new Database(":memory:");
  phones.run(`create table phone (token text unique, member integer)`);
  members(
    phones,
    `create view link (token, who, agent) as select token, who, agent from member_links
       where not exists (select 1 from phone where token = 'none')`,
    { root: "foo", secret: "a key" },
  );
  phones.run(`insert into phone values ('a-push-token', 1)`);
  expect(phones.query(`select token from phone`).get()).toEqual({ token: "a-push-token" });

  // but one that a change to its row has `link` give is kept encrypted, or that change is refused
  const guests = new Database(":memory:");
  guests.run(`create table guest (id integer primary key, token unique, active)`);
  members(
    guests,
    `create view link (token, who, agent) as select token, who, agent from member_links
       union all select token, 'guest/' || id, 0 from guest where active`,
    { root: "foo", secret: "a key" },
  );
  guests.run(`insert into guest values (1, 'as it is', 0), (2, encrypt('hidden'), 0)`);
  expect(() => guests.run(`update guest set active = 1 where id = 1`)).toThrow("a link is kept encrypted");
  guests.run(`update guest set active = 1 where id = 2`);

  // guest link (agent = 0) opens a page, never the door
  const s = catboat(db, "a key");
  expect([await s.whoHas("guest-tok"), await s.whoHas("guest-tok", true)]).toEqual(["guest/1", null]);
  db.close();

  // an app may say `link` itself: without what opens a page nobody would get in, so it stops
  const shut = new Database(":memory:");
  expect(() =>
    members(shut, `create view link (token, who) as select token, who from member_links;`, { root: "foo" }),
  ).toThrow(`"link" does not have the columns catboat expects (token, who, agent)`);
  shut.close();

  // bare catboat() without a provider checks `link (token, who, agent)` in words
  const bare = new Database(":memory:");
  bare.run(`create view link (token, who, label) as select 't', 1, null`);
  expect(() => catboat(bare)).toThrow(`"link" does not have the columns catboat expects (token, who, agent)`);
  bare.close();
});
