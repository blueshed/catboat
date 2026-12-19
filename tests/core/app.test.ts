// `catboat/app`'s store, held by one server at a time: started twice on one store, the second is refused in
// words; one left by a process that has gone, or by another machine, is taken over.
import { Database } from "bun:sqlite";
import { afterAll, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";

import { app, database } from "catboat/app";
import { folder } from "catboat/files";

import page from "../../examples/lists/index.html";

const dir = mkdtempSync(`${tmpdir()}/catboat-app-`);
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const said = (file: string) => readFileSync(`${file}.pid`, "utf8");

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

test("blank started twice on one store: the second is refused, and says by which process", async () => {
  const file = `${dir}/blank.sqlite`;
  const start = () =>
    Bun.spawn(["bun", "examples/blank/main.ts"], {
      env: { ...process.env, BLANK: file, PORT: "0" },
      stdout: "pipe",
      stderr: "pipe",
    });
  const first = start();
  try {
    // it is up once it says where it is
    await first.stdout.getReader().read();
    expect(said(file)).toBe(`${first.pid} ${hostname()}\n`);
    const second = start();
    expect(await second.exited).toBe(1);
    expect(await new Response(second.stderr).text()).toContain(
      `${file} is open in another server already (process ${first.pid}): stop it, or take away ${file}.pid`,
    );
  } finally {
    first.kill();
    await first.exited;
  }
});

test("a store's process gone, or another machine's, or said in no words, is taken over; in memory, none is", async () => {
  const file = `${dir}/store.sqlite`;
  const held = (words: string) => {
    writeFileSync(`${file}.pid`, words);
    database(file).close();
    return said(file);
  };
  const mine = `${process.pid} ${hostname()}\n`;
  // a process that has gone
  const gone = Bun.spawn(["true"]);
  await gone.exited;
  expect(held(`${gone.pid} ${hostname()}`)).toBe(mine);
  // one living on another machine (a container before this one) isn't this one's to ask
  const living = Bun.spawn(["sleep", "30"]);
  try {
    expect(held(`${living.pid} elsewhere`)).toBe(mine);
    // living here, it has the store
    expect(() => held(`${living.pid} ${hostname()}`)).toThrow(`${file} is open in another server already`);
  } finally {
    living.kill();
  }
  // one not ours to signal lives too: the first process
  expect(() => held(`1 ${hostname()}`)).toThrow("is open in another server already");
  // nothing that says a process, and its own, are taken over
  expect([held("not a process"), held(mine)]).toEqual([mine, mine]);
  database(":memory:").close();
  expect(existsSync(":memory:.pid")).toBe(false);
});

test("a store's process that ends takes its own away, and leaves one another has (review 024)", async () => {
  const end = async (file: string, then = "") => {
    const run = `const { database } = await import("catboat/app"); database(${JSON.stringify(file)}); ${then}`;
    expect(await Bun.spawn(["bun", "-e", run]).exited).toBe(0);
    return existsSync(`${file}.pid`);
  };
  expect(await end(`${dir}/ends.sqlite`)).toBe(false);
  const taken = `${dir}/taken.sqlite`;
  expect(await end(taken, `require("node:fs").writeFileSync("${taken}.pid", "another")`)).toBe(true);
  expect(said(taken)).toBe("another");
  // and in a store a rename checks every view, on a Mac as on Linux, where it runs
  const db = database(":memory:");
  expect(db.query(`pragma legacy_alter_table`).get()).toEqual({ legacy_alter_table: 0 });
  db.close();
});

/** A process of its own holding two stores, one of whose `.pid` another has written over, and the app's own
 * `listen`ing to SIGTERM, if it says so: told `signal`, how it ended, what the app did, and the `.pid` each left. */
async function told(signal: "SIGTERM" | "SIGINT", listen = "") {
  const [mine, theirs, did] = ["mine.sqlite", "theirs.sqlite", "did"].map((name) => `${dir}/${signal}-${name}`) as [
    string,
    string,
    string,
  ];
  const run = `const { database } = await import("catboat/app");
    const { writeFileSync } = require("node:fs");
    database(${JSON.stringify(mine)});
    database(${JSON.stringify(theirs)});
    writeFileSync(${JSON.stringify(theirs)} + ".pid", "another");
    ${listen && `process.on("SIGTERM", () => setTimeout(() => (writeFileSync(${JSON.stringify(did)}, "done"), ${listen})));`}
    console.log("ready");
    setInterval(() => {}, 1000);`;
  const child = Bun.spawn(["bun", "-e", run], { stdout: "pipe" });
  await child.stdout.getReader().read();
  child.kill(signal);
  await child.exited;
  return {
    ended: [child.exitCode, child.signalCode],
    did: existsSync(did) ? readFileSync(did, "utf8") : null,
    left: [existsSync(`${mine}.pid`), said(theirs)],
  };
}

test("a server told to stop by a signal takes its own away, and ends as the signal ends it; started again, it has the store (todo 246)", async () => {
  const file = `${dir}/signalled.sqlite`;
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    const server = Bun.spawn(["bun", "examples/blank/main.ts"], {
      env: { ...process.env, BLANK: file, PORT: "0" },
      stdout: "pipe",
      stderr: "pipe",
    });
    await server.stdout.getReader().read();
    expect(said(file)).toBe(`${server.pid} ${hostname()}\n`);
    server.kill(signal);
    await server.exited;
    expect([server.exitCode, server.signalCode]).toEqual([null, signal]);
    expect(existsSync(`${file}.pid`)).toBe(false);
  }
  // holding two stores, it takes away its own, and leaves the one another wrote over
  for (const signal of ["SIGTERM", "SIGINT"] as const)
    expect(await told(signal)).toEqual({ ended: [null, signal], did: null, left: [false, "another"] });
});

