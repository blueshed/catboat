import { Database } from "bun:sqlite";
// Carried links (`?link=…`) are opt-in per page (`s.page(path, html, { carried: true })`):
// a normal page ignores `?link=` and uses the browser's cookie alone; a carried page fills and opens its own
// socket for `?link=` alone, never falling back to the cookie, and serves with `referrer-policy: no-referrer`.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { lightsail } from "lightsail";
import type { LightsailDoc } from "lightsail/doc";
import { files, folder } from "lightsail/files";
import { members } from "lightsail/members";

import sql from "../../examples/lists/lists.sql" with { type: "text" };
import { browser, enter, leave, states, until } from "../dom.ts";

const db = new Database(":memory:");
db.run(`pragma foreign_keys = on`);
members(db, sql, { secret: "a key", root: "foo" });
db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1)`);
db.run(`insert into member_link (token, who) values (seal('sam-token'), 2)`);
db.run(`insert into list (id, name, maker) values (1, 'Root list', 1), (2, 'Sam list', 2)`);
const s = lightsail(db, "a key");
const dir = `${tmpdir()}/lightsail-carried-${process.pid}`;
const shell = () =>
  new Response(`<lightsail-doc id="lists" doc="lists"></lightsail-doc>`, {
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
  expect(JSON.parse(firstMsg).fields.name).toBe("Root list");

  // Carried page (`/carry`): fills for ?link= alone, stamps `carried`, sends no-referrer, ignores cookie
  const res = await fetch(`${at}/carry?link=sam-token`, { headers: { cookie: "link=foo" } });
  expect(res.headers.get("referrer-policy")).toBe("no-referrer");
  expect(res.headers.get("set-cookie")).toBeNull();
  const html = await res.text();
  expect(html).toContain(`name="Sam list"`);
  expect(html).not.toContain(`name="Root list"`);
  expect(html).toContain(`carried=""`);

  // Bad or missing link on carried page never falls back to cookie `foo`
  for (const path of ["/carry?link=nope", "/carry"]) {
    const badRes = await fetch(`${at}${path}`, { headers: { cookie: "link=foo" } });
    expect(badRes.headers.get("referrer-policy")).toBe("no-referrer");
    const badHtml = await badRes.text();
    expect(badHtml).not.toContain("<a-list");
    expect(badHtml).toContain(`carried=""`);
  }
  for (const wsPath of ["/_live/carry?link=nope", "/_live/carry"]) {
    const ws = new WebSocket(`ws://localhost:${server.port}${wsPath}`, {
      // @ts-expect-error Bun’s WebSocket takes headers
      headers: { cookie: "link=foo" },
    });
    const closed = await new Promise<{ code: number; reason: string }>(
      (done) => (ws.onclose = (e) => done({ code: e.code, reason: e.reason })),
    );
    expect(closed).toEqual({ code: 4401, reason: "That link opens nothing." });
  }

  // Carried root route (`/` with carried: true) mounts `/_live` alongside `/live`
  const rootRes = await fetch(`http://localhost:${rootCarried.port}/?link=sam-token`, {
    headers: { cookie: "link=foo" },
  });
  expect(await rootRes.text()).toContain(`name="Sam list"`);

  // Through <lightsail-doc carried> in happy-dom: dials `/_live/carry?link=sam-token` even when browser cookie is `foo`
  browser.link = "foo";
  enter(`${at}/carry?link=sam-token`);
  document.body.innerHTML = `<lightsail-doc id="lists" doc="lists" carried></lightsail-doc>`;
  await import("lightsail/doc");
  await until(() => document.querySelector("#lists > a-list"), "Sam's list via carried link");
  expect(document.querySelector("#lists > a-list")!.getAttribute("name")).toBe("Sam list");
  expect([...states.get(document.querySelector("#lists")!)!]).toEqual(["in"]);

  // its files go by the link it carries too: kept as Sam, and read from an address that says so
  const lists = document.querySelector<LightsailDoc>("#lists")!;
  browser.link = "";
  const name = await lists.keep(new File(["a note"], "note.txt"));
  expect(name).toMatch(/^file:[0-9a-f]{64}\.txt$/);
  expect(lists.href(name!)).toBe(`/file/${name!.slice(5)}?doc=lists&link=sam-token`);
  // and a doc a web component puts in the page later, without saying so itself, carries it as the page does
  const later = document.createElement("lightsail-doc") as LightsailDoc;
  later.setAttribute("doc", "lists");
  document.body.append(later);
  expect(later.href(name!)).toBe(`/file/${name!.slice(5)}?doc=lists&link=sam-token`);
  later.remove();
});
