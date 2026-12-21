// Bringing static apps and retained 0.3.16 assembly code forward to 0.4.x (Stage 6 & Stage 8; todos 265, 288;
// reviews 046, 052, 053, 055, 056, 063). Core store/step upgrades live in `forward-0.4.test.ts`.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { folder } from "catboat/files";
import { forward, has } from "catboat/forward";
import { seals } from "catboat/seal";

import { blank } from "../../examples/blank/server.ts";
import { cafe } from "../../examples/cafe/server.ts";
import { japan } from "../../examples/japan/server.ts";
import { lists } from "../../examples/lists/server.ts";
import { northwind } from "../../examples/northwind/server.ts";
import { browser, enter, leave, part, spread, until } from "../dom.ts";
import { createForwardHarness, history, refused, SECRET, settled, sound } from "./forward-0.4-harness.ts";

const { dir, restore, start } = await createForwardHarness("catboat-forward-0.4-code-");

test("static apps run tables and seeds as run-once migrations, upgrade 0.3.16 stores without re-seeding, recover failed seeds, and keep persisted defaults valid (todo 265, review 053)", async () => {
  const stepNames = (db: Database) => history(db).map((h: any) => h.name);

  // 1. Lists: fresh restart + 0.3.16 upgrade
  const listsFile = `${dir}/static-lists.sqlite`;
  const l1 = lists(listsFile, 0, "foo", "", folder(`${dir}/static-lists-files`));
  expect(stepNames(l1.db)).toContain("lists tables");
  l1.db.run(`insert into list (name, maker) values ('Groceries', 1)`);
  const lHist = history(l1.db);
  await l1.server.stop(true);
  l1.db.close();
  const l2 = lists(listsFile, 0, "foo", "", folder(`${dir}/static-lists-files`));
  sound(l2.db);
  expect(history(l2.db)).toEqual(lHist);
  expect(l2.db.query(`select name from list`).all()).toEqual([{ name: "Groceries" }]);
  await l2.server.stop(true);
  l2.db.close();

  const listsOldFile = `${dir}/static-lists-0316.sqlite`;
  const listsOld = new Database(listsOldFile);
  listsOld.run(`
    create table member (id integer primary key, name unique, inviter integer references member, agent integer default 0, said default '{}');
    create table member_link (id integer primary key, token unique not null, who integer references member, label, until);
    create table list (id integer primary key, name, maker integer references member);
    create table share (list integer references list, member integer references member, primary key (list, member));
    create table item (id integer primary key, list integer references list, text, done integer default 0, file);
    insert into member (id, name) values (1, 'Root');
    insert into member_link (id, token, who) values (1, 'foo', 1);
    insert into list (id, name, maker) values (1, 'Legacy', 1);
    insert into item (id, list, text) values (1, 1, 'bread');`);
  listsOld.close();
  const lUp = lists(listsOldFile, 0, "foo", "", folder(`${dir}/static-lists-0316-files`));
  sound(lUp.db);
  expect(stepNames(lUp.db)).toContain("lists tables");
  expect(lUp.db.query(`select text from item`).all()).toEqual([{ text: "bread" }]);
  lUp.db.run(`insert into doc_list (who, doc, kind, fields) values (1, 'list/1', 'an-item', '{"text":"tea"}')`);
  expect(lUp.db.query(`select text from item order by id`).all()).toEqual([{ text: "bread" }, { text: "tea" }]);
  await lUp.server.stop(true);
  lUp.db.close();

  // 2. Café: fresh restart + 0.3.16 upgrade
  const cafeFile = `${dir}/static-cafe.sqlite`;
  const c1 = cafe(cafeFile, 0, "foo", "");
  expect(stepNames(c1.db)).toContain("cafe tables");
  c1.db.run(`insert into dish (name, price, count) values ('Espresso', 250, 10)`);
  const cHist = history(c1.db);
  await c1.server.stop(true);
  c1.db.close();
  const c2 = cafe(cafeFile, 0, "foo", "");
  sound(c2.db);
  expect(history(c2.db)).toEqual(cHist);
  expect(c2.db.query(`select name from dish`).all()).toEqual([{ name: "Espresso" }]);
  await c2.server.stop(true);
  c2.db.close();

  const cafeOldFile = `${dir}/static-cafe-0316.sqlite`;
  const cafeOld = new Database(cafeOldFile);
  cafeOld.run(`
    create table member (id integer primary key, name unique, inviter integer references member, agent integer default 0, said default '{}');
    create table member_link (id integer primary key, token unique not null, who integer references member, label, until);
    create table dish (id integer primary key, name unique, price integer, count integer);
    create table orders (id integer primary key, label not null default '', status not null default 'open', token unique);
    create table order_line (id integer primary key, ord integer references orders, dish integer references dish on delete set null, name not null, price integer not null, qty integer, unique (ord, dish));
    insert into member (id, name, said) values (1, 'Root', '{"front":1}');
    insert into member_link (id, token, who) values (1, 'foo', 1);
    insert into dish (id, name, price, count) values (1, 'Tea', 200, 5);`);
  cafeOld.close();
  const cUp = cafe(cafeOldFile, 0, "foo", "");
  sound(cUp.db);
  expect(stepNames(cUp.db)).toContain("cafe tables");
  expect(cUp.db.query(`select name from dish`).all()).toEqual([{ name: "Tea" }]);
  cUp.db.run(
    `insert into doc_menu (who, doc, kind, fields) values (1, 'menu', 'a-dish', '{"name":"Cake","price":400,"count":2}')`,
  );
  expect(cUp.db.query(`select name from dish order by id`).all()).toEqual([{ name: "Tea" }, { name: "Cake" }]);
  await cUp.server.stop(true);
  cUp.db.close();

  // 3. Northwind: fresh unencrypted (plain default on raw SQLite connection) + delete ALL employees & restart +
  //    fresh encrypted default + existing empty-employee 0.3.16 store with surviving rows & legacy seal() default +
  //    existing populated store with edited starter row
  const nwFile = `${dir}/static-northwind.sqlite`;
  const n1 = northwind(nwFile, 0, "foo", "");
  expect(stepNames(n1.db)).toEqual(expect.arrayContaining(["northwind tables", "northwind seed"]));
  expect(n1.db.query<{ n: number }, []>(`select count(*) n from employee`).get()!.n).toBe(9);
  n1.db.run(`delete from order_line; delete from orders; update employee set reports_to = null; delete from employee`);
  const nHist = history(n1.db);
  await n1.server.stop(true);
  n1.db.close();
  // plain SQLite connection with NO catboat functions can insert using customer's default token
  const nwPlain = new Database(nwFile);
  nwPlain.run(`insert into customer (id, name) values ('PLAIN', 'Plain Co')`);
  const plainCustTok = nwPlain.query<{ token: string }, []>(`select token from customer where id = 'PLAIN'`).get()!
    .token;
  expect(plainCustTok).toMatch(/^[0-9a-f]{32}$/);
  nwPlain.close();
  const n2 = northwind(nwFile, 0, "foo", "");
  sound(n2.db);
  expect(history(n2.db)).toEqual(nHist);
  expect(n2.db.query<{ n: number }, []>(`select count(*) n from employee`).get()!.n).toBe(0);
  await n2.server.stop(true);
  n2.db.close();

  // fresh encrypted Northwind: persisted default encrypts tokens and resolves via s.who()
  const nwEncFile = `${dir}/static-northwind-enc.sqlite`;
  const nEnc = northwind(nwEncFile, 0, "foo", SECRET);
  nEnc.db.run(`insert into customer (id, name) values ('ZZZZZ', 'Sealed Co')`);
  const encCust = nEnc.db
    .query<{ token: string; plain: string }, []>(`select token, decrypt(token) plain from customer where id = 'ZZZZZ'`)
    .get()!;
  expect(encCust.token).toStartWith("sealed.");
  expect(nEnc.s.who(encCust.plain)).toBe("customer/ZZZZZ");
  await nEnc.server.stop(true);
  nEnc.db.close();

  // existing 0.3.16 Northwind with 0 employees, surviving category/customer, and legacy `seal(...)` default
  const nwEmptyFile = `${dir}/static-northwind-empty-0316.sqlite`;
  const nwOld = new Database(nwEmptyFile);
  seals(nwOld, "");
  nwOld.run(`
    create table employee (id integer primary key, last not null, first not null, title, courtesy, hired, city, country, phone, extension, notes, reports_to integer references employee);
    create table category (id integer primary key, name not null, description);
    create table supplier (id integer primary key, name, contact, title, address, city, region, postal, country, phone, homepage);
    create table product (id integer primary key, name unique, supplier integer, category integer, per_unit, price integer not null default 0, stock integer not null default 0, on_order integer not null default 0, reorder integer not null default 0, discontinued integer not null default 0);
    create table customer (id text primary key, name, contact, title, address, city, region, postal, country, phone, token unique default (seal(lower(hex(randomblob(16))))));
    create table shipper (id integer primary key, name not null, phone);
    create table orders (id integer primary key, customer text, employee integer, ordered, required, shipped, ship_via integer, freight integer not null default 0, ship_name, ship_address, ship_city, ship_region, ship_postal, ship_country);
    create table order_line (ord integer, product integer, price integer not null, qty integer, discount integer not null default 0, primary key (ord, product));
    insert into category (id, name) values (1, 'Kept Category');
    insert into customer (id, name) values ('ALFKI', 'Kept Customer');`);
  nwOld.close();
  const nwUp = northwind(nwEmptyFile, 0, "foo", "");
  sound(nwUp.db);
  expect(stepNames(nwUp.db)).toEqual(expect.arrayContaining(["northwind tables", "northwind seed"]));
  expect(nwUp.db.query<{ n: number }, []>(`select count(*) n from employee`).get()!.n).toBe(0);
  expect(nwUp.db.query(`select name from category where id = 1`).get()).toEqual({ name: "Kept Category" });
  expect(nwUp.db.query(`select name from customer where id = 'ALFKI'`).get()).toEqual({ name: "Kept Customer" });
  // persisted 0.3.16 seal(...) default still creates valid tokens on upgraded store
  nwUp.db.run(`insert into customer (id, name) values ('NEWCO', 'New Co')`);
  const newCo = nwUp.db.query<{ token: string }, []>(`select token from customer where id = 'NEWCO'`).get()!;
  expect(nwUp.s.who(newCo.token)).toBe("customer/NEWCO");
  const nwUpHist = history(nwUp.db);
  await nwUp.server.stop(true);
  nwUp.db.close();
  const nwUp2 = northwind(nwEmptyFile, 0, "foo", "");
  expect([history(nwUp2.db), nwUp2.db.query<{ n: number }, []>(`select count(*) n from employee`).get()!.n]).toEqual([
    nwUpHist,
    0,
  ]);
  await nwUp2.server.stop(true);
  nwUp2.db.close();

  // 4. Japan: fresh unencrypted (plain default on raw SQLite connection) + delete ALL decks & restart +
  //    fresh encrypted default + existing empty 0.3.16 store (0 decks, legacy seal() default) +
  //    existing populated store with edited starter row + failed fresh seed rollback and retry
  const jpFile = `${dir}/static-japan.sqlite`;
  const j1 = japan(jpFile, 0, "foo", "", folder(`${dir}/static-japan-files`));
  expect(stepNames(j1.db)).toEqual(expect.arrayContaining(["japan tables", "japan seed"]));
  expect(j1.db.query<{ n: number }, []>(`select count(*) n from deck`).get()!.n).toBe(3);
  j1.db.run(`delete from deck`);
  const jHist = history(j1.db);
  await j1.server.stop(true);
  j1.db.close();
  // plain SQLite connection with NO catboat functions can insert using deck's default token
  const jpPlain = new Database(jpFile);
  jpPlain.run(`insert into deck (name) values ('Plain Deck')`);
  const plainDeckTok = jpPlain.query<{ token: string }, []>(`select token from deck where name = 'Plain Deck'`).get()!
    .token;
  expect(plainDeckTok).toMatch(/^[0-9a-f]{32}$/);
  jpPlain.run(`delete from deck`);
  jpPlain.close();
  const j2 = japan(jpFile, 0, "foo", "", folder(`${dir}/static-japan-files`));
  sound(j2.db);
  expect(history(j2.db)).toEqual(jHist);
  expect(j2.db.query<{ n: number }, []>(`select count(*) n from deck`).get()!.n).toBe(0);
  await j2.server.stop(true);
  j2.db.close();

  // fresh encrypted Japan: persisted default encrypts tokens and resolves via s.who()
  const jpEncFile = `${dir}/static-japan-enc.sqlite`;
  const jEnc = japan(jpEncFile, 0, "foo", SECRET, folder(`${dir}/static-japan-enc-files`));
  jEnc.db.run(`insert into deck (name, maker) values ('Sealed Deck', 1)`);
  const encDeck = jEnc.db
    .query<{ id: number; token: string; plain: string }, []>(
      `select id, token, decrypt(token) plain from deck where name = 'Sealed Deck'`,
    )
    .get()!;
  expect(encDeck.token).toStartWith("sealed.");
  expect(jEnc.s.who(encDeck.plain)).toBe(`deck/${encDeck.id}`);
  await jEnc.server.stop(true);
  jEnc.db.close();

  // existing 0.3.16 Japan with every deck deleted (0 decks) and legacy `seal(...)` default: never re-seeded
  const jpEmptyFile = `${dir}/static-japan-empty-0316.sqlite`;
  const jpOld = new Database(jpEmptyFile);
  jpOld.run(`
    create table deck (id integer primary key, name, place, day, summary, maker integer, token unique default (seal(lower(hex(randomblob(16))))));
    create table card (id integer primary key, deck integer not null references deck on delete cascade, name, mode not null default 'see', day, start, mins integer not null default 60, lat real, lng real, area, notes, photo, credit, url, file, opt integer not null default 0, done integer not null default 0);`);
  jpOld.close();
  const jpUp = japan(jpEmptyFile, 0, "foo", "", folder(`${dir}/static-japan-empty-files`));
  sound(jpUp.db);
  expect(stepNames(jpUp.db)).toEqual(expect.arrayContaining(["japan tables", "japan seed"]));
  expect(jpUp.db.query<{ n: number }, []>(`select count(*) n from deck`).get()!.n).toBe(0);
  // persisted 0.3.16 seal(...) default still creates usable tokens
  jpUp.db.run(`insert into deck (name, maker) values ('After Upgrade', 1)`);
  const afterDeck = jpUp.db.query<{ id: number; token: string }, []>(`select id, token from deck`).get()!;
  expect(jpUp.s.who(afterDeck.token)).toBe(`deck/${afterDeck.id}`);
  jpUp.db.run(`delete from deck`);
  const jpUpHist = history(jpUp.db);
  await jpUp.server.stop(true);
  jpUp.db.close();
  const jpUp2 = japan(jpEmptyFile, 0, "foo", "", folder(`${dir}/static-japan-empty-files`));
  expect([history(jpUp2.db), jpUp2.db.query<{ n: number }, []>(`select count(*) n from deck`).get()!.n]).toEqual([
    jpUpHist,
    0,
  ]);
  await jpUp2.server.stop(true);
  jpUp2.db.close();

  // existing 0.3.16 Japan with an edited starter row: preserved untouched across upgrade and restart
  const jpEditedFile = `${dir}/static-japan-edited-0316.sqlite`;
  const jpEd = new Database(jpEditedFile);
  seals(jpEd, "");
  jpEd.run(`
    create table deck (id integer primary key, name, place, day, summary, maker integer, token unique default (seal(lower(hex(randomblob(16))))));
    create table card (id integer primary key, deck integer not null references deck on delete cascade, name, mode not null default 'see', day, start, mins integer not null default 60, lat real, lng real, area, notes, photo, credit, url, file, opt integer not null default 0, done integer not null default 0);
    insert into deck (id, name, place, maker) values (1, 'Edited Kyoto', 'Kyoto', 1);`);
  jpEd.close();
  const jpEdUp = japan(jpEditedFile, 0, "foo", "", folder(`${dir}/static-japan-edited-files`));
  expect(jpEdUp.db.query(`select id, name from deck order by id`).all()).toEqual([{ id: 1, name: "Edited Kyoto" }]);
  await jpEdUp.server.stop(true);
  jpEdUp.db.close();

  // failed fresh seed rolls back completely and retries cleanly on the next start (even though tables already exist!)
  const jpRetryFile = `${dir}/static-japan-retry.sqlite`;
  const jpPre = new Database(jpRetryFile);
  // simulate a fresh store where "japan tables" already ran (without "japan seed" recorded) and a bad row blocks seed
  const jpTables = require("node:fs").readFileSync(
    new URL("../../examples/japan/japan.tables.sql", import.meta.url),
    "utf8",
  );
  forward(jpPre)("japan tables", jpTables.replace(/encrypt\(/g, "("));
  jpPre.run(`insert into deck (id, name) values (2, 'Blocker')`);
  jpPre.close();
  expect(() => japan(jpRetryFile, 0, "foo", "", folder(`${dir}/static-japan-retry-files`))).toThrow(
    "UNIQUE constraint failed",
  );
  // verify rollback left no partial seed and "japan seed" unrecorded, remove blocker, and restart -> seeds all 3 decks
  const jpCheck = new Database(jpRetryFile);
  expect(jpCheck.query(`select id, name from deck`).all()).toEqual([{ id: 2, name: "Blocker" }]);
  expect(stepNames(jpCheck)).not.toContain("japan seed");
  jpCheck.run(`delete from deck`);
  jpCheck.close();
  const jpRetried = japan(jpRetryFile, 0, "foo", "", folder(`${dir}/static-japan-retry-files`));
  sound(jpRetried.db);
  expect(stepNames(jpRetried.db)).toContain("japan seed");
  expect(jpRetried.db.query<{ n: number }, []>(`select count(*) n from deck`).get()!.n).toBe(3);
  await jpRetried.server.stop(true);
  jpRetried.db.close();
});

test("Stage 6 retained-code upgrade sets aside un-carriable live/waiting code, ignores historical code, refuses fatal collisions before mutating, and splits waiting SQL + renames skill.sql cleanly (todo 288, reviews 046, 052 & 063)", async () => {
  // Helper: restore 0.3.16 store, mutate its assembly rows, verify start() fails BEFORE mutating anything
  // (bringing forward neither brought_forward, kept_file, nor assembly tables — review 063, findings 2 & 4).
  const expectRefused = (name: string, mutate: (db: Database) => void, want: string[]) => {
    const file = restore(name);
    const pre = new Database(file);
    mutate(pre);
    const beforeTables = pre
      .query<{ name: string }, []>(`select name from sqlite_master where type = 'table' order by name`)
      .all()
      .map((r) => r.name);
    const beforeCode = pre.query(`select * from assembly_code order by assembly, name`).all();
    const beforeSteps = pre.query(`select * from brought_forward order by rowid`).all();
    const beforeSchema = pre
      .query<{ type: string; name: string; sql: string | null }, []>(
        `select type, name, sql from sqlite_master where type in ('table', 'view', 'trigger', 'index') order by type, name`,
      )
      .all();
    pre.close();
    const err = refused(() => start(file));
    expect(err).toBeDefined();
    for (const p of want) expect(err).toContain(p);
    const after = new Database(file, { readonly: true });
    const afterTables = after
      .query<{ name: string }, []>(`select name from sqlite_master where type = 'table' order by name`)
      .all()
      .map((r) => r.name);
    expect(afterTables).toEqual(beforeTables);
    expect(after.query(`select * from brought_forward order by rowid`).all()).toEqual(beforeSteps);
    expect(
      after
        .query<{ type: string; name: string; sql: string | null }, []>(
          `select type, name, sql from sqlite_master where type in ('table', 'view', 'trigger', 'index') order by type, name`,
        )
        .all(),
    ).toEqual(beforeSchema);
    expect(has(after, "brought_forward")).toBe(true);
    expect(has(after, "catboat_forward")).toBe(false);
    expect(has(after, "catboat_assembly")).toBe(false);
    expect(has(after, "catboat_file")).toBe(false);
    expect(after.query(`select * from assembly_code order by assembly, name`).all()).toEqual(beforeCode);
    after.close();
    return file;
  };

  // Helper: restore 0.3.16 store, mutate, verify start() SUCCEEDS with data intact and set-aside waiting drafts
  const expectSetAside = async (
    name: string,
    mutate: (db: Database) => void,
    wantLive: string[],
    wantWaiting: Record<number, string[]>,
  ) => {
    const file = restore(name);
    const pre = new Database(file);
    mutate(pre);
    const noteCount = pre.query<{ n: number }, []>(`select count(*) n from note`).get()!.n;
    pre.close();
    const started = start(file);
    try {
      await settled(started.db);
      sound(started.db);
      expect(has(started.db, "catboat_assembly", "draft")).toBe(true);
      expect(started.db.query<{ n: number }, []>(`select count(*) n from note`).get()!.n).toBe(noteCount);
      if (wantLive.length) {
        expect(started.db.query(`select 1 from catboat_assembly_live`).all()).toEqual([]);
        const draft = started.db
          .query<{ id: number; tested: string; fails: number }, []>(
            `select id, tested, fails from catboat_assembly where approved is null and tested like 'Set aside%' and id > 4`,
          )
          .get();
        expect(draft?.fails).toBe(1);
        for (const p of wantLive) expect(draft!.tested).toContain(p);
      }
      for (const [id, parts] of Object.entries(wantWaiting)) {
        const w = started.db
          .query<{ tested: string; fails: number; draft: number }, [number]>(
            `select tested, fails, draft from catboat_assembly where id = ?`,
          )
          .get(Number(id));
        expect(w?.fails).toBe(1);
        for (const p of parts) expect(w!.tested).toContain(p);
      }
    } finally {
      started.stop();
    }
    return file;
  };

  // 1. Live code referencing retired 0.3.x link (token, who, label) AND waiting member_links.label -> starts on blank
  //    with live code preserved verbatim in a set-aside waiting draft (fails = 1) and waiting assembly 4 marked failed
  await expectSetAside(
    "retired-live-link",
    (db) => {
      db.run(`update assembly_code set code = 'create view link (token, who, label) as select token, who, label from member_links;'
        where assembly = 3 and name = 'notes.sql'`);
      db.run(`insert into assembly_code (assembly, name, code) values
        (4, 'm.sql', 'create view v_m as select label from member_links;')`);
    },
    ["assembly 3 (live) notes.sql: defines retired link (..., label)"],
    { 4: ["assembly 4 (waiting) m.sql: reads retired label from member_links"] },
  );

  // 2. Historical (already replaced) retired SQL is ignored and kept untouched as text (review 063, finding 3);
  //    waiting aliased member_links.label is set aside cleanly
  const histFile = await expectSetAside(
    "retired-historical",
    (db) => {
      db.run(`update assembly_code set code = 'create view "doc_skill" (who, doc, kind, key, fields) as select 1, ''skill'', ''a-word'', 1, json_object(''text'', (select count(*) from "member_link"));'
        where assembly = 1 and name = 'notes.sql'`);
      db.run(`insert into assembly_code (assembly, name, code) values
        (3, 'qlink.sql', 'create view if not exists main."link" ("token", "who", "label") as select token, who, agent from "member_links";'),
        (4, 'aliased.sql', 'create view v_aliased as select m."label" from main."member_links" m join "member_links" m2 on m.token = m2.token;')`);
    },
    [],
    { 4: ["assembly 4 (waiting) aliased.sql: reads retired label from member_links"] },
  );
  const histCheck = new Database(histFile, { readonly: true });
  expect(
    histCheck
      .query<{ code: string }, []>(`select code from catboat_assembly_code where assembly = 1 and name = 'notes.sql'`)
      .get()!.code,
  ).toContain("doc_skill");
  histCheck.close();

  // 3. Fatal structural conflicts (.html/.md leftovers and skill.sql/instructions.sql collisions) refuse BEFORE
  //    mutating the store (neither brought_forward nor kept_file nor assembly is touched — review 063, finding 2).
  expectRefused(
    "filename-collision",
    (db) => {
      db.run(`insert into assembly_code (assembly, name, code) values
        (1, 'old.html', '<p>old</p>'),
        (4, 'skill.sql', 'create view v_s as select 1;'), (4, 'instructions.sql', 'create view v_i as select 1;'),
        (3, 'skill.sql', '-- s'), (3, 'instructions.sql', '-- i');
        insert into assembly_live (name, assembly, since) values ('skill.sql', 3, 6), ('instructions.sql', 3, 7);`);
    },
    [
      "assembly 1 (historical) old.html: pre-0.2.0 .html/.md leftover",
      "assembly 4: collides on rename skill.sql -> instructions.sql",
      "live code: collides on rename skill.sql -> instructions.sql",
    ],
  );

  // Also verify blank() calls preflightRetainedUpgrade before fileTables() (so kept_file stays untouched too)
  const blankCollide = restore("blank-collision");
  const bcPre = new Database(blankCollide);
  bcPre.run(`insert into assembly_code (assembly, name, code) values (3, 'skill.sql', '-- s'), (3, 'instructions.sql', '-- i');
    insert into assembly_live (name, assembly, since) values ('skill.sql', 3, 6), ('instructions.sql', 3, 7);`);
  bcPre.close();
  expect(() => blank(blankCollide, { root: "foo", store: folder(`${dir}/files`), port: 0 })).toThrow(
    "live code: collides on rename skill.sql -> instructions.sql",
  );
  const bcCheck = new Database(blankCollide, { readonly: true });
  expect(has(bcCheck, "brought_forward")).toBe(true);
  expect(has(bcCheck, "catboat_file")).toBe(false);
  expect(has(bcCheck, "catboat_forward")).toBe(false);
  bcCheck.close();

  // 4. Waiting pre-0.4 *.migration.sql and split collision (tags.sql + tags.step.sql) are set aside cleanly;
  //    historical *.migration.sql is ignored (review 063, findings 1 & 3)
  await expectSetAside(
    "split-collision",
    (db) => {
      db.run(`insert into assembly_code (assembly, name, code) values
        (1, 'old.migration.sql', 'create view v_old as select 1;'),
        (4, 'foo.step.sql', 'select 1;'), (4, 'foo.migration.sql', 'select 2;'),
        (4, 'tags.step.sql', 'select 1;')`);
    },
    [],
    {
      4: [
        "assembly 4 (waiting) foo.migration.sql: pre-0.4.0 store already has a .migration.sql file",
        "assembly 4 (waiting) tags.sql: cannot split tables into tags.migration.sql",
      ],
    },
  );

  // 5. Unclassified DDL (create table without if not exists, top-level insert), unclosed comment, and missing live table
  //    all start cleanly with exact reasons recorded in set-aside waiting drafts
  await expectSetAside(
    "unclassified-ddl",
    (db) => {
      db.run(`update assembly_code set code = 'create table raw_t (x); insert into note (text) values (''x'');'
        where assembly = 4 and name = 'tags.sql'`);
      db.run(`update assembly_code set code = 'create table if not exists ghost (x);'
        where assembly = 3 and name = 'notes.sql'`);
      db.run(
        `insert into assembly_code (assembly, name, code) values (4, 'open.sql', 'create view v as select 1; /*')`,
      );
    },
    ["assembly 3 (live) notes.sql: declares table ghost not present in the store"],
    {
      4: [
        "assembly 4 (waiting) tags.sql: contains `create table` that cannot be split automatically",
        "assembly 4 (waiting) tags.sql: contains `insert` that cannot be split automatically",
        "assembly 4 (waiting) open.sql: a comment `/*` is never closed by `*/`",
      ],
    },
  );

  // 6. Clean upgrade of waiting assembly with BOTH tables + unique index + views, skill.sql & places rename, approved table-only SQL
  const okFile = restore("retained-clean");
  const pre = new Database(okFile);
  pre.run(`
    update assembly_code set code =
      'create table if not exists tag (note integer references note on delete cascade, word text);' || char(10) ||
      'create unique index if not exists tag_unique on tag (note, word);' || char(10) ||
      'create view doc_tags (who, doc, kind, key, fields) as select a.who, ''tags'', ''a-tag'', t.rowid, json_object(''word'', t.word) from asks a, tag t;'
      where assembly = 4 and name = 'tags.sql';
    insert into assembly_code (assembly, name, code) values
      (3, 'skill.sql', '-- helper comments'),
      (3, 'only-table.sql', 'create table if not exists note (id integer primary key, text, by, file);');
    insert into assembly_live (name, assembly, since) values ('skill.sql', 3, 6), ('only-table.sql', 3, 7);
    update assembly set places = '["skill.sql","done.step.sql","notes.sql"]' where id = 3;
  `);
  pre.close();
  const up = start(okFile);
  try {
    await settled(up.db);
    sound(up.db);
    // Waiting assembly 4 split into both tags.migration.sql AND tags.sql, and passed automatic re-trial
    const a4 = up.db
      .query<{ name: string; code: string }, []>(
        `select name, code from catboat_assembly_code where assembly = 4 order by name`,
      )
      .all();
    expect(a4.map((r) => r.name)).toEqual(["a-note.js", "tags.migration.sql", "tags.sql"]);
    expect(a4.find((r) => r.name === "tags.migration.sql")!.code).toContain("create table if not exists tag");
    expect(a4.find((r) => r.name === "tags.migration.sql")!.code).toContain(
      "create unique index if not exists tag_unique",
    );
    expect(a4.find((r) => r.name === "tags.sql")!.code).toContain("create view doc_tags");
    expect(a4.find((r) => r.name === "tags.sql")!.code).not.toContain("create table");
    // skill.sql -> instructions.sql in live, code, and places; done.step.sql -> done.migration.sql in places
    expect(
      up.db.query(`select name from catboat_assembly_live where name in ('skill.sql', 'instructions.sql')`).all(),
    ).toEqual([{ name: "instructions.sql" }]);
    expect(up.db.query(`select places from catboat_assembly where id = 3`).get()).toEqual({
      places: '["instructions.sql","done.migration.sql","notes.sql"]',
    });
    expect(
      up.db.query(`select code from catboat_assembly_code where assembly = 3 and name = 'only-table.sql'`).get(),
    ).toEqual({ code: "-- tables already created" });
  } finally {
    up.stop();
  }

  // 7. Waiting DDL-only file whose name is currently live keeps `name = ''` so approving removes old live views/triggers
  // AND reverting restores them (review 054, finding 1); plus behind waiting draft with pre-existing `assembly_seen`
  // gets draft bumped and `seen` cleared so stale approval / preview evidence is refused (review 054, finding 3).
  const liveReplaceFile = restore("retained-live-replace");
  const pre2 = new Database(liveReplaceFile);
  pre2.run(`
    insert into assembly_code (assembly, name, code) values
      (3, 'extra.sql', 'create view doc_extra (who, doc, kind, key, fields) as select a.who, ''extra'', ''an-extra'', 1, json_object(''v'', 1) from asks a;');
    insert into assembly_live (name, assembly, since) values ('extra.sql', 3, 6);
    insert into assembly_code (assembly, name, code) values
      (4, 'extra.sql', 'create table if not exists extra_tbl (id integer primary key);');
    update assembly set against = 2, version = 1, tried = 'It runs' where id = 4;
    create table if not exists assembly_seen (assembly integer not null, member integer not null, version integer not null, turn integer not null, primary key (assembly, member));
    insert or replace into assembly_seen (assembly, member, version, turn) values (4, 1, 1, 3);
  `);
  pre2.close();
  const rep = start(liveReplaceFile);
  try {
    await settled(rep.db);
    sound(rep.db);
    // extra.sql kept as '' (removal) alongside extra.migration.sql, draft bumped to 2, and assembly_seen cleared
    expect(
      rep.db
        .query<{ name: string; code: string }, []>(
          `select name, code from catboat_assembly_code where assembly = 4 and name glob 'extra*' order by name`,
        )
        .all(),
    ).toEqual([
      { name: "extra.migration.sql", code: "create table if not exists extra_tbl (id integer primary key);" },
      { name: "extra.sql", code: "" },
    ]);
    expect(rep.db.query(`select draft from catboat_assembly where id = 4`).get()).toEqual({ draft: 2 });
    expect(rep.db.query(`select count(*) n from catboat_assembly_seen where assembly = 4`).get()).toEqual({ n: 0 });
    // old { draft: 1, version: 3 } refused as changed, and { draft: 2, version: 3 } refused until freshly previewed!
    expect(
      refused(() =>
        rep.s.write(1, {
          doc: "assemblies",
          kind: "an-assembly",
          key: 4,
          fields: { approve: { draft: 1, version: 3 } },
        }),
      ),
    ).toBe("it has been written again since: look at it again");
    expect(
      refused(() =>
        rep.s.write(1, {
          doc: "assemblies",
          kind: "an-assembly",
          key: 4,
          fields: { approve: { draft: 2, version: 3 } },
        }),
      ),
    ).toBe("the app has changed since it was written: try it on the app as it is, then approve it");
    // preview assembly 4 on draft 2, then approve -> extra_tbl exists AND old live doc_extra view is GONE!
    const sent: Record<string, any>[] = [];
    const ws = {
      data: { link: "foo", who: 1, docs: [] },
      send: (text: string) => sent.push(...spread(JSON.parse(text))),
      subscribe() {},
      unsubscribe() {},
    } as unknown as Parameters<typeof rep.s.websocket.message>[0];
    rep.s.websocket.message(ws, JSON.stringify({ try: 4, open: "notes" }));
    rep.s.websocket.message(ws, JSON.stringify({ try: 4, seen: 1 }));
    rep.s.websocket.message(ws, JSON.stringify({ try: 4, shut: 1 }));
    rep.s.write(1, { doc: "assemblies", kind: "an-assembly", key: 4, fields: { approve: { draft: 2, version: 3 } } });
    expect(has(rep.db, "extra_tbl")).toBe(true);
    expect(rep.db.query(`select 1 from sqlite_master where type = 'view' and name = 'doc_extra'`).get()).toBeNull();
    expect(rep.db.query(`select 1 from catboat_assembly_live where name = 'extra.sql'`).get()).toBeNull();
    // revert assembly 4 -> old live extra.sql (doc_extra) is restored!
    rep.s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
    await settled(rep.db);
    const rev = rep.s.read(1, "assemblies").at(-1)!;
    rep.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: rev.key,
      fields: { approve: { draft: rev.fields!.draft, version: 4 } },
    });
    expect(rep.db.query(`select 1 from sqlite_master where type = 'view' and name = 'doc_extra'`).get()).not.toBeNull();
    await settled(rep.db);
  } finally {
    rep.stop();
  }
});

