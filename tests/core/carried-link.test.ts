import { Database } from "bun:sqlite";
// Carried links (`?link=…`) are opt-in per page (`s.page(path, html, { carried: true })`):
// a normal page ignores `?link=` and uses the browser's cookie alone; a carried page fills and opens its own
// socket for `?link=` first and the cookie with none, and serves with `referrer-policy: no-referrer`.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { catboat } from "catboat";
import type { CatboatDoc } from "catboat/doc";
import { files, fileTables, folder } from "catboat/files";
import { members } from "catboat/members";

import sql from "../../examples/lists/lists.sql" with { type: "text" };
import tables from "../../examples/lists/lists.tables.sql" with { type: "text" };
import { browser, enter, leave, states, until } from "../dom.ts";

const db = new Database(":memory:");
db.run(`pragma foreign_keys = on`);
fileTables(db);
db.run(tables);
members(db, sql, { secret: "a key", root: "foo" });
db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1)`);
db.run(`insert into catboat_link (token, member) values (encrypt('sam-token'), 2)`);
db.run(`insert into list (id, name, maker) values (1, 'Root list', 1), (2, 'Sam list', 2)`);
const s = catboat(db, "a key");
const dir = `${tmpdir()}/catboat-carried-${process.pid}`;
const shell = () =>
  new Response(`<catboat-doc id="lists" doc="lists"></catboat-doc><catboat-doc id="later"></catboat-doc>`, {
    headers: { "content-type": "text/html; charset=utf-8" },
  });
const server = Bun.serve({
  port: 0,
  routes: {
    ...s.page("/", shell, { fresh: true }),
    ...s.page("/carry", shell, { fresh: true, carried: true }),
    ...s.routes,
    ...files(s, folder(dir), { carried: true }),
  },
  websocket: s.websocket,
});
const rootCarried = Bun.serve({
  port: 0,
  routes: {
    ...s.page("/", shell, { carried: true }),
    ...s.routes,
  },
  websocket: s.websocket,
});
const at = `http://localhost:${server.port}`;

