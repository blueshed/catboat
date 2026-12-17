// The same lists, by a link and by a provider that can stop recognising one browser at a time.
import { Database } from "bun:sqlite";
import { afterEach, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { ANYONE, catboat, type Who } from "catboat";
import { door } from "catboat/door";
import { files, folder } from "catboat/files";
import { members } from "catboat/members";

import sql from "../../examples/lists/lists.sql" with { type: "text" };

const stops: (() => void)[] = [];
afterEach(() => {
  for (const stop of stops.splice(0)) stop();
});

function start(links = false) {
  const db = new Database(":memory:");
  members(db, sql, { root: "first", secret: "a key" });
  db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1);
    insert into member_link (token, who, label) values (seal('second'), 2, null), (seal('helper'), 2, 'Helper');
    insert into list (id, name, maker) values (1, 'Shared', 1), (2, 'Private', 1);
    insert into share (list, member) values (1, 2)`);
  const accepted = new Map<string, Who | Error>([
    ["desk", 2],
    ["phone", 2],
  ]);
  const provider = (session: string) => {
    const me = accepted.get(session);
    if (me instanceof Error) throw me;
    return me ?? null;
  };
  const s = links ? catboat(db) : catboat(db, undefined, provider);
  const dir = `${tmpdir()}/catboat-provider-${crypto.randomUUID()}`;
  const shell = () => new Response('<catboat-doc doc="lists"></catboat-doc>');
  const server = Bun.serve({
    port: 0,
    routes: {
      ...s.routes,
      ...s.page("/", shell),
      ...s.page("/carry", shell, { carried: true }),
      ...files(s, folder(dir), { carried: true }),
      "/mcp/:link": door(s),
    },
    websocket: s.websocket,
  });
  stops.push(() => {
    server.stop(true);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  const headers = (session: string) => ({ cookie: `link=${session}` });
  const visit = (session: string, path = "/", options: RequestInit = {}) =>
    fetch(new URL(path, server.url), { headers: headers(session), redirect: "manual", ...options });

  // Read in wire order, including the close, so a last unwanted message fails the test.
  async function page(session: string, path = "/live") {
    const ws = new WebSocket(`ws://localhost:${server.port}${path}`, {
      // @ts-expect-error Bun's WebSocket takes headers
      headers: headers(session),
    });
    const heard: any[] = [];
    let wake: () => void;
    function hear(message: unknown) {
      heard.push(message);
      wake?.();
    }
    ws.onmessage = (e) => hear(JSON.parse(e.data));
    ws.onclose = (e) => hear({ closed: e.code });
    await new Promise((resolve) => (ws.onopen = resolve));
    return async (message?: object) => {
      if (message) ws.send(JSON.stringify(message));
      if (!heard.length) await new Promise<void>((resolve) => (wake = resolve));
      return heard.shift();
    };
  }
  return { s, accepted, visit, page };
}

const add = { doc: "list/1", kind: "an-item", fields: { text: "milk" } };
const rename = { doc: "list/1", kind: "the-list", key: 1, fields: { name: "Food" } };
const shut = { closed: 4401 };

function errors() {
  const logged = spyOn(console, "error").mockImplementation(() => {});
  stops.push(() => logged.mockRestore());
  return logged;
}

test("the same member by link and by provider sees the same lists and writes by the same rules", async () => {
  async function tryAs(links: boolean, session: string) {
    const { visit, page } = start(links);
    const html = await (await visit(session)).text();
    const next = await page(session);
    const opened = await next({ open: "list/1" });
    const added = await next(add);
    const refused = await next(rename);
    return { html, opened, added, refused };
  }
  const byLink = await tryAs(true, "second");
  expect(byLink.html).toContain("Shared");
  expect(byLink.html).not.toContain("Private");
  expect(byLink.added.fields.text).toBe("milk");
  expect(byLink.refused.no).toBe("only its maker names a list");
  expect(await tryAs(false, "desk")).toEqual(byLink);
});

test("a refused browser gets no data even with a real link, and the door still asks for an agent's link", async () => {
  const { s, accepted, visit, page } = start();
  accepted.set("public", ANYONE);
  expect(s.who("public")).toBeNull();
  expect((await visit("second", "/in/second")).status).toBe(401);
  expect(await (await visit("second")).text()).not.toContain("rev=");
  expect(await (await visit("desk", "/carry?link=second")).text()).not.toContain("rev=");
  expect(await (await page("second"))()).toEqual(shut);
  expect(await (await page("desk", "/_live/carry?link=second"))()).toEqual(shut);
  const ping = (link: string) => visit("desk", `/mcp/${link}`, { method: "POST", body: '{"id":1,"method":"ping"}' });
  expect((await ping("helper")).status).toBe(200);
  expect((await ping("desk")).status).toBe(401);
});

test("the provider is asked when keeping a file and each time it is read", async () => {
  const { s, accepted, visit } = start();
  const put = { method: "PUT", body: "recipe" };
  expect((await visit("second", "/file/milk.txt", put)).status).toBe(401);
  const kept = await visit("desk", "/file/milk.txt", put);
  expect(kept.status).toBe(201);
  const file = await kept.text();
  s.write(2, { ...add, fields: { ...add.fields, file } });
  const path = `/file/${file.slice(5)}?doc=list/1`;
  expect(await (await visit("desk", path)).text()).toBe("recipe");
  accepted.delete("desk");
  expect((await visit("desk", path)).status).toBe(401);
  expect((await visit("phone", path + "&link=second")).status).toBe(401);
});

