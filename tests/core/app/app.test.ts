// `catboat/app`'s store, which one server at a time has: started twice on one store, the second is refused in words, and
// has it once the first has ended.
import { Database } from "bun:sqlite";
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";

import { app, database } from "catboat/app";
import { folder } from "catboat/files";

import page from "../../../examples/lists/index.html";

const dir = mkdtempSync(`${tmpdir()}/catboat-app-`);
afterAll(() => rmSync(dir, { recursive: true, force: true }));

test("a store copied as the guide says while its server holds it has its last write, which a plain copy may not", () => {
  const file = `${dir}/backed.sqlite`;
  const db = database(file);
  db.run(`create table t (x)`);
  db.run(`pragma wal_checkpoint(truncate)`);
  db.run(`insert into t values (1)`);
  writeFileSync(`${dir}/plain.sqlite`, readFileSync(file));
  // as `docs/guide.md` says it: a connection of its own, `vacuum into` a new file
  Bun.spawnSync([
    "bun",
    "-e",
    'new (require("bun:sqlite").Database)(process.argv[1]).run("vacuum into ?", [process.argv[2]])',
    file,
    `${dir}/copy.sqlite`,
  ]);
  const rows = (at: string) => new Database(at).query(`select count(*) n from t`).get();
  expect(rows(`${dir}/plain.sqlite`)).toEqual({ n: 0 });
  expect(rows(`${dir}/copy.sqlite`)).toEqual({ n: 1 });
  db.close();
});

test("blank started twice on one store: the second is refused, until the first ends, however it does", async () => {
  const file = `${dir}/blank.sqlite`;
  const start = () =>
    Bun.spawn(["bun", "examples/blank/main.ts"], {
      env: { ...process.env, BLANK: file, PORT: "0" },
      stdout: "pipe",
      stderr: "pipe",
    });
  for (const signal of ["SIGTERM", "SIGINT", "SIGKILL"] as const) {
    const first = start();
    try {
      // it is up once it says where it is
      await first.stdout.getReader().read();
      const second = start();
      expect(await second.exited).toBe(1);
      const no = `${file} is open in another server already: stop that one first`;
      expect(await new Response(second.stderr).text()).toContain(no);
      expect(() => database(file)).toThrow(no);
    } finally {
      first.kill(signal);
      await first.exited;
    }
    expect([first.exitCode, first.signalCode]).toEqual([null, signal]);
  }
});

/** What a process of its own prints, given `database` and a store. */
const prints = (file: string, run: string) =>
  new Response(
    Bun.spawn([
      "bun",
      "-e",
      `const { database } = await import("catboat/app"); const file = ${JSON.stringify(file)}; ${run}`,
    ]).stdout,
  ).text();

test("of three servers started at once on a new store, one has it", async () => {
  const at = Date.now() + 500;
  const run = `while (Date.now() < ${at}); try { database(file); console.log("has it"); await Bun.sleep(500); }
    catch (e) { console.log(e.message.replace(file, "it")); }`;
  const said = await Promise.all([1, 2, 3].map(() => prints(`${dir}/at-once.sqlite`, run)));
  const no = "it is open in another server already: stop that one first\n";
  expect(said.sort()).toEqual(["has it\n", no, no]);
});

test("a server opens its own store again, as `bun --hot` has it do; in memory, nothing is locked", async () => {
  // read again, as a hot reload reads it
  const again = `const now = await import(${JSON.stringify(new URL("../../../src/app/database.ts?again", import.meta.url).href)});
    database(file); now.database(file); console.log(String(now.database === database));`;
  expect(await prints(`${dir}/hot.sqlite`, again)).toBe("false\n");
  // and in a store a rename checks every view, on a Mac as on Linux, where it runs
  const db = database(":memory:");
  expect(db.query(`pragma legacy_alter_table`).get()).toEqual({ legacy_alter_table: 0 });
  db.close();
  expect(existsSync(":memory:.lock")).toBe(false);
});