beforeAll(() => {});
afterAll(async () => {
  await leave();
  server.stop(true);
  rootCarried.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

test("a page whose shell isn't given once asks for it again, and doesn't keep it failed (review 024)", async () => {
  let asked = 0;
  const once = () => (asked++ ? shell() : new Response("a build half done", { status: 503 }));
  const flaky = Bun.serve({ port: 0, routes: { ...s.page("/", once), ...s.routes }, websocket: s.websocket });
  try {
    const open = () => fetch(`http://localhost:${flaky.port}/`, { headers: { cookie: "link=foo" } });
    const failed = await open();
    expect([failed.status, await failed.text()]).toEqual([503, "/_shell isn't given: 503"]);
    const page = await open();
    expect([page.status, asked]).toEqual([200, 2]);
    expect(await page.text()).toContain(`name="Root list"`);
    await open();
    expect(asked).toBe(2);
  } finally {
    flaky.stop(true);
  }
});

test("a normal page ignores ?link=, while a carried page uses ?link= alone with no-referrer", async () => {
  // Normal page (`/`): ignores ?link=sam-token in both SSR and /live, sticking to cookie `foo`
  const normal = await fetch(`${at}/?link=sam-token`, { headers: { cookie: "link=foo" } });
  expect(normal.headers.get("referrer-policy")).toBeNull();
  const normalHtml = await normal.text();
  expect(normalHtml).toContain(`name="Root list"`);
  expect(normalHtml).not.toContain(`name="Sam list"`);
  expect(normalHtml).not.toContain("carried");

  const normalWs = new WebSocket(`ws://localhost:${server.port}/live?link=sam-token`, {
    // @ts-expect-error Bun’s WebSocket takes headers
    headers: { cookie: "link=foo" },
  });
  const firstMsg = await new Promise<string>((done) => {
    normalWs.onopen = () => normalWs.send(JSON.stringify({ open: "lists" }));
    normalWs.onmessage = (e) => done(String(e.data));
  });
  normalWs.close();
  expect(JSON.parse(firstMsg).things[0].fields.name).toBe("Root list");

  // Carried page (`/carry`): fills for ?link= alone, stamps `carried`, sends no-referrer, ignores cookie
  const res = await fetch(`${at}/carry?link=sam-token`, { headers: { cookie: "link=foo" } });
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("set-cookie")).toBeNull();
  const html = await res.text();
  expect(html).toContain(`name="Sam list"`);
  expect(html).not.toContain(`name="Root list"`);
  expect(html).toContain(`carried=""`);
  // even a <catboat-doc> without an initial `doc` attribute gets `carried` on a carried page (todo 179)
  expect(html).toContain(`<catboat-doc id="later" carried="">`);

  // A link in the address that opens nothing opens nothing, whatever the cookie
  const badRes = await fetch(`${at}/carry?link=nope`, { headers: { cookie: "link=foo" } });
  expect(badRes.headers.get("referrer-policy")).toBe("no-referrer");
  const badHtml = await badRes.text();
  expect(badHtml).not.toContain("<a-list");
  expect(badHtml).toContain(`carried=""`);
  const closed = (path: string, headers: Record<string, string>) => {
    // @ts-expect-error Bun’s WebSocket takes headers
    const ws = new WebSocket(`ws://localhost:${server.port}${path}`, { headers });
    return new Promise<{ code: number; reason: string }>(
      (done) => (ws.onclose = (e) => done({ code: e.code, reason: e.reason })),
    );
  };
  expect(await closed("/_live/carry?link=nope", { cookie: "link=foo" })).toEqual({
    code: 4401,
    reason: "That link opens nothing.",
  });
  expect(await closed("/_live/carry", {})).toEqual({ code: 4401, reason: "You need your link to come in." });

  // With none in the address, a carried page is the cookie's, as `/` is
  const plain = await (await fetch(`${at}/carry`, { headers: { cookie: "link=foo" } })).text();
  expect(plain).toContain(`name="Root list"`);
  expect(plain).toContain(`carried=""`);
  const plainWs = new WebSocket(`ws://localhost:${server.port}/_live/carry`, {
    // @ts-expect-error Bun’s WebSocket takes headers
    headers: { cookie: "link=foo" },
  });
  const plainFirst = await new Promise<string>((done) => {
    plainWs.onopen = () => plainWs.send(JSON.stringify({ open: "lists" }));
    plainWs.onmessage = (e) => done(String(e.data));
  });
  plainWs.close();
  expect(JSON.parse(plainFirst).things[0].fields.name).toBe("Root list");

  // Carried root route (`/` with carried: true) mounts `/_live` alongside `/live`
  const rootRes = await fetch(`http://localhost:${rootCarried.port}/?link=sam-token`, {
    headers: { cookie: "link=foo" },
  });
  expect(await rootRes.text()).toContain(`name="Sam list"`);

  // Through <catboat-doc carried> in happy-dom: dials `/_live/carry?link=sam-token` even when browser cookie is `foo`
  browser.link = "foo";
  enter(`${at}/carry?link=sam-token`);
  document.body.innerHTML = `<catboat-doc id="lists" doc="lists" carried></catboat-doc>`;
  await import("catboat/doc");
  await until(() => document.querySelector("#lists > a-list"), "Sam's list via carried link");
  expect(document.querySelector("#lists > a-list")!.getAttribute("name")).toBe("Sam list");
  expect([...states.get(document.querySelector("#lists")!)!]).toEqual(["in"]);

  // its files go by the link it carries too: kept as Sam, and read from an address that says so
  const lists = document.querySelector<CatboatDoc>("#lists")!;
  browser.link = "";
  const name = await lists.keep(new File(["a note"], "note.txt"));
  expect(name).toMatch(/^file:[0-9a-f]{64}\.txt$/);
  expect(lists.href(name!)).toBe(`/file/${name!}?doc=lists&link=sam-token`);
  // and a doc a web component puts in the page later, without saying so itself, carries it as the page does
  const later = document.createElement("catboat-doc") as CatboatDoc;
  later.setAttribute("doc", "lists");
  document.body.append(later);
  expect(later.href(name!)).toBe(`/file/${name!}?doc=lists&link=sam-token`);
  later.remove();
});
