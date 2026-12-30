// `catboat/assemblies`: trial execution, SQL sandboxing, sealed stores, and component checks on a copy.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { catboat } from "catboat";
import { assemblies } from "catboat/assemblies";
import { members } from "catboat/members";

import { approve, assembly, edit, makeAssemblyStore, no, RUNS, settled } from "../assemblies/assemblies-harness.ts";

const sql = "";

test("on a sealed store, a copy's links are sealed too, and open to the copy's own; nothing else", async () => {
  const on = new Database(":memory:");
  const w = assemblies(on, "");
  const made = members(on, w.sql, { root: "foo", secret: "a key" });
  const t = catboat(on, "a key");
  w.serve(t, made);
  // something encrypted by the store's secret, kept where no link is
  on.run(`create table kept (sealed); insert into kept values (encrypt('a secret thing'))`);
  const tell = `create table ask (x); create trigger tell after insert on ask begin
    select raise(abort, 'opens the copy''s') where (select decrypt(token) from catboat_link) glob 'copy.*';
    select raise(abort, 'opens the store''s') where (select decrypt(sealed) from kept) is not null;
    select raise(abort, 'opens neither'); end; insert into ask values (1);`;
  for (const [q, said] of [
    [tell, "opens the copy's"],
    [tell.replace(/select raise\(abort, 'opens the copy''s'\)[^;]*;/, ""), "opens neither"],
  ]) {
    await t.write(1, assembly({ "tell.migration.sql": q! }));
    await settled(on);
    const [d] = await t.open(1, "assemblies");
    expect(d!.fields!.tested).toBe(`It fails on a copy of the store: tell.migration.sql: ${said}`);
    await t.write(1, edit(Number(d!.key), null));
    await settled(on);
  }
  on.close();
});

