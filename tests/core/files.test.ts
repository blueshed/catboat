// `lightsail/files`, against a real server: lists, whose items may hold a file. A file is kept by its content's
// name, and let out through a document that holds it, to whoever that document is said to. Kept in a folder,
// and in a bucket (a pretend one, spoken to by Bun's own S3).
import { afterAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { lightsail } from "lightsail";
import { files, folder } from "lightsail/files";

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
  // whoever the list is said to has its file; nobody else, and through no other document
  expect((await get(name, "?doc=list/1", "sams")).status).toBe(200);
  expect((await get(name, "?doc=list/1", "lukes")).status).toBe(404);
  expect((await get(name, "?doc=lists")).status).toBe(404);
  expect((await get(name, "")).status).toBe(404);
  // by a link carried in the address, as a page that carries its link asks
  expect((await fetch(`${at}/file/${name}?doc=list/1&link=sams`)).status).toBe(200);
  expect(await answer(fetch(`${at}/file/${name}?doc=list/1&link=nobodys`))).toEqual([401, "That link opens nothing."]);
  expect((await fetch(`${at}/file/${name}?doc=list/1`)).status).toBe(401);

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
