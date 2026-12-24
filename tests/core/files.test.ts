// `catboat/files`, against a real server: lists, whose items may hold a file. A file is kept by its content's
// name, and let out through a doc that holds it, to whoever that doc is said to. Kept in a folder,
// and in a bucket (a pretend one, spoken to by Bun's own S3).
import { Database } from "bun:sqlite";
import { afterAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { catboat } from "catboat";
import { files, fileTables, folder, paths } from "catboat/files";
import { mcp } from "catboat/mcp";
import { members } from "catboat/members";

import listsSql from "../../examples/lists/lists.sql" with { type: "text" };
import listsTables from "../../examples/lists/lists.tables.sql" with { type: "text" };
import { lists } from "../../examples/lists/server.ts";
import { until } from "../until.ts";

const DAY = 24 * 60 * 60_000;
const dir = `${tmpdir()}/catboat-files-${process.pid}`;
const { db, server } = lists(":memory:", 0, "foo", "a key", folder(dir));
// Sam, with whom the list is shared, and Luke, with whom it isn't
db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1), (3, 'Luke', 1)`);
db.run(`insert into catboat_link (token, member) values (encrypt('sams'), 2), (encrypt('lukes'), 3)`);
db.run(`insert into list (id, name, maker) values (1, 'Food', 1)`);
db.run(`insert into share (list, member) values (1, 2)`);
const at = server.url.origin;
const stops: (() => unknown)[] = [() => server.stop(true), () => rmSync(dir, { recursive: true, force: true })];
afterAll(async () => {
  for (const stop of stops) await stop();
});

const picture = new Uint8Array([137, 80, 78, 71, 1, 2, 3]);
const sha = (bytes: Uint8Array) => new Bun.CryptoHasher("sha256").update(bytes).digest("hex");
const put = (name: string, body: BodyInit, headers: Record<string, string> = { cookie: "link=foo" }, to = at) =>
  fetch(`${to}/file/${name}`, { method: "PUT", body, headers });
const get = (name: string, at_: string, link = "foo") =>
  fetch(`${at}/file/${name}${at_}`, { headers: { cookie: `link=${link}` } });
const answer = async (res: Response | Promise<Response>) => [(await res).status, await (await res).text()];

test("a file is kept by what's in it, and let out through a document that holds it", async () => {
  // kept: its name is its content's, and how the name it came with ends
  const kept = await put("Milk%20Carton.PNG", picture);
  const raw = `${sha(picture)}.png`;
  const name = `file:${raw}`;
  expect([kept.headers.get("location"), ...(await answer(kept))]).toEqual([`/file/${name}`, 201, name]);
  expect(await Bun.file(`${dir}/${raw}`).bytes()).toEqual(picture);
  // sent again, it is kept once, and named the same
  expect(await answer(put("another.png", picture))).toEqual([201, name]);

  // held by nothing, it isn't let out: not there, and not yours, are the one answer
  expect(await answer(get(name, "?doc=list/1"))).toEqual([404, "there is no such file"]);
  // an item can't point at a file that wasn't kept here (including one that merely starts with `file:`)
  expect(() => db.run(`insert into item (list, text, file) values (1, 'bad', 'file:zz.zz')`)).toThrow();
  db.run(`insert into item (list, text, file) values (1, 'milk', ?)`, [name]);
  const res = await get(name, "?doc=list/1");
  expect([res.status, await res.bytes()]).toEqual([200, picture]);
  // it never changes, it is what its name says, and it runs nothing
  expect(Object.fromEntries(res.headers)).toMatchObject({
    "content-type": "image/png",
    "cache-control": "private, max-age=31536000, immutable",
    "content-security-policy": "sandbox; default-src 'none'",
    "x-content-type-options": "nosniff",
    "content-disposition": "inline",
  });
  // whoever the list is said to has its file; nobody else, and through no other doc
  expect((await get(name, "?doc=list/1", "sams")).status).toBe(200);
  expect((await get(name, "?doc=list/1", "lukes")).status).toBe(404);
  expect((await get(name, "?doc=lists")).status).toBe(404);
  expect((await get(name, "")).status).toBe(404);
  // bare hash without `file:` is not a file name
  expect((await get(raw, "?doc=list/1")).status).toBe(404);
  // where it was asked from is nobody else's to learn
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  // a link in the address is taken only where an app says its pages carry one: lists' don't
  expect((await fetch(`${at}/file/${name}?doc=list/1&link=sams`)).status).toBe(401);
  expect((await fetch(`${at}/file/${name}?doc=list/1`)).status).toBe(401);
  const carrying = Bun.serve({
    port: 0,
    routes: { ...files(catboat(db), folder(dir), { guest: true }) },
  });
  stops.push(() => carrying.stop(true));
  const by = (link: string) => fetch(`${carrying.url.origin}/file/${name}?doc=list/1&link=${link}`);
  expect((await by("sams")).status).toBe(200);
  expect(await answer(by("nobodys"))).toEqual([401, "That link opens nothing."]);

  // a name that is no file's, and a file its store has lost
  expect((await get("../lists.sqlite", "?doc=list/1")).status).toBe(404);
  expect((await get(`file:${"0".repeat(64)}.png`, "?doc=list/1")).status).toBe(404);
  rmSync(`${dir}/${raw}`);
  expect((await get(name, "?doc=list/1")).status).toBe(404);
});

test("what isn't a picture or a sound is taken down, not shown; and a file with no kind is kept as one", async () => {
  const words = new TextEncoder().encode("<script>alert(1)</script>");
  const kept = await (await put("notes", words)).text();
  expect(kept).toBe(`file:${sha(words)}.bin`);
  const page = await (await put("page.html", words)).text();
  db.run(`insert into item (list, text, file) values (1, 'notes', ?), (1, 'a page', ?)`, [kept, page]);
  for (const [name, type] of [
    [kept, "application/octet-stream"],
    [page, "text/html;charset=utf-8"],
  ]) {
    const res = await get(name!, "?doc=list/1");
    expect([res.headers.get("content-type"), res.headers.get("content-disposition")]).toEqual([type!, "attachment"]);
  }
});

test("a file is kept for this site's own pages alone, by a link, and only so big", async () => {
  expect(await answer(put("a.png", picture, {}))).toEqual([401, "That link opens nothing."]);
  expect(await answer(put("a.png", picture, { cookie: "link=foo", origin: "https://elsewhere.example" }))).toEqual([
    403,
    "not from here",
  ]);
  expect(await answer(put("a.png", new Uint8Array(), { cookie: "link=foo" }))).toEqual([
    400,
    "there is nothing in that file",
  ]);
  const gone = await fetch(`${at}/file/a.png`, { method: "DELETE", headers: { cookie: "link=foo" } });
  expect([gone.status, gone.headers.get("allow")]).toEqual([405, "GET, HEAD, PUT"]);

  // an app says how big: here, four bytes
  const s = catboat(db, "a key");
  const small = Bun.serve({ port: 0, routes: { ...files(s, folder(dir), { max: 4 }) } });
  stops.push(() => small.stop(true));
  expect(await answer(put("a.png", picture, undefined, small.url.origin))).toEqual([413, "that file is too big"]);
  // sent a piece at a time, it doesn't say how big it is until it's here
  const pieces = new ReadableStream({
    start(to) {
      to.enqueue(picture);
      to.close();
    },
  });
  expect(await answer(put("a.png", pieces, undefined, small.url.origin))).toEqual([413, "that file is too big"]);
  expect((await put("a.png", picture.slice(0, 4), undefined, small.url.origin)).status).toBe(201);
});

test("a bucket keeps files as a folder does", async () => {
  // a pretend bucket: what S3 is asked, answered from memory
  const bucket = new Map<string, { bytes: Uint8Array; type: string | null }>();
  const s3 = Bun.serve({
    port: 0,
    async fetch(req) {
      const key = new URL(req.url).pathname;
      if (req.method === "PUT") {
        bucket.set(key, { bytes: await req.bytes(), type: req.headers.get("content-type") });
        return new Response(null);
      }
      const kept = bucket.get(key);
      if (!kept) return new Response("<Error><Code>NoSuchKey</Code></Error>", { status: 404 });
      return new Response(req.method === "HEAD" ? null : (kept.bytes as BodyInit), {
        headers: { "content-length": String(kept.bytes.length) },
      });
    },
  });
  const store = new Bun.S3Client({
    endpoint: s3.url.origin,
    bucket: "files",
    accessKeyId: "an id",
    secretAccessKey: "a secret",
    region: "auto",
  });
  const s = catboat(db, "a key");
  const app = Bun.serve({ port: 0, routes: { ...files(s, store) } });
  stops.push(async () => {
    await app.stop(true);
    await s3.stop(true);
  });

  const bytes = new Uint8Array([71, 73, 70, 56, 9]);
  const raw = `${sha(bytes)}.gif`;
  const name = `file:${raw}`;
  expect(await answer(put("a.gif", bytes, undefined, app.url.origin))).toEqual([201, name]);
  expect(bucket.get(`/files/${raw}`)).toEqual({ bytes, type: "image/gif" });
  db.run(`insert into item (list, text, file) values (1, 'a gif', ?)`, [name]);
  const res = await fetch(`${app.url.origin}/file/${name}?doc=list/1`, { headers: { cookie: "link=sams" } });
  expect([res.status, res.headers.get("content-type"), await res.bytes()]).toEqual([200, "image/gif", bytes]);
});

test("an agent keeps a file and reads one by a path the door gives: for a while, and without its link", async () => {
  db.run(`insert into catboat_link (token, member, label) values (encrypt('sams-agent'), 2, 'claude')`);
  const ask = async (name: string, args = {}) => {
    const res = await fetch(`${at}/mcp/sams-agent`, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const { result } = await res.json();
    return result.isError ? { no: result.content[0].text } : JSON.parse(result.content[0].text);
  };
  // its link keeps no file: a link isn't put in another address
  expect((await fetch(`${at}/file/a.png?link=sams-agent`, { method: "PUT", body: picture })).status).toBe(401);
  // the door's tool description advertises passing the kept file name unchanged (review 052, finding 9)
  const listed = await (
    await fetch(`${at}/mcp/sams-agent`, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    })
  ).json();
  const fileTool = listed.result.tools.find((t: any) => t.name === "file_path");
  expect(fileTool.description).not.toContain("without `file:`");
  expect(fileTool.description).toContain("NAME as returned by `keep`");
  // the door says where, for ten minutes: a path that says who asks, and not their link
  const path = await ask("file_path");
  expect(path).toEqual({
    keep: expect.stringMatching(new RegExp(`^${at}/file/NAME\\?pass=[0-9a-f]{32}$`)),
    read: expect.stringMatching(new RegExp(`^${at}/file/NAME\\?doc=DOC&pass=[0-9a-f]{32}$`)),
    until: expect.stringMatching(/^\d{4}-\d\d-\d\dT/),
  });
  expect(JSON.stringify(path)).not.toContain("sams-agent");
  expect(new Date(path.until).getTime() - Date.now()).toBeGreaterThan(9 * 60_000);
  // kept by it: the answer is the file's name, for a thing to hold
  const label = new Uint8Array([137, 80, 78, 71, 9, 9, 9]);
  const kept = await fetch(path.keep.replace("NAME", "label.png"), { method: "PUT", body: label });
  const name = `file:${sha(label)}.png`;
  expect([kept.status, await kept.text()]).toEqual([201, name]);
  // held by a thing, through the door as any field is; then read by the same path, through that doc
  const [item] = await ask("add_thing", { doc: "list/1", kind: "an-item", fields: { text: "bread", file: name } });
  expect(item.fields.file).toBe(name);
  const read = (doc: string) => fetch(path.read.replace("NAME", name).replace("DOC", doc));
  expect([(await read("list/1")).status, await (await read("list/1")).bytes()]).toEqual([200, label]);
  // it is the agent's member's reach, no more: not through a doc they don't have
  expect((await read("list/99")).status).toBe(404);
  // a pass is its agent's link's: ended, the pass opens nothing either, to read or to keep; again, it does (todo 41)
  db.run(`update catboat_link set until = '2000-01-01T00:00:00Z' where label = 'claude'`);
  expect((await read("list/1")).status).toBe(401);
  expect((await fetch(path.keep.replace("NAME", "label.png"), { method: "PUT", body: label })).status).toBe(401);
  db.run(`update catboat_link set until = null where label = 'claude'`);
  expect((await read("list/1")).status).toBe(200);
  // a pass nobody was given, or one past its time, opens nothing
  expect(
    (await fetch(path.keep.replace(/pass=.*/, "pass=" + "0".repeat(32)), { method: "PUT", body: label })).status,
  ).toBe(401);
  const s = catboat(db, "a key");
  const late = Bun.serve({
    port: 0,
    routes: { ...files(s, folder(dir)), "/mcp/:token": mcp(s, "", paths(s, -1)) },
  });
  stops.push(() => late.stop(true));
  const old = await (
    await fetch(`${late.url.origin}/mcp/sams-agent`, {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "file_path", arguments: {} },
      }),
    })
  ).json();
  const gone = JSON.parse(old.result.content[0].text);
  expect((await fetch(gone.keep, { method: "PUT", body: label })).status).toBe(401);
  // a door told of no files offers no such tool
  const bare = Bun.serve({ port: 0, routes: { "/mcp/:token": mcp(s) } });
  stops.push(() => bare.stop(true));
  const none = await (
    await fetch(`${bare.url.origin}/mcp/sams-agent`, {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "file_path", arguments: {} },
      }),
    })
  ).json();
  expect(none.result.content[0].text).toBe("no tool called file_path");
});

test("a file nothing holds counts against who kept it, so far and no further, until a thing holds it", async () => {
  const s = catboat(db, "a key");
  const tight = Bun.serve({ port: 0, routes: { ...files(s, folder(dir), { unheld: 10 }) } });
  stops.push(() => tight.stop(true));
  const one = new Uint8Array([1, 1, 1, 1, 1, 1]);
  const two = new Uint8Array([2, 2, 2, 2, 2, 2]);
  const first = await (await put("one.png", one, undefined, tight.url.origin)).text();
  expect(await answer(put("two.png", two, undefined, tight.url.origin))).toEqual([
    413,
    "you have kept that much that nothing holds yet: put what you have kept in a thing first",
  ]);
  // one already kept is no more kept, whoever sends it
  expect((await put("one.png", one, undefined, tight.url.origin)).status).toBe(201);
  expect((await put("one.png", one, { cookie: "link=sams" }, tight.url.origin)).status).toBe(201);
  // held by a thing, it counts no more
  db.run(`insert into item (list, text, file) values (1, 'ones', ?)`, [first]);
  expect((await put("two.png", two, undefined, tight.url.origin)).status).toBe(201);
  // kept by who sent it first
  expect(db.query(`select who, size from catboat_file where name = ?`).get(first)).toEqual({ who: 1, size: 6 });
});

test("at a start, and each hour, a file nothing holds is swept a while after it was kept; one held stays", async () => {
  const loose = new Uint8Array([3, 3, 3]);
  const name = await (await put("loose.png", loose)).text();
  const raw = name.slice(5);
  const holding = db.query<{ file: string }, []>(`select file from item where file is not null`).all();
  const ghost = `file:${"0".repeat(64)}.png`;
  // a file the store has lost is let go of too
  db.run(`insert into catboat_file values (?, 1, 1, 0, 0)`, [ghost]);
  // kept a moment ago, it is kept still at a start that sweeps what is a day old
  files(catboat(db), folder(dir), { after: DAY });
  await until(() => !db.query(`select 1 from catboat_file where name = ?`).get(ghost));
  expect(await Bun.file(`${dir}/${raw}`).exists()).toBe(true);
  // a start that sweeps all that no doc holds
  const expected = [...new Set(holding.map((h) => h.file))].sort();
  const rows = () =>
    db
      .query<{ name: string }, []>(`select name from catboat_file`)
      .all()
      .map((k) => k.name)
      .sort();
  files(catboat(db), folder(dir), { after: 0 });
  for (
    let i = 0;
    i < 1000 &&
    ((await Bun.file(`${dir}/${raw}`).exists()) ||
      rows().length > expected.length ||
      db.query<{ n: number }, []>(`select count(*) n from catboat_sweeping`).get()!.n > 0);
    i++
  )
    await Bun.sleep(2);
  expect(await Bun.file(`${dir}/${raw}`).exists()).toBe(false);
  expect(rows()).toEqual(expected);
});

test("a file a view stops saying is swept only once it has been held by none for a while; held again, it stays (todo 109)", async () => {
  const name = await (await put("held.png", new Uint8Array([4, 4]))).text();
  const raw = name.slice(5);
  db.run(`insert into item (list, text, file) values (1, 'held', ?)`, [name]);
  // kept long ago, and held: a sweep finds it held
  db.run(`update catboat_file set at = 0, unheld = 0 where name = ?`, [name]);
  const since = () =>
    db.query<{ unheld: number | null }, [string]>(`select unheld from catboat_file where name = ?`).get(name);
  const sweep = async (ready: () => boolean) => {
    files(catboat(db), folder(dir), { after: DAY });
    await until(ready);
  };
  await sweep(() => since()?.unheld === null);
  expect(since()).toEqual({ unheld: null });
  // its view stops saying it: a sweep a day after it was kept finds it held by none, and keeps it a day more
  db.run(`update item set file = null where text = 'held'`);
  await sweep(() => (since()?.unheld ?? 0) > 0);
  expect(await Bun.file(`${dir}/${raw}`).exists()).toBe(true);
  expect(since()!.unheld).toBeGreaterThan(0);
  // said again, it is held again, and its file is there
  db.run(`update item set file = ? where text = 'held'`, [name]);
  await sweep(() => since()?.unheld === null);
  expect([since(), await Bun.file(`${dir}/${raw}`).exists()]).toEqual([{ unheld: null }, true]);
  db.run(`delete from item where text = 'held'`);
});

test("a file nothing holds is kept for good, unless SWEEP_FILES says how many days", async () => {
  const before = process.env.SWEEP_FILES;
  const start = async (days?: string) => {
    if (days === undefined) delete process.env.SWEEP_FILES;
    else process.env.SWEEP_FILES = days;
    files(catboat(db), folder(dir));
    await Bun.sleep(5);
  };
  try {
    const [old, used] = await Promise.all(
      [7, 8].map(async (n) => await (await put(`${n}.png`, new Uint8Array([n, n]))).text()),
    );
    const there = () => Promise.all([old, used].map((name) => Bun.file(`${dir}/${name!.slice(5)}`).exists()));
    db.run(`insert into item (list, text, file) values (1, 'used', ?)`, [used!]);
    db.run(`update catboat_file set at = 0, unheld = 0 where name in (?, ?)`, [old!, used!]);
    // unsaid, or said as nothing, none is swept, however long ago it was kept
    await start();
    await start("");
    expect(await there()).toEqual([true, true]);
    // one let go of since is unheld from when that was found, not from when it was kept: said now, it has its days
    db.run(`delete from item where text = 'used'`);
    await start();
    await start("1");
    for (
      let i = 0;
      i < 1000 &&
      ((await Bun.file(`${dir}/${old!.slice(5)}`).exists()) ||
        db.query(`select 1 from catboat_file where name = ?`).get(old!) ||
        db.query<{ n: number }, []>(`select count(*) n from catboat_sweeping`).get()!.n > 0);
      i++
    )
      await Bun.sleep(2);
    expect(await there()).toEqual([false, true]);
    // what isn't a number of days stops the start, and says so
    for (const days of ["0", "-1", "yes", "Infinity"])
      await expect(start(days)).rejects.toThrow("SWEEP_FILES is a number of days");
  } finally {
    if (before === undefined) delete process.env.SWEEP_FILES;
    else process.env.SWEEP_FILES = before;
  }
});

test("kept again while nothing holds it, a file is unheld from then; one the store failed to keep counts against nobody (review 023)", async () => {
  const bytes = new Uint8Array([5, 5]);
  const name = await (await put("again.png", bytes)).text();
  const since = () =>
    db.query<{ unheld: number }, [string]>(`select unheld from catboat_file where name = ?`).get(name);
  db.run(`update catboat_file set unheld = 0 where name = ?`, [name]);
  expect(await answer(put("again.png", bytes))).toEqual([201, name]);
  expect(since()!.unheld).toBeGreaterThan(0);

  const failing = {
    file: () => ({ exists: async () => false, write: () => Promise.reject(new Error("the bucket is down")) }),
  };
  const routes = files(catboat(db, "a key"), failing as never, { after: 1e15 });
  const app = Bun.serve({ port: 0, routes, error: () => new Response("", { status: 500 }) });
  stops.push(() => app.stop(true));
  const lost = new Uint8Array([6, 6]);
  expect((await put("lost.png", lost, undefined, app.url.origin)).status).toBe(500);
  expect(db.query(`select 1 from catboat_file where name = ?`).get(`file:${sha(lost)}.png`)).toBeNull();
});

test("a store from before a kept file said since when nothing holds it is brought forward (todo 109)", () => {
  const old = new Database(":memory:");
  old.run(`create table kept_file (name text primary key, who not null, size integer not null, at integer not null)`);
  old.run(`insert into kept_file values ('a.png', 1, 1, 0)`);
  members(old, "", { root: "foo" });
  files(catboat(old), folder(dir), { after: 1e15 });
  expect(old.query(`select * from catboat_file`).all()).toEqual([
    { name: "file:a.png", who: 1, size: 1, at: 0, unheld: expect.any(Number) },
  ]);
  old.close();
});

test("lists upgrade refuses unkept item files without silently discarding them, and recovers once repaired (todo 275, review 052)", async () => {
  const file = `${tmpdir()}/catboat-lists-unkept-${process.pid}.sqlite`;
  const filesDir = `${tmpdir()}/catboat-lists-unkept-files-${process.pid}`;
  const raw = `${sha(picture)}.png`;
  await Bun.write(`${filesDir}/${raw}`, picture);
  const old = new Database(file);
  old.run(
    `create table kept_file (name text primary key, who not null, size integer not null, at integer not null, unheld integer)`,
  );
  old.run(`insert into kept_file values (?, 1, ?, 0, null)`, [raw, picture.length]);
  old.run(`create table list (id integer primary key, name, maker integer)`);
  old.run(`insert into list values (1, 'Food', 1)`);
  old.run(`create table item (id integer primary key, list integer, text, done integer default 0, file)`);
  old.run(`insert into item (list, text, file) values (1, 'good', ?), (1, 'milk', 'file:zz.zz')`, [`file:${raw}`]);
  old.close();
  expect(() => lists(file, 0, "foo", "a key", folder(filesDir))).toThrow("items hold unkept files (file:zz.zz)");
  // row is preserved untouched when upgrade refuses; repair by clearing the unkept file and restart twice
  const repair = new Database(file);
  expect(repair.query(`select text, file from item order by id`).all()).toEqual([
    { text: "good", file: `file:${raw}` },
    { text: "milk", file: "file:zz.zz" },
  ]);
  repair.run(`update item set file = null where file = 'file:zz.zz'`);
  repair.close();
  for (const _ of [1, 2]) {
    const up = lists(file, 0, "foo", "a key", folder(filesDir));
    try {
      expect(() => up.db.run(`insert into item (list, text, file) values (1, 'bad', 'file:zz.zz')`)).toThrow();
      const got = await fetch(`${up.server.url.origin}/file/file:${raw}?doc=list/1`, {
        headers: { cookie: "link=foo" },
      });
      expect([got.status, await got.bytes()]).toEqual([200, picture]);
    } finally {
      await up.server.stop(true);
      up.db.close();
    }
  }
  rmSync(filesDir, { recursive: true, force: true });
  rmSync(file, { force: true });
});

test("a file that can't be swept is said, and tried again in an hour: the others are swept (review 021)", async () => {
  const error = spyOn(console, "error").mockImplementation(() => {});
  const [name, other] = ["1", "2"].map((n) => `file:${n.repeat(64)}.png`) as [string, string];
  for (const n of [name, other]) db.run(`insert into catboat_file values (?, 1, 1, 0, 0)`, [n]);
  const dropped = () => Promise.reject(new Error("the bucket dropped it"));
  const store = {
    file: (key: string) =>
      other.endsWith(key)
        ? { exists: () => Promise.resolve(false) }
        : { exists: dropped, write: dropped, stream: dropped, delete: dropped },
  };
  files(catboat(db), store as never, { after: 0 });
  await until(() => !db.query(`select 1 from catboat_file where name = ?`).get(other));
  expect(error).toHaveBeenCalledWith(`sweeping ${name} failed, to be tried again:`, expect.any(Error));
  expect(db.query(`select 1 from catboat_file where name = ?`).get(name)).not.toBeNull();
  db.run(`delete from catboat_file where name = ?`, [name]);

  // and where the store itself can't be asked which are old, that is said
  const broken = new Database(":memory:");
  fileTables(broken);
  members(broken, "", { root: "foo" });
  const lost = catboat(broken);
  broken.run(`alter table catboat_file rename column unheld to lost`);
  files(lost, store as never, { after: 0 });
  await until(() => error.mock.calls.length > 1);
  expect(error).toHaveBeenLastCalledWith("sweeping the files failed, to be tried again:", expect.any(Error));
  error.mockRestore();
});

// A library: its resources are its members', and those that are `open` are said to `anyone` too
const library = new Database(":memory:");
library.run(`create table if not exists resource (id integer primary key, file, open default 0, name, own);
  create table if not exists bearer (token unique not null, who, agent integer default 0);`);
members(
  library,
  `create view doc_resources (who, doc, kind, key, fields) as
   select m.id, 'resources', 'a-resource', r.id, json_object('file', r.file, 'name', r.own) from resource r join member m;
   create view doc_public (who, doc, kind, key, fields, sort) as
   select 'anyone', 'public', 'a-resource', id, json_object('file', file, 'name', name), id from resource where open;
   create view doc_shelf (who, doc, kind, key, fields) as
   select 'anyone', 'shelf', 'a-shelf', 1, json_object('name', 'The shelf', 'files', json_group_array(file)) from resource;
   -- an app that says a link is anyone's: a person's, and an agent's
   create view link (token, who, agent) as select * from member_links union all select token, who, agent from bearer;`,
  { root: "foo" },
);
library.run(`insert into bearer values ('theirs', 'anyone', 0), ('their-agents', 'anyone', 1)`);
const shelf = catboat(library);
const reading = Bun.serve({
  port: 0,
  routes: {
    ...shelf.page("/", () => new Response(`<catboat-doc doc="public"></catboat-doc>`)),
    ...shelf.routes,
    ...files(shelf, folder(dir), { guest: true }),
    "/mcp/:token": mcp(shelf),
  },
  websocket: shelf.websocket,
});
stops.push(() => reading.stop(true));
/** A leaflet kept and put in the library, open to anyone or not: its file's name. */
async function leaflet(name: string, bytes: number[], open: 0 | 1) {
  const kept = await (await put(name, new Uint8Array(bytes), undefined, reading.url.origin)).text();
  library.run(`insert into resource (file, open) values (?, ?)`, [kept, open]);
  return kept;
}
/** A file of the library's asked for, by whoever these headers say. */
const ask = (name: string, asked: string, headers: Record<string, string> = {}) =>
  fetch(`${reading.url.origin}/file/${name}${asked}`, { headers });
const root = { cookie: "link=foo" };

test("a file a doc says to `anyone` is given to whoever asks: with no link, as a member, or by what opens nothing", async () => {
  const name = await leaflet("leaflet.pdf", [37, 80, 68, 70], 1);
  const res = await ask(name, "?doc=public");
  expect([res.status, await res.bytes()]).toEqual([200, new Uint8Array([37, 80, 68, 70])]);
  // it is as safe as any: no page of this site's, and taken down, not shown; `anyone` revalidates via ETag + no-cache
  // so revoked public files stop serving immediately while unchanged ones answer 304 (review 032; todo 278)
  const etag = `"${name.slice(5)}"`;
  expect(Object.fromEntries(res.headers)).toMatchObject({
    "content-type": "application/pdf",
    "cache-control": "no-cache",
    etag,
    "content-security-policy": "sandbox; default-src 'none'",
    "x-content-type-options": "nosniff",
    "referrer-policy": "no-referrer",
    "content-disposition": "attachment",
  });
  const cached = await ask(name, "?doc=public", { "if-none-match": etag });
  expect([cached.status, cached.headers.get("etag"), cached.headers.get("cache-control")]).toEqual([
    304,
    etag,
    "no-cache",
  ]);
  // weak ETag, comma-separated lists (including quoted commas), wildcard *, and HEAD all revalidate properly (review 057, finding 9)
  for (const inm of [`W/${etag}`, `"other,tag", W/${etag}, `, "*"])
    expect((await ask(name, "?doc=public", { "if-none-match": inm })).status).toBe(304);
  expect((await ask(name, "?doc=public", { "if-none-match": `"other", ` })).status).toBe(200);
  const head = await fetch(`${reading.url.origin}/file/${name}?doc=public`, { method: "HEAD" });
  expect([head.status, head.headers.get("etag"), (await head.bytes()).length]).toEqual([200, etag, 0]);
  const head304 = await fetch(`${reading.url.origin}/file/${name}?doc=public`, {
    method: "HEAD",
    headers: { "if-none-match": `W/${etag}` },
  });
  expect([head304.status, (await head304.bytes()).length]).toEqual([304, 0]);
  // renaming a public file changes its ETag so cached Content-Disposition refreshes instead of returning stale 304
  library.run(`update resource set name = 'Spring term' where file = ?`, [name]);
  const renamed = await ask(name, "?doc=public", { "if-none-match": etag });
  const newEtag = renamed.headers.get("etag")!;
  expect([renamed.status, renamed.headers.get("content-disposition")]).toEqual([
    200,
    `attachment; filename="Spring term.pdf"; filename*=UTF-8''Spring%20term.pdf`,
  ]);
  expect(newEtag).not.toBe(etag);
  expect((await ask(name, "?doc=public", { "if-none-match": newEtag })).status).toBe(304);
  // revoking public visibility refuses even when presenting a previously valid ETag
  library.run(`update resource set open = 0 where file = ?`, [name]);
  expect((await ask(name, "?doc=public", { "if-none-match": newEtag })).status).toBe(401);
  library.run(`update resource set open = 1, name = null where file = ?`, [name]);
  const photo = await ask(await leaflet("cover.png", [137, 80, 78, 71, 7], 1), "?doc=public");
  expect([photo.status, photo.headers.get("content-disposition")]).toEqual([200, "inline"]);
  // a member is given it, though the doc isn't said to them
  expect(shelf.holds(1, "public", name)).toBe(false);
  expect((await ask(name, "?doc=public", root)).status).toBe(200);
  // and what is said to them is kept by their browser, as it was
  const own = await ask(name, "?doc=resources", root);
  expect([own.status, own.headers.get("cache-control")]).toEqual([200, "private, max-age=31536000, immutable"]);
  // a link or a pass that opens nothing is no worse than none
  expect((await ask(name, "?doc=public", { cookie: "link=nobodys" })).status).toBe(200);
  expect((await ask(name, "?doc=public&link=nobodys")).status).toBe(200);
  expect((await ask(name, `?doc=public&pass=${"0".repeat(32)}`)).status).toBe(200);
});

test("a file no doc says to `anyone` is answered as ever, and tells a stranger nothing; nor is one no longer said", async () => {
  const name = await leaflet("minutes.pdf", [1, 2, 3, 4], 0);
  const shut = [401, "That link opens nothing."];
  const none = [404, "there is no such file"];
  // there, but not said to anyone; through another doc, one that isn't there, or none; not there; and no file's name
  const asked = [
    [name, "?doc=public"],
    [name, "?doc=resources"],
    [name, "?doc=nothing"],
    [name, ""],
    [`file:${"0".repeat(64)}.pdf`, "?doc=public"],
    ["leaflet.pdf", "?doc=public"],
  ] as const;
  for (const [n, q] of asked) expect([n, q, await answer(ask(n, q))]).toEqual([n, q, shut]);
  for (const [n, q] of asked.filter(([, q]) => q !== "?doc=resources"))
    expect([n, q, await answer(ask(n, q, root))]).toEqual([n, q, none]);

  // said to anyone, it is given; no longer said, its address gives it to nobody, and to members through their own doc
  const say = (open: 0 | 1) => library.run(`update resource set open = ? where file = ?`, [open, name]);
  say(1);
  expect((await ask(name, "?doc=public")).status).toBe(200);
  say(0);
  expect(await answer(ask(name, "?doc=public"))).toEqual(shut);
  expect(await answer(ask(name, "?doc=public", root))).toEqual(none);
  expect((await ask(name, "?doc=resources", root)).status).toBe(200);
  // said, and lost by the store: the same answers
  say(1);
  rmSync(`${dir}/${name.slice(5)}`);
  expect(await answer(ask(name, "?doc=public"))).toEqual(shut);
  expect(await answer(ask(name, "?doc=public", root))).toEqual(none);
  library.run(`delete from resource where file = ?`, [name]);
});

test("a file is called what its doc says beside it, to whom it is let out; a doc that says no name is answered as ever (todo 189)", async () => {
  const name = await leaflet("IMG_0042.PDF", [8, 8, 8], 1);
  const called = async (asked = "?doc=public", headers = {}) =>
    (await ask(name, asked, headers)).headers.get("content-disposition");
  const say = (as: string | number | null, own: string | null = null) =>
    library.run(`update resource set name = ?, own = ? where file = ?`, [as, own, name]);
  // none said: not the name it was kept with, nor one in the address
  expect([await called(), await called("?doc=public&name=mine.pdf")]).toEqual(["attachment", "attachment"]);
  // said, it ends as the file does, once
  const autumn = `attachment; filename="Autumn term.pdf"; filename*=UTF-8''Autumn%20term.pdf`;
  for (const as of ["Autumn term", "Autumn term.pdf", " Autumn term.PDF "]) {
    say(as);
    expect([as, await called()]).toEqual([as, autumn]);
  }
  say("page.html");
  expect(await called()).toStartWith(`attachment; filename="page.html.pdf"`);
  say(2026);
  expect(await called()).toStartWith(`attachment; filename="2026.pdf"`);
  // each is told what their own doc calls it: a member's name for it isn't anyone's to learn
  say("Autumn term", "Draft, not to be sent");
  expect([await called(), await called("?doc=public", root)]).toEqual([autumn, autumn]);
  expect(await called("?doc=resources", root)).toStartWith(`attachment; filename="Draft, not to be sent.pdf"`);
  // a name is of what it is said beside: not of what holds that
  expect(await called("?doc=shelf")).toBe("attachment");
  // and a doc there isn't calls it nothing
  expect(shelf.called(1, "nothing", name)).toBeNull();

  // held twice, it is called by the first of its names in order, whichever was put there first; one with none is passed by
  const twice = library.query(`insert into resource (file, open, name) values (?, 1, ?)`);
  for (const as of ["Winter term", "All terms", null, " "]) twice.run(name, as);
  expect(await called()).toStartWith(`attachment; filename="All terms.pdf"`);

  // a picture is shown still, and called so where it is saved
  const photo = await leaflet("a.png", [137, 80, 78, 71, 8], 1);
  library.run(`update resource set name = 'The hall' where file = ?`, [photo]);
  expect((await ask(photo, "?doc=public")).headers.get("content-disposition")).toStartWith(
    `inline; filename="The hall.png"`,
  );
});

test("a name is made fit for a header, whatever it says (todo 189)", async () => {
  const name = await leaflet("any.pdf", [9, 9, 9], 1);
  const said = async (as: string) => {
    library.run(`update resource set name = ? where file = ?`, [as, name]);
    return (await ask(name, "?doc=public")).headers.get("content-disposition")!;
  };
  // in ASCII, and whole
  for (const [as, plain, whole] of [
    [`The "big" one`, "The big one.pdf", "The%20big%20one.pdf"],
    ["a\r\nset-cookie: link=x\0\x7f", "a set-cookie: link=x.pdf", "a%20set-cookie%3A%20link%3Dx.pdf"],
    ["../../etc/passwd", ".. .. etc passwd.pdf", "..%20..%20etc%20passwd.pdf"],
    ["C:\\notes", "C: notes.pdf", "C%3A%20notes.pdf"],
    ["Café 日本 😀", "Caf_ __ _.pdf", "Caf%C3%A9%20%E6%97%A5%E6%9C%AC%20%F0%9F%98%80.pdf"],
    ["50% (it's *new*)", "50_ (it's *new*).pdf", "50%25%20%28it%27s%20%2Anew%2A%29.pdf"],
    // turned round, it would be read as ending otherwise
    ["tax\u202Efdp.exe", "tax fdp.exe.pdf", "tax%20fdp.exe.pdf"],
  ] as const)
    expect([as, await said(as)]).toEqual([as, `attachment; filename="${plain}"; filename*=UTF-8''${whole}`]);
  // nothing left of it is no name
  for (const as of ["", " ", "//", '"', ".pdf"]) expect([as, await said(as)]).toEqual([as, "attachment"]);
  // a long one is cut, by whole characters, and ends as it should
  expect(await said("😀".repeat(5000))).toBe(
    `attachment; filename="${"_".repeat(120)}.pdf"; filename*=UTF-8''${"%F0%9F%98%80".repeat(120)}.pdf`,
  );
});

test("`anyone` reads files and nothing else, and is nobody's who: not a member's, nor a link's", async () => {
  const at = reading.url.origin;
  const theirs = { cookie: "link=theirs" };
  // it keeps no file
  for (const headers of [{}, theirs])
    expect(await answer(put("a.png", picture, headers, at))).toEqual([401, "That link opens nothing."]);
  // it opens no doc: its socket is shut, with no link, and by a link said to be anyone's
  for (const [headers, words] of [
    [{}, "You need your link to come in: ask whoever invited you for it."],
    [theirs, "That link opens nothing."],
  ] as const) {
    const ws = new WebSocket(`${at.replace("http", "ws")}/live`, { headers } as never);
    const heard: unknown[] = [];
    ws.onmessage = (e) => heard.push(e.data);
    ws.onopen = () => ws.send(JSON.stringify({ open: "public" }));
    const shut = await new Promise<CloseEvent>((done) => (ws.onclose = done));
    expect([shut.code, shut.reason, heard]).toEqual([4401, words, []]);
  }
  // such a link signs nobody in, its page is filled with nothing, and its agent's opens no door
  expect((await fetch(`${at}/in/theirs`, { redirect: "manual" })).status).toBe(401);
  expect(await (await fetch(at, { headers: theirs })).text()).toBe(`<catboat-doc doc="public"></catboat-doc>`);
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "ping" });
  expect((await fetch(`${at}/mcp/their-agents`, { method: "POST", body })).status).toBe(404);
  expect([shelf.who("theirs"), shelf.who("their-agents", true)]).toEqual([null, null]);
  // and a member's who is a number
  expect(() => library.run(`insert into member (id, name) values ('anyone', 'Anyone')`)).toThrow();
});

test("a file said only to `anyone` is held: the sweep leaves it", async () => {
  // no doc of a member's: its members gone from the doc, only `anyone` is said it
  const name = await leaflet("only.pdf", [5, 6, 7], 1);
  const only = new Database(":memory:");
  members(
    only,
    `create view doc_public (who, doc, kind, key, fields) as
     select 'anyone', 'public', 'a-resource', 1, json_object('file', '${name}');`,
    { root: "foo" },
  );
  const s = catboat(only);
  files(s, folder(dir), { after: 1e15 });
  const loose = `file:${"2".repeat(64)}.pdf`;
  only.run(`insert into catboat_file values (?, 1, 3, 0, 0), (?, 1, 3, 0, 0)`, [name, loose]);
  files(s, folder(dir), { after: 0 });
  for (let i = 0; i < 200 && only.query(`select 1 from catboat_file where name = ?`).get(loose); i++)
    await Bun.sleep(2);
  expect(only.query(`select name, unheld from catboat_file`).all()).toEqual([{ name, unheld: null }]);
  expect(await Bun.file(`${dir}/${name.slice(5)}`).exists()).toBe(true);
});

/** A store of its own, and a sweep or a keep held at the store for as long as a test says (review 039). */
function held(
  names: (name: string) => boolean,
  { on = "exists", failWrite }: { on?: "exists" | "delete" | "write"; failWrite?: (name: string) => boolean } = {},
) {
  const own = `${dir}-held-${crypto.randomUUID()}`;
  const db = new Database(":memory:");
  fileTables(db);
  db.run(listsTables);
  members(db, listsSql, { root: "foo" });
  db.run(`insert into list (id, name, maker) values (1, 'Food', 1)`);
  const s = catboat(db);
  // made once, sweeping nothing, so its record is there to be written into
  files(s, folder(own), { after: 1e15 });
  let open!: () => void;
  const gate = new Promise<void>((done) => (open = done));
  let waiting = 0;
  const pause = async (stage: "exists" | "delete" | "write", name: string) => {
    if (on === stage && names(name)) {
      waiting++;
      await gate;
    }
  };
  const store = {
    file(name: string) {
      const f = () => Bun.file(`${own}/${name}`);
      return {
        exists: async () => (await pause("exists", name), f().exists()),
        write: async (data: Uint8Array, options?: object) => {
          await pause("write", name);
          if (failWrite?.(name)) throw new Error("write failed");
          return f().write(data, options);
        },
        stream: () => f().stream(),
        delete: async () => (await pause("delete", name), f().delete()),
      };
    },
  };
  stops.push(() => rmSync(own, { recursive: true, force: true }));
  /** A file kept long ago that no doc holds: a sweep takes it away. */
  const old = async (bytes: Uint8Array, who = 1) => {
    const raw = `${sha(bytes)}.png`;
    const name = `file:${raw}`;
    await Bun.write(`${own}/${raw}`, bytes);
    db.run(`insert into catboat_file values (?, ?, ?, 0, 0)`, [name, who, bytes.length]);
    return name;
  };
  const until = async (n: number) => {
    while (waiting < n) await Bun.sleep(1);
  };
  const there = (name: string) => Bun.file(`${own}/${name.startsWith("file:") ? name.slice(5) : name}`).exists();
  const bytesOf = (name: string) => Bun.file(`${own}/${name.startsWith("file:") ? name.slice(5) : name}`).bytes();
  const recorded = (name: string) => db.query(`select 1 from catboat_file where name = ?`).get(name) != null;
  const sweeping = () => db.query<{ name: string }, []>(`select name from catboat_sweeping`).all();
  return { db, s, store, open, until, old, there, bytesOf, recorded, sweeping };
}

test("a file a doc comes to hold while a sweep waits on the store stays, and its record with it", async () => {
  const bytes = new Uint8Array([7, 7, 7]);
  const t = held((name) => name === `${sha(bytes)}.png`);
  const name = await t.old(bytes);
  files(t.s, t.store, { after: 0 });
  await t.until(1);
  t.db.run(`insert into item (list, text, file) values (1, 'kept', ?)`, [name]);
  t.open();
  while (!(await t.there(name)) || !t.recorded(name)) await Bun.sleep(1);
  await Bun.sleep(5);
  expect([await t.there(name), t.recorded(name)]).toEqual([true, true]);
});

test("a file attached while delete is in flight survives a failed restore and recovers on the next sweep", async () => {
  const bytes = new Uint8Array([9, 9, 9]);
  const raw = `${sha(bytes)}.png`;
  const name = `file:${raw}`;
  let failRestore = true;
  const t = held((n) => n === raw, { on: "delete", failWrite: (n) => n === raw && failRestore });
  await t.old(bytes);
  const app = Bun.serve({ port: 0, routes: files(t.s, t.store, { after: 0 }) });
  stops.push(() => app.stop(true));
  await t.until(1);
  const error = spyOn(console, "error").mockImplementation(() => {});
  t.db.run(`insert into item (list, text, file) values (1, 'kept', ?)`, [name]);
  t.open();
  while (error.mock.calls.length === 0) await Bun.sleep(1);
  error.mockRestore();

  // failed restore leaves the staging copy and serves GET through it
  expect([await t.there(raw), await t.there(`${raw}.sweeping`), t.recorded(name)]).toEqual([false, true, true]);
  expect(t.sweeping()).toEqual([{ name }]);
  const during = await fetch(`${app.url.origin}/file/${name}?doc=list/1`, { headers: { cookie: "link=foo" } });
  expect([during.status, await during.bytes()]).toEqual([200, bytes]);

  // next sweep restores durably from staging, even though unheld became null
  failRestore = false;
  files(t.s, t.store, { after: 0 });
  while (t.sweeping().length > 0) await Bun.sleep(1);
  expect([await t.there(raw), await t.there(`${raw}.sweeping`), t.recorded(name)]).toEqual([true, false, true]);
  expect(await t.bytesOf(raw)).toEqual(bytes);
  expect(t.db.query(`select unheld from catboat_file where name = ?`).get(name)).toEqual({ unheld: null });
  const after = await fetch(`${app.url.origin}/file/${name}?doc=list/1`, { headers: { cookie: "link=foo" } });
  expect([after.status, await after.bytes()]).toEqual([200, bytes]);
});

test("a file attached while delete is in flight restores at once when writing back succeeds", async () => {
  const bytes = new Uint8Array([10, 10, 10]);
  const raw = `${sha(bytes)}.png`;
  const name = `file:${raw}`;
  const t = held((n) => n === raw, { on: "delete" });
  await t.old(bytes);
  files(t.s, t.store, { after: 0 });
  await t.until(1);
  t.db.run(`insert into item (list, text, file) values (1, 'kept', ?)`, [name]);
  t.open();
  while (t.sweeping().length > 0 || !(await t.there(raw))) await Bun.sleep(1);
  expect([await t.there(raw), await t.there(`${raw}.sweeping`), t.recorded(name)]).toEqual([true, false, true]);
  expect(await t.bytesOf(raw)).toEqual(bytes);
});

function trackPuts(routes: ReturnType<typeof files>) {
  let puts = 0;
  const wrapped: typeof routes = {
    ...routes,
    "/file/:name": (req) => {
      if (req.method === "PUT") puts++;
      return routes["/file/:name"](req);
    },
  };
  const waitPuts = async (n: number) => {
    await until(() => puts >= n);
    await Bun.sleep(15);
  };
  return { routes: wrapped, waitPuts };
}

test("a file kept again while a sweep takes it away is kept, and recorded", async () => {
  const bytes = new Uint8Array([8, 8, 8]);
  const t = held((name) => name === `${sha(bytes)}.png`);
  const name = await t.old(bytes);
  const { routes, waitPuts } = trackPuts(files(t.s, t.store, { after: 0 }));
  const app = Bun.serve({ port: 0, routes });
  stops.push(() => app.stop(true));
  await t.until(1);
  const again = put("again.png", bytes, undefined, app.url.origin);
  await waitPuts(1);
  t.open();
  expect(await answer(again)).toEqual([201, name]);
  expect([await t.there(name), t.recorded(name)]).toEqual([true, true]);
});

test("re-uploading another keeper's expiring file during a sweep rechecks quota after the sweep settles", async () => {
  const existing = new Uint8Array(8).fill(3);
  const sweeping = new Uint8Array(8).fill(4);
  const raw = `${sha(sweeping)}.png`;
  const name = `file:${raw}`;
  const t = held((n) => n === raw);
  await t.old(sweeping, 2);
  const { routes, waitPuts } = trackPuts(files(t.s, t.store, { after: DAY, unheld: 10, max: 10 }));
  const app = Bun.serve({ port: 0, routes });
  stops.push(() => app.stop(true));
  await t.until(1);
  expect((await put("mine.png", existing, undefined, app.url.origin)).status).toBe(201);
  const upload = put("theirs.png", sweeping, undefined, app.url.origin);
  await waitPuts(2);
  t.open();
  expect(await answer(upload)).toEqual([
    413,
    "you have kept that much that nothing holds yet: put what you have kept in a thing first",
  ]);
  expect([await t.there(name), t.recorded(name)]).toEqual([false, false]);
  expect(t.db.query(`select coalesce(sum(size), 0) n from catboat_file where who = 1`).get()).toEqual({ n: 8 });
});

test("concurrent identical uploads share one reservation while distinct uploads count separately, and a waiter retries on failure", async () => {
  const same = new Uint8Array(8).fill(1);
  const other = new Uint8Array(8).fill(2);
  const sameName = `${sha(same)}.png`;
  const t = held((n) => n === sameName);
  const { routes, waitPuts } = trackPuts(files(t.s, t.store, { after: 1e15, unheld: 10, max: 10 }));
  const app = Bun.serve({ port: 0, routes });
  stops.push(() => app.stop(true));
  const identical = [put("a.png", same, undefined, app.url.origin), put("b.png", same, undefined, app.url.origin)];
  await t.until(1);
  const distinct = put("other.png", other, undefined, app.url.origin);
  await waitPuts(3);
  t.open();
  expect((await Promise.all(identical)).map((r) => r.status)).toEqual([201, 201]);
  expect((await distinct).status).toBe(413);
  expect(t.db.query(`select count(*) n from catboat_file where who = 1`).get()).toEqual({ n: 1 });

  // if the active upload fails to write, a concurrent identical upload loops and succeeds on its own retry
  const retryBytes = new Uint8Array(8).fill(5);
  const retryRaw = `${sha(retryBytes)}.png`;
  const retryName = `file:${retryRaw}`;
  let failFirst = true;
  const r = held((n) => n === retryRaw, {
    on: "write",
    failWrite: (n) => {
      if (n === retryRaw && failFirst) {
        failFirst = false;
        return true;
      }
      return false;
    },
  });
  const tracked2 = trackPuts(files(r.s, r.store, { after: 1e15, unheld: 10, max: 10 }));
  const app2 = Bun.serve({
    port: 0,
    routes: tracked2.routes,
    error: () => new Response("", { status: 500 }),
  });
  stops.push(() => app2.stop(true));
  const pair = [
    put("r1.png", retryBytes, undefined, app2.url.origin),
    put("r2.png", retryBytes, undefined, app2.url.origin),
  ];
  await r.until(1);
  await tracked2.waitPuts(2);
  r.open();
  expect((await Promise.all(pair)).map((res) => res.status).sort()).toEqual([201, 500]);
  expect([await r.there(retryRaw), r.recorded(retryName)]).toEqual([true, true]);
});

test("review 055 finding 6: explicit guest: false on files() overrides s.guest() inheritance", async () => {
  const g = new Database(":memory:");
  g.run(`create table box (id integer primary key, file, token)`);
  members(
    g,
    `create view doc_box (who, doc, kind, key, fields) as
       select 'guest/' || id, 'box', 'a-box', id, json_object('file', file) from box;
     create view link (token, who, agent) as
       select token, who, agent from member_links
       union all
       select token, 'guest/' || id, 0 from box where token is not null;`,
    { root: "root-tok" },
  );
  const cs = catboat(g);
  const fstore = folder(`${dir}/guest-opt`);
  // Register a guest page so cs.guest() becomes true
  cs.page("/guest", () => new Response("<catboat-doc guest></catboat-doc>"), { guest: true });
  expect(cs.guest()).toBe(true);
  const inherited = Bun.serve({ port: 0, routes: files(cs, fstore, { after: 1e15 }), websocket: cs.websocket });
  const optedOut = Bun.serve({
    port: 0,
    routes: files(cs, fstore, { guest: false, after: 1e15 }),
    websocket: cs.websocket,
  });
  const forcedOn = Bun.serve({
    port: 0,
    routes: files(cs, fstore, { guest: true, after: 1e15 }),
    websocket: cs.websocket,
  });
  stops.push(async () => {
    await inherited.stop(true);
    await optedOut.stop(true);
    await forcedOn.stop(true);
  });
  // Root uploads a file; only guest/1 (not root!) sees doc_box
  const up = await fetch(`${inherited.url.origin}/file/g.png`, {
    method: "PUT",
    headers: { cookie: "link=root-tok" },
    body: new Uint8Array([137, 80, 78, 71]),
  });
  expect(up.status).toBe(201);
  const fname = await up.text();
  g.run(`insert into box (id, file, token) values (1, ?, 'guest-tok')`, [fname]);
  // Sending BOTH root cookie (cannot read box) and ?link=guest-tok (can read box):
  // inherited (omitted) and guest: true honor ?link=guest-tok (200); guest: false ignores ?link= and uses cookie (404)
  const req = (srv: typeof inherited) =>
    fetch(`${srv.url.origin}/file/${fname}?doc=box&link=guest-tok`, { headers: { cookie: "link=root-tok" } });
  expect([(await req(inherited)).status, (await req(forcedOn)).status, (await req(optedOut)).status]).toEqual([
    200, 200, 404,
  ]);
  g.close();
});