test("Stage 8 / review 055 finding 1 (todo 288) & review 063: retained 0.3.16 Notes JS/CSS carries forward live, and un-carriable pre-0.4 JS/CSS is set aside cleanly", async () => {
  // 1. Un-carriable pre-0.4 JS/CSS patterns on waiting assembly 4 are set aside verbatim (fails = 1, reason in tested)
  //    without blocking startup or losing any row.
  const refusals: [string, string, string][] = [
    ["a-note.js", `import { define } from "lightsail/thing";`, "lightsail"],
    ["notes.css", `lightsail-doc { display: block; }`, "lightsail"],
    ["a-note.js", `const n = this.names();`, "Thing.names()"],
    ["a-note.js", `const n = this.named("x");`, "Thing.names()"],
    ["a-note.js", `import { route } from "catboat/route"; route({ "/a": () => {} }, "/a");`, "positional route()"],
    ["a-note.js", `import { route } from "catboat/route"; route(places, "/a");`, "positional route()"],
    ["a-note.js", `this.edits(el, fn);`, "positional Thing.edits()"],
    // review 056 finding 3: ambiguous CSS selector, DOM querySelector, and non-this attribute read set aside
    ["notes.css", `[done] { opacity: 0.5; }`, "ambiguous CSS attribute selector [done]"],
    ["a-note.js", `document.querySelector("a-note[done]");`, "reads field [done] in DOM selector"],
    ["a-note.js", `otherEl.hasAttribute("done");`, `reads field "done" on non-this element`],
    // review 056 finding 4: carried module failing syntax validation set aside verbatim
    ["a-note.js", `import { typed } from "catboat/thing";\nfunction bad( {`, "failed syntax validation"],
  ];
  for (const [idx, [name, code, expected]] of refusals.entries()) {
    const f = restore(`refuse-${idx}`);
    const pre = new Database(f);
    pre.run(`update assembly_code set code = ? where assembly = 4 and name = ?`, [code, name]);
    if (!pre.query(`select changes() n`).get() || pre.query<{ n: number }, []>(`select changes() n`).get()!.n === 0)
      pre.run(`insert into assembly_code (assembly, name, code) values (4, ?, ?)`, [name, code]);
    pre.close();
    const s = start(f);
    try {
      await settled(s.db);
      sound(s.db);
      const a4 = s.db
        .query<{ tested: string; fails: number }, []>(`select tested, fails from catboat_assembly where id = 4`)
        .get()!;
      expect(a4.fails).toBe(1);
      expect(a4.tested).toContain(expected);
      expect(
        s.db
          .query<{ code: string }, [string]>(`select code from catboat_assembly_code where assembly = 4 and name = ?`)
          .get(name)!.code,
      ).toBe(code);
    } finally {
      s.stop();
    }
  }

  // 2. Upgraded 0.3.16 Notes store runs live on a real blank() server: carried typed() shim, carried catboat.define,
  //    carried getAttribute/hasAttribute -> data-*, carried notes.css a-note[data-done], and revert to assembly 1!
  const file = restore("notes-live");
  const srv = blank(file, { root: "foo", store: folder(`${dir}/files`), port: 0 });
  const base = `http://localhost:${srv.server.port}`;
  try {
    await settled(srv.db);
    // Verify carried notes.css uses [data-done] and carried home-page.js shims typed() + imports catboat
    const css = srv.db
      .query<{ code: string }, []>(`select code from catboat_assembly_code where assembly = 3 and name = 'notes.css'`)
      .get()!.code;
    const home = srv.db
      .query<{ code: string }, []>(
        `select code from catboat_assembly_code where assembly = 1 and name = 'home-page.js'`,
      )
      .get()!.code;
    expect(css).toContain("a-note[data-done]::part(text)");
    expect(home).toContain("function typed(");
    expect(home).toContain("const catboat = { ..._ct");
    expect(home).not.toContain(`import { typed }`);

    // Open live page in happy-dom via blank()'s HTML and native ES module routes
    const html = await Bun.file(new URL("../../examples/blank/index.html", import.meta.url)).text();
    browser.link = "foo";
    enter(`${base}/`);
    try {
      const { resetCode } = await import("catboat/code");
      resetCode();
      document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.lastIndexOf("<script"));
      await import("../../examples/blank/page.ts");
      await until(() => document.querySelectorAll("a-note").length === 2, "two 0.3.16 notes rendered");
      const texts = () => [...document.querySelectorAll("a-note")].map((el) => part(el, "text").textContent);
      expect(texts()).toEqual(["Shopping", "Sam's note"]);
      // Existing note 1 has file, note 2 is done
      const [n1, n2] = [...document.querySelectorAll("a-note")];
      expect([part(n1, "file").hidden, part(n1, "done").getAttribute("aria-pressed")]).toEqual([false, "false"]);
      expect([part(n2, "file").hidden, part(n2, "done").getAttribute("aria-pressed")]).toEqual([true, "true"]);

      // Add a 3rd note using carried typed() shim on #new-note (pressing Enter)
      const input = document.getElementById("new-note") as HTMLInputElement;
      input.value = "Carried forward";
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      await until(() => document.querySelectorAll("a-note").length === 3, "third note added via typed() shim");
      expect(texts()).toEqual(["Shopping", "Sam's note", "Carried forward"]);

      // Toggle done on the 3rd note via carried hasAttribute("data-done")
      const n3 = document.querySelectorAll("a-note")[2]!;
      expect(part(n3, "done").getAttribute("aria-pressed")).toBe("false");
      part(n3, "done").click();
      await until(() => part(n3, "done").getAttribute("aria-pressed") === "true", "third note marked done");
      expect(n3.hasAttribute("data-done")).toBe(true);
    } finally {
      await leave();
    }

    // Revert assembly 3 -> assembly 1's carried a-note.js renders all 3 notes without error
    srv.s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } });
    await settled(srv.db);
    const rev = srv.s.read(1, "assemblies").at(-1)!;
    srv.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: rev.key,
      fields: { approve: { draft: rev.fields!.draft, version: 3 } },
    });
    await settled(srv.db);
    const revNoteJs = srv.db
      .query<{ code: string }, []>(`select code from catboat_assembly_code where assembly = 5 and name = 'a-note.js'`)
      .get()!.code;
    expect(revNoteJs).toContain(`getAttribute("data-text")`);
    expect(revNoteJs).toContain(`getAttribute("data-file")`);
  } finally {
    await srv.server.stop(true);
    srv.db.close();
  }

  // 3. Review 056 findings 3 & 4 edge cases: native HTML attrs preserved, spaced custom selectors rewritten,
  //    historical-only fields scoped to their own assembly, aliased `typed as enter` & existing `catboat` binding
  //    preserved, options `route({ home, places })` accepted, and comments mentioning `lightsail` ignored.
  const edgeFile = restore("carry-edges");
  const preEdge = new Database(edgeFile);
  preEdge.run(
    `insert into assembly_code (assembly, name, code) values
     (1, 'hist.sql', 'create view doc_hist as select 1, ''hist'', ''a-hist'', 1, json_object(''legacy_only'', 1, ''disabled'', 1);'),
     (4, 'edge.css', '/* formerly lightsail */\nbutton[disabled] { opacity: 0.4; }\na-note[done = "1"]::part(text) { color: gray; }\n:host([done]) { display: block; }'),
     (4, 'edge.js', '// migrated from lightsail\nimport * as catboat from "catboat/thing";\nimport { typed as enter } from "catboat/thing";\nimport { route } from "catboat/route";\nroute({ home: "/a", places: { "/a": () => {} } });\nfunction f(btn) { return [btn.hasAttribute("disabled"), btn.hasAttribute("legacy_only"), enter, catboat]; }');`,
  );
  preEdge.close();
  const edge = start(edgeFile);
  try {
    await settled(edge.db);
    const edgeCss = edge.db
      .query<{ code: string }, []>(`select code from catboat_assembly_code where assembly = 4 and name = 'edge.css'`)
      .get()!.code;
    const edgeJs = edge.db
      .query<{ code: string }, []>(`select code from catboat_assembly_code where assembly = 4 and name = 'edge.js'`)
      .get()!.code;
    expect(edgeCss).toContain("button[disabled]");
    expect(edgeCss).toContain('a-note[data-done = "1"]::part(text)');
    expect(edgeCss).toContain(":host([data-done])");
    expect(edgeJs).toContain("function enter(");
    expect(edgeJs).not.toContain("const catboat =");
    expect(edgeJs).toContain('btn.hasAttribute("disabled")');
    expect(edgeJs).toContain('btn.hasAttribute("legacy_only")');
  } finally {
    edge.stop();
  }
});

