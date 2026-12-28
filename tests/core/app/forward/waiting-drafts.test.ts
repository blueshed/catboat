// A store from 0.4.5 with drafts waiting: what is brought forward when it is opened by this version, with `app()` or without.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { catboat } from "catboat";
import { app } from "catboat/app";
import { assemblies } from "catboat/assemblies";
import { members } from "catboat/members";

import { approve, assembly, edit, no, settled } from "../../building/assemblies-harness.ts";

test("upgrading a 0.4.5 store invalidates waiting SQL drafts, orders live SQL by name, works without app(), keeps encrypt/decrypt, and refuses temp objects", async () => {
  // 1. 629: Waiting SQL drafts (replacement without drop view, and "" removal) are invalidated on 0.5.0 upgrade
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  const boot = () => app(on, "", { root: "foo", assemblies: true, compute: false });
  let { s } = boot();
  const groceriesTable = `
    create table grocery (id integer primary key, name text);
    insert into grocery (name) values ('plum');`;
  const groceriesView = `
    create view doc_groceries (who, doc, kind, key, fields) as
      select a.who, 'groceries', 'a-product', g.id, json_object('name', g.name) from asks a join grocery g;`;
  await s.write(
    1,
    assembly({ "groceries.migration.sql": groceriesTable, "groceries.sql": groceriesView }, "groceries"),
  );
  await settled(on);
  await s.write(1, edit(1, approve(1, 0)));
  // Simulate pre-0.5.0 state: live SQL still in catboat_assembly_live, old step not yet run, two waiting drafts with stale passing trials & seen rows
  on.run(
    `delete from catboat_forward where name in ('an assembly runs its sql once', 'assembly sql runs once', 'what a start makes')`,
  );
  on.run(`drop view doc_groceries`);
  on.run(`insert into catboat_assembly_live (name, assembly, since) values ('groceries.sql', 1, 1)`);
  on.run(
    `insert into catboat_assembly (id, says, by, against, draft, tested, fails) values
       (2, 'add price', 1, 1, 1, 'It runs', 0),
       (3, 'retire groceries', 1, 1, 1, 'It runs', 0)`,
  );
  on.run(
    `insert into catboat_assembly_code (assembly, name, code) values
       (2, 'groceries.sql', 'create view doc_groceries (who, doc, kind, key, fields) as select a.who, ''groceries'', ''a-product'', g.id, json_object(''name'', g.name, ''price'', 12) from asks a join grocery g;'),
       (3, 'groceries.sql', '')`,
  );
  on.run(`insert into catboat_assembly_seen (assembly, member, draft, version) values (2, 1, 1, 1), (3, 1, 1, 1)`);
  // Upgrade start: live groceries.sql promoted, stale trial & preview evidence cleared for waiting SQL drafts
  ({ s } = boot());
  expect(on.query(`select count(*) n from catboat_assembly_seen`).get()).toEqual({ n: 0 });
  expect((await s.read(1, "groceries")).map((t) => t.fields)).toEqual([{ name: "plum" }]);
  await settled(on);
  const d2 = on
    .query<{ tested: string; fails: number }, []>(`select tested, fails from catboat_assembly where id = 2`)
    .get()!;
  const d3 = on
    .query<{ tested: string; fails: number }, []>(`select tested, fails from catboat_assembly where id = 3`)
    .get()!;
  expect(d2.fails).toBe(1);
  expect(d2.tested).toContain("already exists");
  expect(d3.fails).toBe(1);
  expect(d3.tested).toContain(`SQL runs once and isn't taken away with ""`);
  expect(await no(() => s.write(1, edit(2, approve(1, 1))))).toBe(
    "it failed on a copy of the store: it is written again first",
  );
  expect(await no(() => s.write(1, edit(3, approve(1, 1))))).toBe(
    "it failed on a copy of the store: it is written again first",
  );
  // Defense-in-depth: even if a stored "" SQL draft were pre-stamped passing, approval refuses it in-process too
  on.run(`update catboat_assembly set tested = 'It runs', fails = 0 where id = 3`);
  expect(await no(() => s.write(1, edit(3, approve(1, 1))))).toBe(
    `SQL runs once and isn't taken away with "": write a migration to change or drop what it made`,
  );
  on.run(`update catboat_assembly set fails = 1 where id = 3`);
  // Rewriting draft 2 with explicit drop view passes, approves, and persists across restart
  await s.write(
    1,
    edit(2, {
      code: {
        "groceries.sql": `drop view if exists doc_groceries;
          create view doc_groceries (who, doc, kind, key, fields) as
            select a.who, 'groceries', 'a-product', g.id, json_object('name', g.name, 'price', 12) from asks a join grocery g;`,
      },
    }),
  );
  await settled(on);
  on.run(`insert into catboat_assembly_seen (assembly, member, draft, version) values (2, 1, 2, 1)`);
  await s.write(1, edit(2, approve(2, 1)));
  ({ s } = boot());
  expect((await s.read(1, "groceries")).map((t) => t.fields)).toEqual([{ name: "plum", price: 12 }]);
  // Rewriting draft 3 with explicit drop view retires the view and keeps it gone across restart
  await s.write(1, edit(3, { code: { "groceries.sql": "drop view if exists doc_groceries;" } }));
  await settled(on);
  on.run(`insert into catboat_assembly_seen (assembly, member, draft, version) values (3, 1, 2, 2)`);
  await s.write(1, edit(3, approve(2, 2)));
  ({ s } = boot());
  expect(await s.list(1)).not.toContain("groceries");
  on.close();

  // Waiting draft with NO live SQL is also invalidated on upgrade
  const noLive = new Database(":memory:");
  noLive.run(`pragma foreign_keys = on`);
  app(noLive, "", { root: "foo", assemblies: true, compute: false });
  noLive.run(`delete from catboat_forward where name = 'an assembly runs its sql once'`);
  noLive.run(
    `insert into catboat_assembly (id, says, by, against, draft, tested, fails) values (1, 'old', 1, 0, 1, 'It runs', 0)`,
  );
  noLive.run(`insert into catboat_assembly_code (assembly, name, code) values (1, 'gone.sql', '')`);
  app(noLive, "", { root: "foo", assemblies: true, compute: false });
  await settled(noLive);
  expect(noLive.query<{ fails: number }, []>(`select fails from catboat_assembly where id = 1`).get()).toEqual({
    fails: 1,
  });
  noLive.close();

  // 2. 637 & 640: Live SQL where name order and `since` order disagree, started via members(db, a.sql) without app()
  const ord = new Database(":memory:");
  ord.run(`pragma foreign_keys = on`);
  const w0 = assemblies(ord, "");
  members(ord, w0.sql, { root: "foo" });
  ord.run(
    `create table task (id integer primary key, title text); create table card (id integer primary key, title text);`,
  );
  ord.run(
    `insert into catboat_assembly (id, says, by, against, version, approved) values (1, 'tasks', 1, 0, 1, '2026-01-01T00:00:00Z'), (2, 'board', 1, 1, 2, '2026-01-01T00:00:01Z')`,
  );
  ord.run(
    `insert into catboat_assembly_code (assembly, name, code, since) values
       (1, 'tasks.sql', 'create view doc_tasks (who, doc, kind, key, fields) as select a.who, ''tasks'', ''a-task'', t.id, json_object(''title'', t.title) from asks a join task t; create trigger card_from_task instead of insert on doc_board begin insert into card (title) values (new.fields ->> ''title''); end;', 1),
       (2, 'board.sql', 'create view doc_board (who, doc, kind, key, fields) as select a.who, ''board'', ''a-card'', c.id, json_object(''title'', c.title) from asks a join card c;', 2)`,
  );
  ord.run(`insert into catboat_assembly_live (name, assembly, since) values ('tasks.sql', 1, 1), ('board.sql', 2, 2)`);
  ord.run(`delete from catboat_forward where name in ('what a start makes', 'assembly sql runs once')`);
  // Starting without app(): members(ord, w1.sql) promotes live SQL in name order (board.sql before tasks.sql)
  const w1 = assemblies(ord, "");
  members(ord, w1.sql, { root: "foo" });
  const tOrd = catboat(ord);
  await tOrd.write(1, { doc: "board", kind: "a-card", fields: { title: "hello" } });
  expect((await tOrd.read(1, "board")).map((x) => x.fields)).toEqual([{ title: "hello" }]);
  ord.close();

  // 3. 638: Assembly approved before LINK_KEY keeps encrypt()/decrypt() intact when secret is added later
  const enc = new Database(":memory:");
  enc.run(`pragma foreign_keys = on`);
  const unsealed = app(enc, "", { root: "foo", assemblies: true, compute: false });
  await unsealed.s.write(
    1,
    assembly(
      {
        "shop.sql": `
          create table customer (id integer primary key, name text, token text unique);
          drop view if exists link;
          create view link (token, who, agent) as
            select token, who, agent from member_links
            union all select token, 'customer/' || id, 0 from customer;
          create view doc_customers (who, doc, kind, key, fields) as
            select a.who, 'customers', 'a-customer', c.id,
              json_object('name', c.name, 'path', '/customer?link=' || decrypt(c.token))
            from asks a join customer c;
          create trigger add_customer instead of insert on doc_customers when new.kind = 'a-customer' begin
            insert into customer (name, token) values (new.fields ->> 'name', encrypt(lower(hex(randomblob(16)))));
          end;`,
      },
      "shop",
    ),
  );
  await settled(enc);
  await unsealed.s.write(1, edit(1, approve(1, 0)));
  await unsealed.s.write(1, { doc: "customers", kind: "a-customer", fields: { name: "Ada" } });
  // Restart WITH LINK_KEY on a reopened Database: existing token sealed, view decrypts cleanly, new insert encrypts cleanly
  const enc2 = Database.deserialize(enc.serialize());
  enc2.run(`pragma foreign_keys = on`);
  const sealedApp = app(enc2, "", { root: "foo", secret: "my-secret-key", assemblies: true, compute: false });
  const rawTok = enc2.query<{ token: string }, []>(`select token from customer where name = 'Ada'`).get()!.token;
  expect(rawTok).toStartWith("sealed.");
  const adaPath = ((await sealedApp.s.read(1, "customers"))[0]!.fields as { path: string }).path;
  expect(adaPath).not.toContain("sealed.");
  expect(adaPath).toStartWith("/customer?link=");
  await sealedApp.s.write(1, { doc: "customers", kind: "a-customer", fields: { name: "Grace" } });
  expect(await sealedApp.s.read(1, "customers")).toHaveLength(2);
  enc2.close();
  enc.close();

  // 4. 639, 632, 634: Refuse temp SQL objects; served query.md doc_members snippet passes in Blank; replacing .md keeps slot
  const misc = new Database(":memory:");
  misc.run(`pragma foreign_keys = on`);
  const { s: ms } = app(misc, "", {
    root: "foo",
    assemblies: true,
    compute: false,
    mcp: true,
    agent: { name: "bot", token: "bot-tok" },
  });
  await ms.open(1, "assemblies");
  for (const [label, badSql] of [
    ["temp view", "create temp view link (token, who, agent) as select 'pwned', 1, 0;"],
    ["temporary trigger", "create temporary trigger zz after insert on main.member begin select 1; end;"],
    ["temp schema", "create view temp.link (token, who, agent) as select 'pwned', 1, 0;"],
  ] as const) {
    const added = await ms.write(1, assembly({ "t.sql": badSql }, label));
    await settled(misc);
    const id = added.find((t) => t.kind === "an-assembly")!.key as number;
    const res = misc
      .query<{ tested: string; fails: number }, [number]>(`select tested, fails from catboat_assembly where id = ?`)
      .get(id)!;
    expect(res.fails).toBe(1);
    expect(res.tested).toContain("an assembly makes nothing temporary");
  }
  // In-process check of checkSql() temp guard: refuses temp.* target and allows `temp.a` after `as`
  const { checkSql } = await import("../../../../src/building/sql.ts");
  expect(() => checkSql("create view temp.link as select 1;")).toThrow("an assembly makes nothing temporary");
  expect(checkSql("create view v as select temp.a from temp;")).toContain("create view v");
  // 632: Exact served query.md doc_members replacement snippet passes trial and approves in Blank
  const queryRef = assemblies.words.named.query!;
  const snippet = /drop view if exists doc_members;[^`]+/.exec(queryRef)?.[0];
  expect(snippet).toBeDefined();
  const boatsAdded = await ms.write(
    1,
    assembly({ "boats.sql": `create table boat (id integer primary key, by integer); ${snippet}` }, "boats"),
  );
  await settled(misc);
  const boatsId = boatsAdded.find((t) => t.kind === "an-assembly")!.key as number;
  expect(
    misc.query<{ fails: number }, [number]>(`select fails from catboat_assembly where id = ?`).get(boatsId),
  ).toEqual({ fails: 0 });
  await ms.write(1, edit(boatsId, approve(1, 0)));
  expect(((await ms.read(1, "members"))[0]!.fields as { boats?: number }).boats).toBe(0);
  // 634: Replacing an earlier .md instruction keeps its original slot before later .md files
  const m1 = (await ms.write(1, assembly({ "first.md": "FIRST_V1" }, "m1"))).find((t) => t.kind === "an-assembly")!
    .key as number;
  await settled(misc);
  await ms.write(1, edit(m1, approve(1, 1)));
  const m2 = (await ms.write(1, assembly({ "second.md": "SECOND_V1" }, "m2"))).find((t) => t.kind === "an-assembly")!
    .key as number;
  await settled(misc);
  await ms.write(1, edit(m2, approve(1, 2)));
  const m3 = (await ms.write(1, assembly({ "first.md": "FIRST_V2", "third.md": "THIRD_V1" }, "m3"))).find(
    (t) => t.kind === "an-assembly",
  )!.key as number;
  await settled(misc);
  await ms.write(1, edit(m3, approve(1, 3)));
  const words = (await ms.read(1, "code"))
    .filter((t) => t.kind === "a-word")
    .map((t) => (t.fields as { code: string }).code);
  expect(words).toEqual(["FIRST_V2", "SECOND_V1", "THIRD_V1"]);
  misc.close();
});