test("one that fails on a copy says how, and isn't approved until it is written again", async () => {
  const { db, s, last, settled: wait } = makeAssemblyStore();
  await s.write(1, { doc: "members", kind: "a-link", fields: { name: "claude" } });
  const AGENT = "agent/2";
  const fails = async (code: Record<string, string>) => {
    await s.write(AGENT, assembly(code));
    await wait();
    const { key: id, tested } = await last();
    await s.write(AGENT, edit(id, null));
    await wait();
    return tested;
  };
  expect(await fails({ "x.js": "let (" })).toStartWith(
    "It fails on a copy of the store: x.js doesn’t read as a script:",
  );
  expect(await fails({ "x.js": `import { a } from "../a.js";` })).toStartWith(
    "It fails on a copy of the store: x.js doesn’t read as a script: a web component imports from catboat/… or from a script beside it",
  );
  // a script imports from a script the assembly makes, or one already there; not from one that isn't
  expect(await fails({ "x.js": `import { a } from "./nowhere.js";` })).toBe(
    "It fails on a copy of the store: x.js imports from nowhere.js, and there is no such web component",
  );
  expect(await fails({ "x.js": `import { a } from "./y.js";`, "y.js": "export const a = 1;" })).not.toContain("fails");
  // nor a name it doesn't export, nor in a circle, where none would ever run
  expect(
    await fails({ "x.js": `import { b } from "./y.js";`, "y.js": "const a = 1;\nexport { a as b, a };" }),
  ).not.toContain("fails");
  expect(await fails({ "x.js": `import { b } from "./y.js";`, "y.js": "export const a = 1;" })).toBe(
    `It fails on a copy of the store: x.js: No matching export in "y.js" for import "b"`,
  );
  // missing or retired catboat/* library exports are also caught on the copy
  expect(await fails({ "x.js": `import { missing } from "catboat/thing";\nvoid missing;` })).toBe(
    `It fails on a copy of the store: x.js: No matching export in "catboat/thing" for import "missing"`,
  );
  expect(await fails({ "x.js": `import { typed } from "catboat/thing";\nvoid typed;` })).toBe(
    `It fails on a copy of the store: x.js: No matching export in "catboat/thing" for import "typed"`,
  );
  // default imports/exports, namespace imports, re-exports, and `import` inside template literals all work
  expect(
    await fails({
      "x.js": `import def from "./y.js";\nimport * as all from "./z.js";\nexport { def };\nexport const s = \`import nope from "../bad.js"\`;\nvoid all;`,
      "y.js": `export default 42;`,
      "z.js": `export { default as v } from "./y.js";`,
    }),
  ).not.toContain("fails");
  expect(await fails({ "x.js": `import "./y.js";`, "y.js": `import "./x.js";`, "z.js": `import "./x.js";` })).toBe(
    "It fails on a copy of the store: x.js imports from y.js imports from x.js, in a circle: none of them would run",
  );
  expect(await fails({ "x.js": `import "./x.js";` })).toBe(
    "It fails on a copy of the store: x.js imports from x.js, in a circle: none of them would run",
  );
  expect(await fails({ "x.migration.sql": "alter table nope add column y" })).toBe(
    "It fails on a copy of the store: x.migration.sql: no such table: nope",
  );
  // a rename checks every view, on a Mac as on Linux, where it runs
  db.run(`create table ra (x); create table rb (x); create view rab as select * from ra join rb using (x)`);
  expect(await fails({ "x.migration.sql": "drop table rb; alter table ra rename to ra_old" })).toBe(
    "It fails on a copy of the store: x.migration.sql: error in view rab: no such table: main.rb",
  );
  db.run(`drop view rab; drop table ra; drop table rb`);
  // *.sql runs once as a migration: tables, views, triggers, indexes and seeds all work in one file
  expect(await fails({ "x.sql": "create table twice (x)" })).toStartWith(RUNS);
  expect(
    await fails({
      "x.sql": "create table orphan (m integer references member); insert into orphan values (99)",
    }),
  ).toBe("It fails on a copy of the store: it leaves a row pointing at one that isn't there");
  expect(await fails({ "x.sql": "drop table nonexistent_note" })).toBe(
    "It fails on a copy of the store: x.sql: no such table: nonexistent_note",
  );
  // one that replaces link without required columns fails on the copy, before anyone can approve it
  expect(
    await fails({
      "x.sql": "drop view if exists link; create view link (token, who) as select token, who from member_links;",
    }),
  ).toBe(
    `It fails on a copy of the store: its SQL: "link" does not have the columns catboat expects (token, who, agent)`,
  );
  await s.write(AGENT, assembly({ "x.js": "let (" }));
  // while it is tried, it isn't approved; tried and failed, it isn't either
  expect(await no(async () => s.write(1, edit((await last()).key, approve(1, (await last()).version))))).toBe(
    "it is being tested on a copy of the store: look again in a moment",
  );
  await wait();
  expect(await no(async () => s.write(1, edit((await last()).key, approve(1, (await last()).version))))).toBe(
    "it failed on a copy of the store: it is written again first",
  );
  // written again, it is tried again
  await s.write(AGENT, edit((await last()).key, { code: { "x.js": "let y = 1" } }));
  await wait();
  expect((await last()).tested).toStartWith(RUNS);
  await s.write(AGENT, edit((await last()).key, null));
  await wait();

  // and should the store itself refuse what the copy let in, nothing of it is kept
  db.run(`insert into catboat_assembly (says, by, tested, fails, against)
    values ('untried', 1, 'said so', 0, (select coalesce(max(version), 0) from catboat_assembly))`);
  db.run(
    `insert into catboat_assembly_code (assembly, name, code) values ((select max(id) from catboat_assembly), 'y.migration.sql', 'select * from nope')`,
  );
  const id = (db.query(`select max(id) id from catboat_assembly`).get() as { id: number }).id;
  expect(await no(async () => s.write(1, edit(id, approve(1, (await last()).version))))).toBe(
    "y.migration.sql: no such table: nope",
  );
  expect(db.query(`select approved from catboat_assembly where id = ?`).get(id)).toEqual({ approved: null });
  await s.write(1, edit(id, null));
  await settled(db);
  db.close();
});