test("review 063: live set-aside omits already-ran .step.sql, carries clean siblings, keeps reasons in says, and approves cleanly after fixing", async () => {
  const file = restore("review-063-e2e");
  const pre = new Database(file);
  const notesBefore = pre.query<{ n: number }, []>(`select count(*) n from note`).get()!.n;
  pre.run(`
    insert into assembly_code (assembly, name, code) values
      (3, 'seed.step.sql', 'insert into note (text, by) values (''seeded once'', 1);'),
      (3, 'bad.js', 'import { Thing, define } from "catboat/thing"; export class X extends Thing { constructor() { super(); this.edits(this, () => {}); } } define("x-bad", X);');
    insert into assembly_live (name, assembly, since) values ('seed.step.sql', 3, 6), ('bad.js', 3, 7);
  `);
  pre.close();

  const srv = blank(file, { root: "foo", store: folder(`${dir}/files`), port: 0 });
  try {
    await settled(srv.db);
    // All existing rows preserved; server starts cleanly on blank with live set cleared
    expect(srv.db.query<{ n: number }, []>(`select count(*) n from note`).get()!.n).toBe(notesBefore);
    expect(srv.db.query(`select 1 from catboat_assembly_live`).all()).toEqual([]);

    const draft = srv.db
      .query<{ id: number; says: string; tested: string; fails: number }, []>(
        `select id, says, tested, fails from catboat_assembly where approved is null and id > 4`,
      )
      .get()!;
    expect(draft.fails).toBe(1);
    expect(draft.says).toContain("positional Thing.edits()");
    expect(draft.tested).toContain("positional Thing.edits()");

    const files = new Map(
      srv.db
        .query<{ name: string; code: string }, [number]>(
          `select name, code from catboat_assembly_code where assembly = ?`,
        )
        .all(draft.id)
        .map((r) => [r.name, r.code]),
    );
    // Already-ran .step.sql omitted; clean sibling DDL and CSS already carried into the draft
    expect(files.has("seed.step.sql")).toBe(false);
    expect(files.has("seed.migration.sql")).toBe(false);
    expect(files.get("notes.sql")).not.toContain("create table");
    expect(files.get("notes.css")).toContain("a-note[data-done]");
    expect(files.get("bad.js")).toContain("this.edits(this,");

    // Rewrite only the flagged file; reasons remain in `says` even after trial overwrites `tested`
    srv.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: draft.id,
      fields: {
        code: {
          "bad.js": `import { Thing, define } from "catboat/thing"; export class X extends Thing {} define("x-bad", X);`,
        },
      },
    });
    await settled(srv.db);
    const ready = srv.db
      .query<{ draft: number; version: number; says: string; fails: number; tested: string }, [number]>(
        `select draft, (select coalesce(max(version), 0) from catboat_assembly) version, says, fails, tested from catboat_assembly where id = ?`,
      )
      .get(draft.id)!;
    expect(ready.fails).toBe(0);
    expect(ready.says).toContain("positional Thing.edits()");

    // Edited draft (draft > 1) requires preview before approving even on the same version (todo 299)
    expect(() =>
      srv.s.write(1, {
        doc: "assemblies",
        kind: "an-assembly",
        key: draft.id,
        fields: { approve: { draft: ready.draft, version: ready.version } },
      }),
    ).toThrow("it has been edited: preview it before approving");
    srv.db.run(`insert into catboat_assembly_seen (assembly, member, draft, version) values (?, 1, ?, ?)`, [
      draft.id,
      ready.draft,
      ready.version,
    ]);
    // Approve: step does NOT re-run (no duplicate 'seeded once' row), doc_notes and bad.js are live
    srv.s.write(1, {
      doc: "assemblies",
      kind: "an-assembly",
      key: draft.id,
      fields: { approve: { draft: ready.draft, version: ready.version } },
    });
    await settled(srv.db);
    expect(srv.db.query<{ n: number }, []>(`select count(*) n from note`).get()!.n).toBe(notesBefore);
    expect(srv.db.query(`select 1 from sqlite_master where type = 'view' and name = 'doc_notes'`).get()).not.toBeNull();
    expect(srv.db.query(`select 1 from catboat_assembly_live where name = 'bad.js'`).get()).not.toBeNull();
  } finally {
    await srv.server.stop(true);
    srv.db.close();
  }

  // Also works if `upgradeRetained` is called on a store without a `member` table (owner = null)
  const { upgradeRetained } = await import("../../src/assembly-sql.ts");
  const bare = new Database(":memory:");
  bare.run(
    `create table catboat_assembly (id integer primary key autoincrement, says, by, via, at, version integer not null default 1, tried, approved, approver, turn, against, fails, places);
     create table catboat_assembly_code (assembly integer, name, code, since);
     create table catboat_assembly_live (name primary key, assembly, since);
     create table catboat_assembly_seen (assembly integer, member integer, version integer, turn integer);
     create table catboat_forward (name text primary key, at text not null default current_timestamp);
     insert into catboat_assembly (id, says, by, version, approved, turn) values (1, 'old', 1, 1, '2026-01-01', 1);
     insert into catboat_assembly_code (assembly, name, code) values (1, 'bad.js', 'this.edits(this, () => {});');
     insert into catboat_assembly_live (name, assembly, since) values ('bad.js', 1, 1);`,
  );
  upgradeRetained(bare);
  expect(
    bare.query<{ by: number | null; fails: number }, []>(`select by, fails from catboat_assembly where id = 2`).get(),
  ).toEqual({ by: null, fails: 1 });
  bare.close();
});