test("an app listening for the signal itself says when it ends, and how: its stores are let go first (review 050)", async () => {
  expect(await told("SIGTERM", "process.exit(3)")).toEqual({ ended: [3, null], did: "done", left: [false, "another"] });
  // here, as the process is told: with the app listening, its own goes, and nothing more is done
  const [mine, theirs] = [`${dir}/here-mine.sqlite`, `${dir}/here-theirs.sqlite`];
  database(mine).close();
  database(theirs).close();
  writeFileSync(`${theirs}.pid`, "another");
  // each signal listened for once, however many stores are held
  const listening = () => [process.listenerCount("SIGTERM"), process.listenerCount("SIGINT")];
  expect(listening()).toEqual([1, 1]);
  const kill = spyOn(process, "kill").mockImplementation(() => true);
  let heard = 0;
  const app = () => void heard++;
  process.on("SIGINT", app);
  try {
    process.emit("SIGINT", "SIGINT");
    expect([heard, existsSync(`${mine}.pid`), said(theirs), kill.mock.calls]).toEqual([1, false, "another", []]);
    // with nobody else listening, it stops listening, and is told again: as if it never had
    process.off("SIGINT", app);
    database(mine).close();
    process.emit("SIGINT", "SIGINT");
    expect([existsSync(`${mine}.pid`), kill.mock.calls]).toEqual([false, [[process.pid, "SIGINT"]]]);
    expect(listening()).toEqual([0, 0]);
  } finally {
    kill.mockRestore();
    process.off("SIGINT", app);
  }
});

test("unified app() wires owner, trail, files (inheriting guest from s.page), and mcp (todos 260, 267)", async () => {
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
    s.write(1, { doc: "note/1", kind: "a-note", fields: { text: "first", file } });
    s.write(1, { doc: "members", kind: "a-link", fields: { name: "bot" } });
    expect(db.query<{ n: number }, []>(`select count(*) n from catboat_trail`).get()).toEqual({ n: 2 });

    // guest reads the file using ?link=guest-tok because s.page(..., { guest: true }) marked the store
    expect((await fetch(`${at}/file/${file}?doc=note%2F1&link=guest-tok`)).status).toBe(200);
    // mcp endpoint opens at /mcp/:token with a valid agent token and lists file_path tool
    const agentPath = s.read(1, "members").find((t) => t.kind === "a-link")!.fields!.path as string;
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
