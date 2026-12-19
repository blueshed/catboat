// The same lists, by a link and by a provider that can stop recognising one browser at a time.
import { Database } from "bun:sqlite";
import { afterEach, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { ANYONE, catboat, type Provider, secure, type Who } from "catboat";
import { chosen } from "catboat/app";
import { files, fileTables, folder } from "catboat/files";
import { mcp } from "catboat/mcp";
import { members } from "catboat/members";
import { sessions } from "catboat/sign-in";

import sql from "../../examples/lists/lists.sql" with { type: "text" };
import tables from "../../examples/lists/lists.tables.sql" with { type: "text" };

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

function start(links = false, over: Partial<Provider> = {}) {
  const db = new Database(":memory:");
  fileTables(db);
  db.run(tables);
  members(db, sql, { root: "first", secret: "a key" });
  db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1);
    insert into catboat_link (token, member, label) values (encrypt('second'), 2, null), (encrypt('helper'), 2, 'Helper');
    insert into list (id, name, maker) values (1, 'Shared', 1), (2, 'Private', 1);
    insert into share (list, member) values (1, 2)`);
  const accepted = new Map<string, Who | Error>([
    ["desk", 2],
    ["phone", 2],
    ["broken", 2],
  ]);
  const outs: string[] = [];
  const asked: string[] = [];
  const provider: Provider = {
    cookie: "session",
    who(session) {
      asked.push(session);
      const me = accepted.get(session);
      if (me instanceof Error) throw me;
      return me ?? null;
    },
    out(session) {
      if (session === "broken") throw new Error("could not end broken");
      outs.push(session);
      accepted.delete(session);
    },
    routes: {
      // a stand-in for another's service, which takes a while to answer: signing in waits, a session's check never does
      "/sign-in/stand-in": async (req) => {
        await Bun.sleep(5);
        const session = `new-${crypto.randomUUID()}`;
        accepted.set(session, Number(new URL(req.url).searchParams.get("as")));
        req.cookies.set("session", session, { httpOnly: true, sameSite: "lax", secure: secure(req), path: "/" });
        return new Response(null, { status: 302, headers: { location: "/" } });
      },
      "/out": () => new Response("taken over"),
    },
  };
  const s = links ? catboat(db) : catboat(db, undefined, { ...provider, ...over });
  const dir = `${tmpdir()}/catboat-provider-${crypto.randomUUID()}`;
  const shell = () => new Response('<catboat-doc doc="lists"></catboat-doc>');
  const server = Bun.serve({
    port: 0,
    routes: {
      ...s.routes,
      ...s.page("/", shell),
      ...s.page("/carry", shell, { guest: true }),
      ...files(s, folder(dir)),
      "/mcp/:token": mcp(s),
    },
    websocket: s.websocket,
  });
  stops.push(async () => {
    await server.stop(true);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  // a browser with a session says it by the provider's own cookie, with a link by `link`; `null` is a browser with none
  const headers = (session: string | null): Record<string, string> =>
    session == null ? {} : { cookie: `${links ? "link" : "session"}=${session}` };
  const visit = (session: string | null, path = "/", options: RequestInit = {}) =>
    fetch(new URL(path, server.url), { headers: headers(session), redirect: "manual", ...options });

  // Read in wire order, including the close, so a last unwanted message fails the test.
  async function page(session: string | null, path = "/live") {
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
  return { s, accepted, outs, asked, visit, page };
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
  // no link signs a browser in; and nor does a session, in an address or at `/in`
  expect((await visit("second", "/in/second")).status).toBe(401);
  expect((await visit("desk", "/in/desk")).status).toBe(401);
  expect(await (await visit("second")).text()).not.toContain("rev=");
  expect(await (await visit(null, "/carry?link=second")).text()).not.toContain("rev=");
  expect(await (await visit(null, "/carry?link=desk")).text()).not.toContain("rev=");
  expect(await (await page("second"))()).toEqual(shut);
  expect(await (await page(null, "/_live/carry?link=desk"))()).toEqual(shut);
  const ping = (link: string) => visit("desk", `/mcp/${link}`, { method: "POST", body: '{"id":1,"method":"ping"}' });
  expect((await ping("helper")).status).toBe(200);
  expect((await ping("desk")).status).toBe(404);
});

test("the provider is asked when keeping a file and each time it is read", async () => {
  const { s, accepted, visit } = start();
  const put = { method: "PUT", body: "recipe" };
  expect((await visit("second", "/file/milk.txt", put)).status).toBe(401);
  const kept = await visit("desk", "/file/milk.txt", put);
  expect(kept.status).toBe(201);
  const file = await kept.text();
  s.write(2, { ...add, fields: { ...add.fields, file } });
  const path = `/file/${file}?doc=list/1`;
  expect(await (await visit("desk", path)).text()).toBe("recipe");
  accepted.delete("desk");
  expect((await visit("desk", path)).status).toBe(401);
  // what is in an address is no one's: a session there opens nothing, and a link there changes nothing
  accepted.set("desk", 2);
  expect((await visit(null, path + "&link=desk")).status).toBe(401);
  expect((await visit("phone", path + "&link=nobody")).status).toBe(200);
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
  const home = await visit("second");
  expect(home.status).toBe(200);
  expect(await home.text()).not.toContain("rev=");
  expect(await (await page("second"))()).toEqual(shut);
  expect((await visit("second", "/mcp/helper", { method: "POST", body: '{"id":1,"method":"ping"}' })).status).toBe(200);
  expect(logged.mock.calls).toEqual(Array(2).fill(["the browser sign-in provider failed"]));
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
  s.db.run("update catboat_link set until = '2000-01-01T00:00:00Z' where member = 2 and label is null");
  expect(await next()).toEqual(shut);
});

test("a page whose link is gone closes even when what it sends isn't a message", async () => {
  const { s, page } = start(true);
  const next = await page("second");
  s.db.run("delete from catboat_link where member = 2 and label is null");
  expect(await next([])).toEqual(shut);
});

test("someone signs in where the provider waits on others, and is then known by a session that waits on nothing", async () => {
  const { s, visit, page } = start();
  const signed = await visit(null, "/sign-in/stand-in?as=2");
  expect(signed.status).toBe(302);
  const cookie = signed.headers.getSetCookie()[0]!;
  expect(cookie).toContain("HttpOnly");
  const session = /^session=([^;]+)/.exec(cookie)![1]!;
  expect(s.who(session)).toBe(2);
  expect(await (await visit(session)).text()).toContain("Shared");
  expect((await (await page(session))({ open: "list/1" })).doc).toBe("list/1");
});

test("a provider's routes are added, and none takes over the library's own", async () => {
  const { visit } = start();
  const out = await visit("desk", "/out");
  expect(out.status).toBe(405);
  expect(await out.text()).not.toBe("taken over");
});

test("signing out ends the session, forgets its cookie, and closes its pages with nobody writing", async () => {
  const { accepted, outs, visit, page } = start();
  const desk = await page("desk");
  await desk({ open: "list/1" });
  const out = await visit("desk", "/out", { method: "POST" });
  expect(out.status).toBe(303);
  expect(out.headers.getSetCookie()[0]).toMatch(/^session=;/);
  expect(outs).toEqual(["desk"]);
  expect(accepted.has("desk")).toBe(false);
  expect(await desk()).toEqual(shut);
});

test("signing out with no session ends nothing", async () => {
  const { outs, visit } = start();
  expect((await visit(null, "/out", { method: "POST" })).status).toBe(303);
  expect(outs).toEqual([]);
});

test("a provider that fails ending a session still forgets the browser's cookie, and says so without its words", async () => {
  const { accepted, visit, page } = start();
  const logged = errors();
  const broken = await page("broken");
  await broken({ open: "list/1" });
  const out = await visit("broken", "/out", { method: "POST" });
  expect(out.status).toBe(303);
  expect(out.headers.getSetCookie()[0]).toMatch(/^session=;/);
  expect(logged.mock.calls).toEqual([["the browser sign-in provider failed"]]);
  // its pages are closed though the session didn't end
  expect(accepted.has("broken")).toBe(true);
  expect(await broken()).toEqual(shut);
});

test("signing out closes that session's pages with no out of the provider's, and the member's others stay", async () => {
  const { visit, page } = start(false, { out: undefined });
  const desk = await page("desk");
  const phone = await page("phone");
  await desk({ open: "list/1" });
  await phone({ open: "list/1" });
  expect((await visit("desk", "/out", { method: "POST" })).status).toBe(303);
  expect(await desk()).toEqual(shut);
  expect((await phone(add)).fields.text).toBe("milk");
});

test("a provider's out may wait, and signing out is answered once it has, closing a page opened meanwhile", async () => {
  const ended: string[] = [];
  let end: (() => void) | undefined;
  const { visit, page } = start(false, {
    out: (session) => new Promise<void>((done) => (end = () => (ended.push(session), done()))),
  });
  const desk = await page("desk");
  await desk({ open: "list/1" });
  const out = visit("desk", "/out", { method: "POST" });
  while (!end) await Bun.sleep(1);
  const late = await page("desk");
  end();
  expect((await out).status).toBe(303);
  expect(ended).toEqual(["desk"]);
  expect(await desk()).toEqual(shut);
  expect(await late()).toEqual(shut);
});

test("signing out by a cookie that is nobody's ends nothing, closes nothing and checks no other page", async () => {
  const { asked, outs, visit, page } = start();
  const desk = await page("desk");
  await desk({ open: "list/1" });
  asked.length = 0;
  expect((await visit("nobody", "/out", { method: "POST" })).status).toBe(303);
  expect(asked).toEqual(["nobody"]);
  expect(outs).toEqual([]);
  expect((await desk(add)).fields.text).toBe("milk");
});

test("a provider's cookie no browser keeps stops the start", () => {
  for (const cookie of ["", "a b", "a;b"])
    expect(() => catboat(new Database(":memory:"), undefined, { cookie, who: () => null })).toThrow();
});

test("a request is secure by its own https, or by the proxy's, which can't take it away", () => {
  const made = (url: string, proto?: string) =>
    secure(new Request(url, { headers: proto == null ? {} : { "x-forwarded-proto": proto } }));
  expect(made("https://here/", "http")).toBe(true);
  expect(made("http://here/", "HTTPS")).toBe(true);
  expect(made("http://here/", "https,http")).toBe(true);
  expect(made("http://here/")).toBe(false);
  expect(made("http://here/", "http")).toBe(false);
});

test("AUTH=./examples/auth/dev.ts runs as a SignIn plugin end-to-end (todo 285)", async () => {
  const db = new Database(":memory:");
  db.run(tables);
  members(db, sql, { root: "first", secret: "a key" });
  const signIn = chosen("./examples/auth/dev.ts", {})!;
  const provider = sessions(db, signIn);
  const s = catboat(db, undefined, provider);
  const app = Bun.serve({ port: 0, routes: { ...s.routes, ...(provider.routes ?? {}) }, websocket: s.websocket });
  stops.push(() => app.stop(true));
  const at = `http://localhost:${app.port}`;

  const formRes = await fetch(`${at}/sign-in`);
  expect([formRes.status, await formRes.text()]).toEqual([200, expect.stringContaining('name="subject"')]);

  // cross-origin POST refused; blank / non-string subject refused by signedIn
  const blank = new FormData();
  blank.set("subject", "   ");
  expect(
    (await fetch(`${at}/sign-in`, { method: "POST", headers: { origin: "https://evil.example" }, body: blank })).status,
  ).toBe(403);
  expect((await fetch(`${at}/sign-in`, { method: "POST", body: blank })).status).toBe(403);
  const fileOnly = new FormData();
  fileOnly.set("subject", new File(["x"], "x.txt", { type: "text/plain" }));
  expect((await fetch(`${at}/sign-in`, { method: "POST", body: fileOnly })).status).toBe(403);

  // invite cookie + valid POST binds the account and starts a session
  const invite = await fetch(`${at}/in/first`, { redirect: "manual" });
  const invitedCookie = invite.headers
    .getSetCookie()
    .find((c) => c.startsWith("invited="))!
    .split(";")[0]!;
  const body = new FormData();
  body.set("subject", "alice");
  const post = await fetch(`${at}/sign-in`, {
    method: "POST",
    headers: { cookie: invitedCookie },
    body,
    redirect: "manual",
  });
  expect(post.status).toBe(302);
  const session = post.headers
    .getSetCookie()
    .find((c) => c.startsWith("session="))!
    .split(";")[0]!
    .slice(8);
  expect(provider.who(session)).toBe(1);
});