test("an app's SQL may read the files' tables, where it keeps files", async () => {
  const db = database(":memory:");
  const kept = `create table picture (id integer primary key, file references catboat_file (name));
    create view doc_pictures (who, doc, kind, key, fields) as
      select a.who, 'pictures', 'a-picture', p.id, json_object('file', f.name)
      from asks a, picture p left join catboat_file f on f.name = p.file;
    insert into picture values (1, null);`;
  const { s } = app(db, { pictures: kept }, { root: "first", files: folder(`${dir}/pictures`) });
  expect(await s.read(1, "pictures")).toEqual([{ kind: "a-picture", key: 1, fields: { file: null } }]);
  db.close();
});

test("an app's own links are encrypted whatever their table is called", async () => {
  const db = database(":memory:");
  db.run(
    `create table "the ""guests""" (id integer primary key, token); insert into "the ""guests""" values (1, 'sam')`,
  );
  const { s } = app(
    db,
    `create view link (token, who, agent) as select token, who, agent from member_links
       union all select token, 'guest/' || id, 0 from "the ""guests""";`,
    { root: "first", secret: "a key" },
  );
  expect(db.query(`select token like 'sealed.%' sealed from "the ""guests"""`).get()).toEqual({ sealed: 1 });
  expect(await s.whoHas("sam")).toBe("guest/1");
  db.close();
});

test("unified app() wires owner, trail, files (inheriting guest from s.page), and mcp", async () => {
  const db = database(":memory:");
  db.run(`create table note (id integer primary key, text, file, token)`);
  const sql = `
    create view doc_note (who, doc, kind, key, fields) as
    select a.who, 'note/' || n.id, 'a-note', n.id, json_object('text', n.text, 'file', n.file)
    from asks a, note n where a.who = 1
    union all
    select 'guest/' || n.id, 'note/' || n.id, 'a-note', n.id, json_object('text', n.text, 'file', n.file)
    from note n;
    create trigger add_note instead of insert on doc_note when new.kind = 'a-note' begin
      insert into note (text, file, token) values (new.fields ->> 'text', new.fields ->> 'file', encrypt('guest-tok'));
    end;
    create view link (token, who, agent) as
      select token, who, agent from member_links
      union all
      select token, 'guest/' || id, 0 from note where token is not null;
  `;
  const filesDir = `${dir}/unified-files`;
  const { s } = app(db, sql, {
    root: "root-tok",
    owner: { role: "admin" },
    trail: true,
    files: { store: folder(filesDir) },
    mcp: "Notes app instructions.",
  });
  // owner sets the first member's initial `said` JSON
  expect(db.query<{ said: string }, []>(`select said from member where id = 1`).get()).toEqual({
    said: '{"role":"admin"}',
  });
  // s.page(..., { guest: true }) automatically enables guest file reads without passing guest: true to files()
  const guestRoute = s.page("/guest", page, { guest: true });
  const server = Bun.serve({ port: 0, routes: { ...guestRoute, ...s.routes }, websocket: s.websocket });
  const at = `http://localhost:${server.port}`;
  try {
    // trail records two writes automatically with no extra serve() call
    const uploaded = await fetch(`${at}/file/pic.png`, {
      method: "PUT",
      headers: { cookie: "link=root-tok" },
      body: new Uint8Array([137, 80, 78, 71]),
    });
    expect(uploaded.status).toBe(201);
    const file = await uploaded.text();
    await s.write(1, { doc: "note/1", kind: "a-note", fields: { text: "first", file } });
    await s.write(1, { doc: "members", kind: "a-link", fields: { name: "bot" } });
    expect(db.query<{ n: number }, []>(`select count(*) n from catboat_trail`).get()).toEqual({ n: 2 });

    // guest reads the file using ?link=guest-tok because s.page(..., { guest: true }) marked the store
    expect((await fetch(`${at}/file/${file}?doc=note%2F1&link=guest-tok`)).status).toBe(200);
    // mcp endpoint opens at /mcp/:token with a valid agent token and lists file_path tool
    const agentPath = (await s.read(1, "members")).find((t) => t.kind === "a-link")!.fields!.path as string;
    const res = await fetch(`${at}${agentPath}`, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    });
    expect(res.status).toBe(200);
    const tools = ((await res.json()) as { result: { tools: { name: string }[] } }).result.tools.map((t) => t.name);
    expect(tools).toContain("file_path");
  } finally {
    await server.stop(true);
    db.close();
  }
});