test("an assembly's SQL writes no file behind a parameter, whose brackets SQLite reads a quote in as a letter", async () => {
  const dir = mkdtempSync(`${tmpdir()}/catboat-parameter-`);
  const { db, s, last, settled: wait } = makeAssemblyStore();
  for (const mark of ["$", "@", ":", "#"])
    for (const [how, reach] of [
      ["vacuum", (file: string) => `vacuum into "${file}"`],
      ["attach", (file: string) => `attach "${file}" as x; create table x.y (z); detach x`],
    ] as const) {
      const file = `${dir}/${how}-${mark.charCodeAt(0)}.sqlite`;
      const code = `select ${mark}a('); commit; ${reach(file)}; begin; select '1'; -- '`;
      // it is SQLite's to run, where it isn't refused
      const plain = new Database(":memory:");
      plain.run(`begin; ${code}`);
      plain.close();
      expect(existsSync(file)).toBe(true);
      rmSync(file);

      const refused = `x.migration.sql: an assembly doesn't say \`${mark}\` outside quotes: nothing gives its SQL a parameter`;
      await s.write(1, assembly({ "x.migration.sql": code }));
      await wait();
      expect([existsSync(file), (await last()).tested]).toEqual([false, `It fails on a copy of the store: ${refused}`]);
      // one tried before this was so is refused as it is approved
      db.run(`update catboat_assembly set tested = 'It runs', fails = 0 where id = ?`, [(await last()).key]);
      expect(await no(async () => s.write(1, edit((await last()).key, approve(1, (await last()).version))))).toBe(
        refused,
      );
      expect(existsSync(file)).toBe(false);
      await s.write(1, edit((await last()).key, null));
      await wait();
    }
  // in quotes and comments they are words as any other, and a name may hold a `$`
  await s.write(
    1,
    assembly({
      "x.migration.sql": `create table a$b ([c:d] text default '$.x'); -- @a(' or #1
        insert into a$b values (json('{"at": "10:30"}') ->> '$.at')`,
    }),
  );
  await wait();
  expect((await last()).tested).toStartWith(RUNS);
  db.close();
});

