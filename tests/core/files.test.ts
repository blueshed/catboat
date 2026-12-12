// `lightsail/files`, against a real server: lists, whose items may hold a file. A file is kept by its content's
// name, and let out through a doc that holds it, to whoever that doc is said to. Kept in a folder,
// and in a bucket (a pretend one, spoken to by Bun's own S3).
import { Database } from "bun:sqlite";
import { afterAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { lightsail } from "lightsail";
import { door } from "lightsail/door";
import { files, folder, paths } from "lightsail/files";
import { members } from "lightsail/members";

import { lists } from "../../examples/lists/server.ts";

const dir = `${tmpdir()}/lightsail-files-${process.pid}`;
const { db, server } = lists(":memory:", 0, "foo", "a key", folder(dir));
// Sam, with whom the list is shared, and Luke, with whom it isn't
db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1), (3, 'Luke', 1)`);
db.run(`insert into member_link (token, who) values (seal('sams'), 2), (seal('lukes'), 3)`);
db.run(`insert into list (id, name, maker) values (1, 'Food', 1)`);
db.run(`insert into share (list, member) values (1, 2)`);
const at = server.url.origin;
const stops = [() => server.stop(true), () => rmSync(dir, { recursive: true, force: true })];
afterAll(() => stops.forEach((stop) => stop()));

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
  const name = `${sha(picture)}.png`;
  expect(await answer(kept)).toEqual([201, `file:${name}`]);
  expect(await Bun.file(`${dir}/${name}`).bytes()).toEqual(picture);
  // sent again, it is kept once, and named the same
  expect(await answer(put("another.png", picture))).toEqual([201, `file:${name}`]);

  // held by nothing, it isn't let out: not there, and not yours, are the one answer
  expect(await answer(get(name, "?doc=list/1"))).toEqual([404, "there is no such file"]);
  db.run(`insert into item (list, text, file) values (1, 'milk', ?)`, [`file:${name}`]);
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
  // where it was asked from is nobody else's to learn
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  // a link in the address is taken only where an app says its pages carry one: lists' don't
  expect((await fetch(`${at}/file/${name}?doc=list/1&link=sams`)).status).toBe(401);
  expect((await fetch(`${at}/file/${name}?doc=list/1`)).status).toBe(401);
  const carrying = Bun.serve({
    port: 0,
    routes: { ...files(lightsail(db), folder(dir), { carried: true }) },
  });
  stops.push(() => carrying.stop(true));
  const by = (link: string) => fetch(`${carrying.url.origin}/file/${name}?doc=list/1&link=${link}`);
  expect((await by("sams")).status).toBe(200);
  expect(await answer(by("nobodys"))).toEqual([401, "That link opens nothing."]);

  // a name that is no file's, and a file its store has lost
  expect((await get("../lists.sqlite", "?doc=list/1")).status).toBe(404);
  expect((await get(`${"0".repeat(64)}.png`, "?doc=list/1")).status).toBe(404);
  rmSync(`${dir}/${name}`);
  expect((await get(name, "?doc=list/1")).status).toBe(404);
});

test("what isn't a picture or a sound is taken down, not shown; and a file with no kind is kept as one", async () => {
  const words = new TextEncoder().encode("<script>alert(1)</script>");
  const kept = await (await put("notes", words)).text();
  expect(kept).toBe(`file:${sha(words)}.bin`);
  const page = await (await put("page.html", words)).text();
  db.run(`insert into item (list, text, file) values (1, 'notes', ?), (1, 'a page', ?)`, [kept, page]);
  for (const [name, type] of [
    [kept.slice(5), "application/octet-stream"],
    [page.slice(5), "text/html;charset=utf-8"],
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
  expect([gone.status, gone.headers.get("allow")]).toEqual([405, "GET, PUT"]);

  // an app says how big: here, four bytes
  const s = lightsail(db, "a key");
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
  const s = lightsail(db, "a key");
  const app = Bun.serve({ port: 0, routes: { ...files(s, store) } });
  stops.push(() => (app.stop(true), s3.stop(true)));

  const bytes = new Uint8Array([71, 73, 70, 56, 9]);
  const name = `${sha(bytes)}.gif`;
  expect(await answer(put("a.gif", bytes, undefined, app.url.origin))).toEqual([201, `file:${name}`]);
  expect(bucket.get(`/files/${name}`)).toEqual({ bytes, type: "image/gif" });
  db.run(`insert into item (list, text, file) values (1, 'a gif', ?)`, [`file:${name}`]);
  const res = await fetch(`${app.url.origin}/file/${name}?doc=list/1`, { headers: { cookie: "link=sams" } });
  expect([res.status, res.headers.get("content-type"), await res.bytes()]).toEqual([200, "image/gif", bytes]);
});

test("an agent keeps a file and reads one by a path the door gives: for a while, and without its link", async () => {
  db.run(`insert into member_link (token, who, label) values (seal('sams-agent'), 2, 'claude')`);
  const ask = async (name: string, args = {}) => {
    const res = await fetch(`${at}/mcp/sams-agent`, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    const { result } = (await res.json()) as any;
    return result.isError ? { no: result.content[0].text } : JSON.parse(result.content[0].text);
  };
  // its link keeps no file: a link isn't put in another address
  expect((await fetch(`${at}/file/a.png?link=sams-agent`, { method: "PUT", body: picture })).status).toBe(401);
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
  const read = (doc: string) => fetch(path.read.replace("NAME", name.slice(5)).replace("DOC", doc));
  expect([(await read("list/1")).status, await (await read("list/1")).bytes()]).toEqual([200, label]);
  // it is the agent's member's reach, no more: not through a doc they don't have
  expect((await read("list/99")).status).toBe(404);
  // a pass is its agent's link's: ended, the pass opens nothing either, to read or to keep; again, it does (todo 41)
  db.run(`update member_link set until = '2000-01-01T00:00:00Z' where label = 'claude'`);
  expect((await read("list/1")).status).toBe(401);
  expect((await fetch(path.keep.replace("NAME", "label.png"), { method: "PUT", body: label })).status).toBe(401);
  db.run(`update member_link set until = null where label = 'claude'`);
  expect((await read("list/1")).status).toBe(200);
  // a pass nobody was given, or one past its time, opens nothing
  expect(
    (await fetch(path.keep.replace(/pass=.*/, "pass=" + "0".repeat(32)), { method: "PUT", body: label })).status,
  ).toBe(401);
  const s = lightsail(db, "a key");
  const late = Bun.serve({
    port: 0,
    routes: { ...files(s, folder(dir)), "/mcp/:link": door(s, "", paths(s, -1)) },
  });
  stops.push(() => late.stop(true));
  const old = (await (
    await fetch(`${late.url.origin}/mcp/sams-agent`, {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "file_path", arguments: {} },
      }),
    })
  ).json()) as any;
  const gone = JSON.parse(old.result.content[0].text);
  expect((await fetch(gone.keep, { method: "PUT", body: label })).status).toBe(401);
  // a door told of no files offers no such tool
  const bare = Bun.serve({ port: 0, routes: { "/mcp/:link": door(s) } });
  stops.push(() => bare.stop(true));
  const none = (await (
    await fetch(`${bare.url.origin}/mcp/sams-agent`, {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "file_path", arguments: {} },
      }),
    })
  ).json()) as any;
  expect(none.result.content[0].text).toBe("no tool called file_path");
});

test("a file nothing holds counts against who kept it, so far and no further, until a thing holds it", async () => {
  const s = lightsail(db, "a key");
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
  expect(db.query(`select who, size from kept_file where name = ?`).get(first.slice(5))).toEqual({ who: 1, size: 6 });
});

test("at a start, and each hour, a file nothing holds is swept a while after it was kept; one held stays", async () => {
  const loose = new Uint8Array([3, 3, 3]);
  const name = (await (await put("loose.png", loose)).text()).slice(5);
  const holding = db.query<{ file: string }, []>(`select file from item where file is not null`).all();
  // a file the store has lost is let go of too
  db.run(`insert into kept_file values ('${"0".repeat(64)}.png', 1, 1, 0, 0)`);
  // kept a moment ago, it is kept still at a start that sweeps what is a day old
  files(lightsail(db), folder(dir));
  await Bun.sleep(5);
  expect(await Bun.file(`${dir}/${name}`).exists()).toBe(true);
  // a start that sweeps all that no doc holds
  files(lightsail(db), folder(dir), { after: 0 });
  await Bun.sleep(5);
  expect(await Bun.file(`${dir}/${name}`).exists()).toBe(false);
  const kept = db.query<{ name: string }, []>(`select name from kept_file`).all();
  expect(kept.map((k) => `file:${k.name}`).sort()).toEqual([...new Set(holding.map((h) => h.file))].sort());
});

test("a file a view stops saying is swept only once it has been held by none for a while; held again, it stays (todo 109)", async () => {
  const name = (await (await put("held.png", new Uint8Array([4, 4]))).text()).slice(5);
  db.run(`insert into item (list, text, file) values (1, 'held', ?)`, [`file:${name}`]);
  // kept long ago, and held: a sweep finds it held
  db.run(`update kept_file set at = 0, unheld = 0 where name = ?`, [name]);
  const sweep = async () => (files(lightsail(db), folder(dir)), await Bun.sleep(5));
  const since = () =>
    db.query<{ unheld: number | null }, [string]>(`select unheld from kept_file where name = ?`).get(name);
  await sweep();
  expect(since()).toEqual({ unheld: null });
  // its view stops saying it: a sweep a day after it was kept finds it held by none, and keeps it a day more
  db.run(`update item set file = null where text = 'held'`);
  await sweep();
  expect(await Bun.file(`${dir}/${name}`).exists()).toBe(true);
  expect(since()!.unheld).toBeGreaterThan(0);
  // said again, it is held again, and its file is there
  db.run(`update item set file = ? where text = 'held'`, [`file:${name}`]);
  await sweep();
  expect([since(), await Bun.file(`${dir}/${name}`).exists()]).toEqual([{ unheld: null }, true]);
  db.run(`delete from item where text = 'held'`);
});

test("kept again while nothing holds it, a file is unheld from then; one the store failed to keep counts against nobody (review 023)", async () => {
  const bytes = new Uint8Array([5, 5]);
  const name = (await (await put("again.png", bytes)).text()).slice(5);
  const since = () => db.query<{ unheld: number }, [string]>(`select unheld from kept_file where name = ?`).get(name);
  db.run(`update kept_file set unheld = 0 where name = ?`, [name]);
  expect(await answer(put("again.png", bytes))).toEqual([201, `file:${name}`]);
  expect(since()!.unheld).toBeGreaterThan(0);

  const failing = {
    file: () => ({ exists: async () => false, write: () => Promise.reject(new Error("the bucket is down")) }),
  };
  const routes = files(lightsail(db, "a key"), failing as never, { after: 1e15 });
  const app = Bun.serve({ port: 0, routes, error: () => new Response("", { status: 500 }) });
  stops.push(() => app.stop(true));
  const lost = new Uint8Array([6, 6]);
  expect((await put("lost.png", lost, undefined, app.url.origin)).status).toBe(500);
  expect(db.query(`select 1 from kept_file where name = ?`).get(`${sha(lost)}.png`)).toBeNull();
});

test("a store from before a kept file said since when nothing holds it is brought forward (todo 109)", () => {
  const old = new Database(":memory:");
  old.run(`create table kept_file (name text primary key, who not null, size integer not null, at integer not null)`);
  old.run(`insert into kept_file values ('a.png', 1, 1, 0)`);
  members(old, "", { root: "foo" });
  files(lightsail(old), folder(dir), { after: 1e15 });
  expect(old.query(`select * from kept_file`).all()).toEqual([
    { name: "a.png", who: 1, size: 1, at: 0, unheld: expect.any(Number) },
  ]);
  old.close();
});

test("a sweep that fails is said, and the server goes on: tried again in an hour (review 021)", async () => {
  const error = spyOn(console, "error").mockImplementation(() => {});
  const name = `${"1".repeat(64)}.png`;
  db.run(`insert into kept_file values (?, 1, 1, 0, 0)`, [name]);
  const dropped = () => Promise.reject(new Error("the bucket dropped it"));
  files(
    lightsail(db),
    { file: () => ({ exists: dropped, write: dropped, stream: dropped, delete: dropped }) } as never,
    {
      after: 0,
    },
  );
  await Bun.sleep(5);
  expect(error).toHaveBeenCalledWith("sweeping the files failed, to be tried again:", expect.any(Error));
  error.mockRestore();
  db.run(`delete from kept_file where name = ?`, [name]);
});