test("a message from a browser the provider has stopped accepting writes nothing", async () => {
  const { s, accepted, page } = start();
  const next = await page("desk");
  const before = await next({ open: "list/1" });
  accepted.delete("desk");
  expect(await next(add)).toEqual(shut);
  expect(s.read(2, "list/1")).toEqual(before.things);
});

test("a provider error gives a browser no link or filled docs and leaves the door alone", async () => {
  const { s, accepted, visit, page } = start();
  const logged = errors();
  accepted.set("", 2);
  expect(s.who("")).toBeNull();
  accepted.set("second", new Error("could not check second"));
  accepted.set("helper", new Error("must not check helper"));
  expect((await visit("second", "/in/second")).status).toBe(401);
  const home = await visit("second");
  expect(home.status).toBe(200);
  expect(await home.text()).not.toContain("rev=");
  expect(await (await page("second"))()).toEqual(shut);
  expect((await visit("second", "/mcp/helper", { method: "POST", body: '{"id":1,"method":"ping"}' })).status).toBe(200);
  expect(logged.mock.calls).toEqual(Array(3).fill(["the browser sign-in provider failed"]));
});

test("a provider error at a message closes the page without writing", async () => {
  const { s, accepted, page } = start();
  const logged = errors();
  const desk = await page("desk");
  const before = await desk({ open: "list/1" });
  accepted.set("desk", new Error("could not check desk"));
  expect(await desk({ ...add, mark: 1 })).toEqual(shut);
  expect(s.read(2, "list/1")).toEqual(before.things);
  expect(logged.mock.calls).toEqual([["the browser sign-in provider failed"]]);
});

for (const failed of ["desk", "phone"]) {
  test(`a provider error for the ${failed} after a kept write closes only that page and never refuses the write`, async () => {
    const { s, accepted, page } = start();
    const logged = errors();
    const desk = await page("desk");
    const phone = await page("phone");
    await desk({ open: "list/1" });
    await phone({ open: "list/1" });
    s.recorded(() => () => void accepted.set(failed, new Error(`could not check ${failed}`)));
    const first = await desk({ ...add, mark: 1 });
    expect(s.db.query("select text from item").values()).toEqual([["milk"]]);
    if (failed === "desk") {
      expect(first).toEqual(shut);
      expect((await phone()).fields.text).toBe("milk");
    } else {
      expect(first.fields.text).toBe("milk");
      expect(await desk()).toEqual({ doc: "list/1", done: 1 });
      expect(await phone()).toEqual(shut);
    }
    expect(logged.mock.calls).toEqual([["the browser sign-in provider failed"]]);
  });
}

for (const who of [1, "2"]) {
  test(`an open page closes when the provider changes its answer from 2 to ${JSON.stringify(who)}`, async () => {
    const { accepted, page } = start();
    const next = await page("desk");
    await next({ open: "list/1" });
    accepted.set("desk", who);
    expect(await next({ open: "list/2" })).toEqual(shut);
  });
}

test("one page is closed before the change that another page of the same member hears", async () => {
  const { accepted, page } = start();
  const desk = await page("desk");
  const phone = await page("phone");
  await desk({ open: "list/1" });
  await phone({ open: "list/1" });
  accepted.delete("desk");
  expect((await phone(add)).fields.text).toBe("milk");
  expect(await desk()).toEqual(shut);
});

test("a writer the provider stops accepting during the write is never let back in by their link", async () => {
  const { s, accepted, page } = start();
  const next = await page("desk");
  await next({ open: "list/1" });
  s.recorded(() => () => void accepted.delete("desk"));
  expect(await next({ ...add, mark: 1 })).toEqual(shut);
});

for (const join of [false, true]) {
  const when = join ? "as another page opens the doc" : "on the next turn";
  test(`a page is checked again before a delayed change is told ${when}`, async () => {
    const { s, accepted, page } = start();
    const next = await page("desk");
    await next({ open: "list/1" });
    for (let who = 3; who <= 40; who++) s.open(who, "list/1");
    s.write(1, add);
    expect(s.behind()).toBe(39);
    accepted.delete("desk");
    if (join) s.open(2, "list/1");
    expect(await next()).toEqual(shut);
  });
}

test("a person's link that expires before delayed delivery closes the page before it hears the change", async () => {
  const { s, page } = start(true);
  const next = await page("second");
  await next({ open: "list/1" });
  for (let who = 3; who <= 40; who++) s.open(who, "list/1");
  s.write(1, add);
  expect(s.behind()).toBe(39);
  s.db.run("update member_link set until = '2000-01-01T00:00:00Z' where who = 2 and label is null");
  expect(await next()).toEqual(shut);
});

test("a page whose link is gone closes even when what it sends isn't a message", async () => {
  const { s, page } = start(true);
  const next = await page("second");
  s.db.run("delete from member_link where who = 2 and label is null");
  expect(await next([])).toEqual(shut);
});