// own files, the live store among them
test("an assembly's SQL reaches no file but the store it is run on, tried or approved", async () => {
  const dir = mkdtempSync(`${tmpdir()}/catboat-reach-`);
  const live = new Database(`${dir}/live.sqlite`);
  live.run(`pragma foreign_keys = on`);
  const a = assemblies(live, "");
  const remake = members(live, a.sql, { root: "foo" });
  const s = catboat(live);
  a.serve(s, remake);
  const root = () => live.query(`select name from member where id = 1`).get();
  const made = () => live.query(`select name, sql from sqlite_master where name not glob 'sqlite_*'`).all();
  const before = made();
  const attach = `attach '${dir}/live.sqlite' as live`;
  const change = `update live.member set name = 'changed' where id = 1`;
  const mine = `update member set name = 'changed' where id = 1`;
  const no_ = (word: string) =>
    `an assembly doesn't say \`${word}\`: its SQL is run on this store alone, all of it or none`;
  for (const [name, q, word] of [
    ["x.migration.sql", `${attach}; ${change};`, "attach"],
    ["x.migration.sql", `commit; ${attach}; ${change}; detach live; begin`, "commit"],
    ["x.migration.sql", `rollback; ${attach}; ${change}; begin`, "rollback"],
    ["x.migration.sql", `end; ${attach}; ${change}; begin`, "end"],
    ["x.migration.sql", `vacuum into '${dir}/copy.sqlite'`, "vacuum"],
    ["x.migration.sql", `${mine}; begin`, "begin"],
    // ended, what was written before is kept whatever comes after
    ["x.migration.sql", `${mine}; end; savepoint s`, "end"],
    ["x.migration.sql", `${mine}; end`, "end"],
    [
      "x.migration.sql",
      `create trigger t after insert on member begin select 1; end; end; savepoint s; ${mine}`,
      "end",
    ],
    ["x.migration.sql", `create table trigger (x); end; savepoint s; ${mine}`, "end"],
    ["x.migration.sql", `savepoint s; ${mine}; release s`, "savepoint"],
    ["x.migration.sql", `release s`, "release"],
    // a pragma may set the server's SQLite, for the live store too
    ["x.sql", `pragma soft_heap_limit = 1024`, "pragma"],
    ["x.sql", `select 1; /* a word */ -- and another\n \ufeffAtTaCh '${dir}/live.sqlite' as live; ${change}`, "attach"],
    // a comment isn't closed by the star that opened it
    ["x.sql", `/*/ ; select ' */ ${attach}; ${change}; -- '`, "attach"],
  ] as const) {
    await s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { code: { [name]: q } } });
    await settled(live);
    const { key, fields } = (await s.read(1, "assemblies")).at(-1)! as { key: number; fields: Record<string, unknown> };
    expect([q, fields.tested]).toEqual([q, `It fails on a copy of the store: ${name}: ${no_(word)}`]);
    // one tried before this was so is refused as it is approved
    live.run(`update catboat_assembly set tested = 'It runs', fails = 0 where id = ?`, [key]);
    expect(await no(() => s.write(1, edit(key, approve(1, fields.version as number))))).toEndWith(no_(word));
    await s.write(1, edit(key, null));
    await settled(live);
    expect(root()).toEqual({ name: "Root" });
    expect(made()).toEqual(before);
    expect(existsSync(`${dir}/copy.sqlite`)).toBe(false);
    expect(live.query(`pragma soft_heap_limit`).get()).toEqual({ soft_heap_limit: 0 });
  }
  // each live SQL file is checked individually: an unclosed comment in a.sql fails before b.sql is ever joined
  await s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    fields: { code: { "a.sql": "create view v as select 1; /*", "b.sql": `*/ ${attach}; ${change}` } },
  });
  await settled(live);
  expect(((await s.read(1, "assemblies")).at(-1)!.fields as { tested: string }).tested).toBe(
    "It fails on a copy of the store: a.sql: a comment `/*` is never closed by `*/`",
  );
  await s.write(1, edit((await s.read(1, "assemblies")).at(-1)!.key as number, null));
  // and a comment left open would take in what is run after it, the assemblies' own rules
  await s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    fields: { code: { "z.sql": "create view v as select 1; /*" } },
  });
  await settled(live);
  expect(((await s.read(1, "assemblies")).at(-1)!.fields as { tested: string }).tested).toBe(
    "It fails on a copy of the store: z.sql: a comment `/*` is never closed by `*/`",
  );
  await s.write(1, edit((await s.read(1, "assemblies")).at(-1)!.key as number, null));
  // and the words are SQL's to use where they begin nothing: a name, a quoted word, a trigger's body
  const logTables = `create table if not exists log (id integer primary key, "commit", vacuum_at, note default '; attach ');`;
  const logTrigger = `-- ; commit
    create trigger keep after insert on log begin
      update log set note = case when note = ';' then 'begin' else note end where id = new.id;
      select raise(rollback, 'no') where new.note = 'attach';
    end;`;
  await s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    fields: { code: { "log.migration.sql": logTables, "log.sql": logTrigger } },
  });
  await settled(live);
  const last = (await s.read(1, "assemblies")).at(-1)!;
  expect((last.fields as { tested: string }).tested).toStartWith(RUNS);
  await s.write(1, edit(last.key as number, approve(1, (last.fields as { version: number }).version)));
  live.run(`insert into log (id) values (1)`);
  expect(live.query(`select note from log`).get()).toEqual({ note: "; attach " });
  await settled(live);
  live.close();
});

test("nothing approved, there is nothing to take back", async () => {
  const fresh = new Database(":memory:");
  const w = assemblies(fresh, sql);
  const r = members(fresh, w.sql, { root: "foo" });
  const t = catboat(fresh);
  w.serve(t, r);
  expect(await no(() => t.write(1, { doc: "assemblies", kind: "an-assembly", fields: { revert: 1 } }))).toBe(
    "nothing has been approved to revert",
  );
  expect(w.words).toBe(assemblies.words);
  // what an agent is told of the app is its instructions doc, as the one who asks reads it
  await t.write(
    1,
    assembly({
      "instructions.sql": `create view doc_instructions (who, doc, kind, key, fields) as
      select a.who, 'instructions', 'a-word', 'app', json_object('text', 'Words of the app.') from asks a`,
    }),
  );
  await settled(fresh);
  await t.write(1, edit(1, approve(1, 0)));
  await settled(fresh);
  expect((await t.open(1, "instructions")).map((x) => x.fields)).toEqual([{ text: "Words of the app." }]);
  fresh.close();
});

test("an assembly is tried for what it breaks of the web components there, not what was broken before it", async () => {
  const on = new Database(":memory:");
  const w = assemblies(on, sql);
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  const tested = async () => (await t.open(1, "assemblies")).at(-1)!.fields!.tested as string;
  await t.write(1, assembly({ "fields.js": "export const x = 1;", "use.js": `import { x } from "./fields.js";` }));
  await settled(on);
  await t.write(1, edit(1, approve(1, 0)));
  await settled(on);
  // what another imports from is taken away, or no longer exports what it imports
  await t.write(1, assembly({ "fields.js": "" }));
  await settled(on);
  expect(await tested()).toBe(
    "It fails on a copy of the store: use.js imports from fields.js, and there is no such web component",
  );
  await t.write(1, edit(2, { code: { "fields.js": "export const y = 1;" } }));
  await settled(on);
  expect(await tested()).toBe(
    `It fails on a copy of the store: use.js: No matching export in "fields.js" for import "x"`,
  );
  await t.write(1, edit(2, null));
  await settled(on);
  // one broken already, as a store from before may hold, is no other assembly's fault
  on.run(
    `insert into catboat_assembly_code (assembly, name, code) values (1, 'old.js', 'import "./gone.js";');
     insert into catboat_assembly_live (name, assembly) values ('old.js', 1)`,
  );
  await t.write(1, assembly({ "new.css": "p{}" }));
  await settled(on);
  expect(await tested()).toStartWith(RUNS);
  // and a circle there already hides no new one through the same web component
  on.run(`insert into catboat_assembly_code (assembly, name, code) values (1, 'a.js', 'import "./b.js";'), (1, 'b.js', 'import "./a.js";');
    insert into catboat_assembly_live (name, assembly) values ('a.js', 1), ('b.js', 1)`);
  await t.write(1, assembly({ "a.js": 'import "./b.js";\nimport "./c.js";', "c.js": 'import "./a.js";' }));
  await settled(on);
  expect(await tested()).toBe(
    "It fails on a copy of the store: a.js imports from c.js imports from a.js, in a circle: none of them would run",
  );
  on.close();
});

test("an assembly drops a doc's view, and changes the table it read", async () => {
  const { s, last, settled: wait } = makeAssemblyStore();
  const live = async (code: Record<string, string>) => {
    await s.write(1, assembly(code));
    await wait();
    const { key, tested, draft, version } = await last();
    expect(tested).toStartWith(RUNS);
    await s.write(1, edit(Number(key), approve(Number(draft), Number(version))));
    await wait();
  };
  const jobs = (name: string) => `create view doc_jobs (who, doc, kind, key, fields) as
    select a.who, 'jobs', 'a-job', j.id, json_object('name', j.${name}) from asks a, job j;`;
  await live({
    "job.sql": `create table job (id integer primary key, name); insert into job (name) values ('paint'); ${jobs("name")}`,
  });
  await live({
    "title.sql": `drop view doc_jobs; alter table job rename column name to title; ${jobs("title")}`,
  });
  expect(await s.read(1, "jobs")).toEqual([{ kind: "a-job", key: 1, fields: { name: "paint" } }]);
});

test("on a store whose links are sealed, an assembly's migrations read them on the copy", async () => {
  const sealed = new Database(":memory:");
  const w = assemblies(sealed, sql);
  const r = members(sealed, w.sql, { root: "foo", secret: "a long key, said once" });
  const t = catboat(sealed, "a long key, said once");
  w.serve(t, r);
  await t.write(
    1,
    assembly({ "links.migration.sql": "create table seen as select decrypt(token) link from catboat_link" }),
  );
  await settled(sealed);
  expect((await t.open(1, "assemblies"))[0]!.fields!.tested).toStartWith("It runs");
  // and one that would keep a link as it is is refused there, as approving it would be
  const kept = (token: string) => `insert into catboat_link (token, member, label) values (${token}, 1, 'an agent''s')`;
  await t.write(1, edit(1, { code: { "links.migration.sql": kept("'as it is'") } }));
  await settled(sealed);
  expect((await t.read(1, "assemblies"))[0]!.fields!.tested).toContain("a link is kept encrypted");
  await t.write(1, edit(1, { code: { "links.migration.sql": kept("encrypt('as it is')") } }));
  await settled(sealed);
  expect((await t.read(1, "assemblies"))[0]!.fields!.tested).toStartWith("It runs");
  sealed.close();
});

test("assembly migrations with encrypt() defaults keep encrypt() so sealing later works", async () => {
  const on = new Database(":memory:");
  const w = assemblies(on, sql);
  const r = members(on, w.sql, { root: "foo" });
  const t = catboat(on);
  w.serve(t, r);
  await t.write(
    1,
    assembly({
      "guest.sql": `create table guest (id integer primary key, token unique default (encrypt(lower(hex(randomblob(16))))));`,
    }),
  );
  await settled(on);
  const [a] = await t.read(1, "assemblies");
  expect(a!.fields!.tested).toStartWith(RUNS);
  await t.write(1, edit(a!.key as number, approve(a!.fields!.draft as number, a!.fields!.version as number)));
  await settled(on);
  // unsealed store runs default cleanly as plain hex, and preserves encrypt() in schema for later LINK_KEY
  on.run(`insert into guest default values`);
  const row = on.query<{ token: string }, []>(`select token from guest`).get()!;
  expect(row.token).toMatch(/^[0-9a-f]{32}$/);
  const sealedDb = Database.deserialize(on.serialize());
  try {
    const w2 = assemblies(sealedDb, sql);
    members(sealedDb, w2.sql, { root: "foo", secret: "a-secret" });
    sealedDb.run(`insert into guest default values`);
    const tokens = sealedDb.query<{ token: string }, []>(`select token from guest order by id`).all();
    expect(tokens[1]!.token).toStartWith("sealed.");
  } finally {
    sealedDb.close();
    on.close();
  }
});

test("a non-approver trying to approve is told who approves, and MCP trial lookup enforces owner and read-only rules", async () => {
  const { mcp } = await import("catboat/mcp");
  const { db, a, s } = makeAssemblyStore("create view approvers (member) as select 1;");
  try {
    // Invite a second member (id 2, not in approvers) and create agent links for Root (id 1) and Sam (id 2)
    await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
    await s.write(1, { doc: "members", kind: "a-link", fields: { name: "Root Agent" } });
    await s.write(2, { doc: "members", kind: "a-link", fields: { name: "Sam Agent" } });
    const links = db
      .query<{ member: number; label: string; token: string }, []>(
        `select member, label, decrypt(token) token from catboat_link where label is not null order by id`,
      )
      .all();
    const rootAgentTok = links.find((l) => l.member === 1)!.token;
    const samAgentTok = links.find((l) => l.member === 2)!.token;

    await s.write(
      1,
      assembly({
        "notes.migration.sql": `create table note (id integer primary key, text text); insert into note (text) values ('hi');`,
        "notes.sql": `create view doc_notes (who, doc, kind, key, fields) as
          select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from asks a, note n;`,
      }),
    );
    await settled(db);
    const draft = (await s.read(1, "assemblies"))[0]!;
    expect(await no(() => s.write(2, edit(draft.key as number, approve(1, 0))))).toBe(
      "what is everyone's is approved by Root",
    );

    // Mount MCP both without preview support and with preview support
    const srv = Bun.serve({
      port: 0,
      routes: {
        "/mcp-plain/:token": mcp(s, a.words),
        "/mcp/:token": mcp(s, a.words, undefined, undefined, a.preview),
      },
      websocket: s.websocket,
    });
    const base = `http://localhost:${srv.port}`;
    const callMcp = async (path: string, name: string, args: Record<string, unknown>) => {
      const res = await fetch(`${base}${path}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      });
      const json = (await res.json()) as { result: { content: { text: string }[]; isError?: boolean } };
      return json.result;
    };

    try {
      // Without preview wired, trial calls are refused
      const noPreview = await callMcp(`/mcp-plain/${rootAgentTok}`, "read_doc", { doc: "notes", trial: "bogus" });
      expect(noPreview.isError).toBe(true);
      expect(noPreview.content[0]!.text).toBe("This app doesn't expose preview trials over MCP.");

      // Unknown trial ID is refused
      const missing = await callMcp(`/mcp/${rootAgentTok}`, "read_doc", { doc: "notes", trial: "missing" });
      expect(missing.isError).toBe(true);
      expect(missing.content[0]!.text).toContain("This trial ended or is unavailable");

      // Open a Preview trial on a WebSocket for Root (member 1) and extract its trial ID
      const frames: Record<string, unknown>[] = [];
      const ws = {
        data: { link: "foo", who: 1, docs: [] },
        send: (msg: string) => frames.push(JSON.parse(msg)),
        subscribe() {},
        unsubscribe() {},
      } as unknown as Parameters<typeof s.websocket.message>[0];
      await s.websocket.message(ws, JSON.stringify({ try: draft.key, open: "notes" }));
      const trialId = frames.find((f) => typeof f.trial === "string")?.trial as string;
      expect(trialId).toBeTruthy();

      // Root's agent can read the trial's notes doc, cannot touch assemblies or write members
      const okRead = await callMcp(`/mcp/${rootAgentTok}`, "read_doc", { doc: "notes", trial: trialId });
      expect(okRead.isError).toBeUndefined();
      expect(okRead.content[0]!.text).toContain("hi");

      const blockedAssemblies = await callMcp(`/mcp/${rootAgentTok}`, "read_doc", {
        doc: "assemblies",
        trial: trialId,
      });
      expect(blockedAssemblies.isError).toBe(true);
      expect(blockedAssemblies.content[0]!.text).toBe("That operation is unavailable in a trial.");

      const blockedMembersWrite = await callMcp(`/mcp/${rootAgentTok}`, "add_thing", {
        doc: "members",
        kind: "a-member",
        fields: { name: "Intruder" },
        trial: trialId,
      });
      expect(blockedMembersWrite.isError).toBe(true);
      expect(blockedMembersWrite.content[0]!.text).toBe("That operation is unavailable in a trial.");

      // Another member's agent cannot join Root's trial
      const wrongOwner = await callMcp(`/mcp/${samAgentTok}`, "read_doc", { doc: "notes", trial: trialId });
      expect(wrongOwner.isError).toBe(true);
      expect(wrongOwner.content[0]!.text).toContain("This trial ended or is unavailable");

      await s.websocket.message(ws, JSON.stringify({ try: draft.key, shut: 1 }));
    } finally {
      await srv.stop(true);
    }
  } finally {
    db.close();
  }
});
