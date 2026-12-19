// Signing in with an account of another's, as a person does: their invitation opened, a stand-in for the other's
// service, and the session catboat signs; and what ends one. AUTH names the sign-in an app takes.
import { Database } from "bun:sqlite";
import { afterEach, expect, setSystemTime, spyOn, test } from "bun:test";

import { catboat } from "catboat";
import { app, chosen, database } from "catboat/app";
import { fileTables } from "catboat/files";
import { members } from "catboat/members";
import { sessions, type SignIn } from "catboat/sign-in";

import sql from "../../examples/lists/lists.sql" with { type: "text" };
import tables from "../../examples/lists/lists.tables.sql" with { type: "text" };
import { enter, leave } from "../dom.ts";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  setSystemTime();
  for (const stop of stops.splice(0)) await stop();
});

/** The stand-in for another's service: whoever `?as=` says, after a wait. */
const standIn: SignIn = {
  routes: (signedIn) => ({
    "/sign-in": async (req) => {
      await Bun.sleep(5);
      return signedIn(req, { issuer: "stand-in", subject: new URL(req.url).searchParams.get("as") ?? "" });
    },
  }),
};

function start() {
  // as an app opens its store: a row may not point at one that isn't there
  const db = database(":memory:");
  fileTables(db);
  db.run(tables);
  members(db, sql, { root: "first", secret: "a key" });
  db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1);
    insert into catboat_link (token, member, label) values (encrypt('second'), 2, null), (encrypt('helper'), 2, 'Helper');
    insert into list (id, name, maker) values (1, 'Shared', 1), (2, 'Private', 1);
    insert into share (list, member) values (1, 2)`);
  const provider = sessions(db, standIn);
  const s = catboat(db, "a key", provider);
  const server = Bun.serve({
    port: 0,
    routes: { ...s.page("/", () => new Response('<catboat-doc doc="lists"></catboat-doc>')), ...s.routes },
    websocket: s.websocket,
  });
  stops.push(async () => {
    await server.stop(true);
    db.close();
  });

  /** A browser: it keeps the cookies it is given, and sends them. */
  function browser() {
    const jar = new Map<string, string>();
    const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    async function go(path: string, init: RequestInit = {}) {
      const r = await fetch(new URL(path, server.url), { redirect: "manual", ...init, headers: { cookie: cookie() } });
      for (const set of r.headers.getSetCookie()) {
        const [name = "", value = ""] = set.split(";")[0]!.split("=");
        if (value) jar.set(name, value);
        else jar.delete(name);
      }
      return r;
    }
    /** A page's socket: what it hears, a message at a time, and its close. */
    async function page() {
      // @ts-expect-error Bun's WebSocket takes headers
      const ws = new WebSocket(`ws://localhost:${server.port}/live`, { headers: { cookie: cookie() } });
      const heard: any[] = [];
      let wake = () => {};
      ws.onmessage = (e) => (heard.push(JSON.parse(e.data)), wake());
      ws.onclose = (e) => (heard.push({ closed: e.code, reason: e.reason }), wake());
      await new Promise((resolve) => (ws.onopen = resolve));
      return async (message?: object) => {
        if (message) ws.send(JSON.stringify(message));
        if (!heard.length) await new Promise<void>((resolve) => (wake = resolve));
        return heard.shift();
      };
    }
    return { jar, go, page };
  }
  return { db, s, provider, browser };
}

const add = { doc: "list/1", kind: "an-item", fields: { text: "milk" } };

/** Sam's invitation opened, and Sam signed in by the stand-in's `sam`. */
async function samSignsIn(browser: ReturnType<ReturnType<typeof start>["browser"]>) {
  const invited = await browser.go("/in/second");
  expect(invited.status).toBe(302);
  expect(invited.headers.get("location")).toBe("/sign-in");
  const signed = await browser.go("/sign-in?as=sam");
  expect(signed.status).toBe(302);
  expect(signed.headers.get("location")).toBe("/");
  return signed;
}

test("an invitation opened, then a sign-in, makes the account the member's, and the session opens their page", async () => {
  const { browser } = start();
  const desk = browser();
  await samSignsIn(desk);
  expect([...desk.jar.keys()]).toEqual(["session"]);
  const html = await (await desk.go("/")).text();
  expect(html).toContain("Shared");
  expect(html).not.toContain("Private");
  const page = await desk.page();
  await page({ open: "list/1" });
  expect((await page(add)).fields.text).toBe("milk");
});

test("a sign-in that names no account binds nobody", async () => {
  const { db, browser } = start();
  const desk = browser();
  await desk.go("/in/second");
  expect((await desk.go("/sign-in?as=")).status).toBe(403);
  expect((await desk.go("/sign-in")).status).toBe(403);
  expect(db.query(`select * from catboat_account`).all()).toEqual([]);
});

test("a link past its end is no invitation", async () => {
  const { db, browser } = start();
  db.run(`update catboat_link set until = '2000-01-01T00:00:00Z' where token = encrypt('second')`);
  expect((await browser().go("/in/second")).status).toBe(401);
});

test("a new ROOT_TOKEN signs the first member out everywhere; the same one, at a restart, doesn't", async () => {
  const { db, provider, browser } = start();
  const desk = browser();
  await desk.go("/in/first");
  await desk.go("/sign-in?as=root");
  const session = desk.jar.get("session")!;
  members(db, sql, { root: "first", secret: "a key" });
  expect(provider.who(session)).toBe(1);
  members(db, sql, { root: "another", secret: "a key" });
  expect(provider.who(session)).toBeNull();
});

test("the same account signs in again on another browser with no invitation", async () => {
  const { browser } = start();
  await samSignsIn(browser());
  const phone = browser();
  expect((await phone.go("/sign-in?as=sam")).status).toBe(302);
  expect(await (await phone.go("/")).text()).toContain("Shared");
});

test("an account nobody invited is refused, and an invitation opens once", async () => {
  const { db, browser } = start();
  const other = browser();
  // two browsers open Sam's invitation; the first to sign in has it
  await other.go("/in/second");
  await samSignsIn(browser());
  expect((await other.go("/sign-in?as=eve")).status).toBe(403);
  expect((await browser().go("/sign-in?as=eve")).status).toBe(403);
  expect((await browser().go("/in/second")).status).toBe(401);
  // an agent's link, and a link that is nobody's, are no invitation
  expect((await browser().go("/in/helper")).status).toBe(401);
  expect((await browser().go("/in/nobody")).status).toBe(401);
  expect(db.query(`select issuer, subject, member from catboat_account`).all()).toEqual([
    { issuer: "stand-in", subject: "sam", member: 2 },
  ]);
});

test("the store keeps no session's value, and one altered, or past its days, opens nothing", async () => {
  const { db, provider, browser } = start();
  const desk = browser();
  await samSignsIn(desk);
  const session = desk.jar.get("session")!;
  expect(provider.who(session)).toBe(2);
  expect(db.query(`select token from catboat_session`).all()).not.toContainEqual({ token: session });
  expect(provider.who(`${session}x`)).toBeNull();
  expect(provider.who("nothing")).toBeNull();
  setSystemTime(new Date(Date.now() + 31 * 86_400_000));
  expect(provider.who(session)).toBeNull();
});

test("a phone and a desk are two sessions: signing out on one voids its cookie, and a copy of it, and not the other", async () => {
  const { db, provider, browser } = start();
  const desk = browser();
  await samSignsIn(desk);
  const phone = browser();
  await phone.go("/sign-in?as=sam");
  expect(db.query(`select member from catboat_session`).all()).toEqual([{ member: 2 }, { member: 2 }]);
  const session = desk.jar.get("session")!;
  const copy = browser();
  copy.jar.set("session", session);
  const page = await phone.page();
  await page({ open: "list/1" });
  expect((await desk.go("/out", { method: "POST" })).status).toBe(303);
  expect(desk.jar.has("session")).toBe(false);
  expect(provider.who(session)).toBeNull();
  expect(await (await copy.go("/")).text()).not.toContain("Shared");
  expect((await page(add)).fields.text).toBe("milk");
});

test("a member's link replaced ends their sessions and closes their pages, and a sign-in begins another", async () => {
  const { s, provider, browser } = start();
  const desk = browser();
  await samSignsIn(desk);
  const page = await desk.page();
  await page({ open: "list/1" });
  s.write(2, { doc: "members", kind: "a-member", key: 2, fields: { replace: 1 } });
  expect(await page()).toEqual({ closed: 4401, reason: "Sign in to come in." });
  expect(provider.who(desk.jar.get("session")!)).toBeNull();
  expect((await desk.go("/sign-in?as=sam")).status).toBe(302);
  expect(provider.who(desk.jar.get("session")!)).toBe(2);
});

test("a member removed takes their account and sessions, and whoever has their id next isn't signed in by it", async () => {
  const { db, s, provider, browser } = start();
  const desk = browser();
  await samSignsIn(desk);
  const session = desk.jar.get("session")!;
  s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
  expect(db.query(`select * from catboat_account`).all()).toEqual([]);
  expect(db.query(`select * from catboat_session`).all()).toEqual([]);
  db.run(`insert into member (id, name, inviter) values (2, 'Pat', 1);
    insert into catboat_link (token, member) values (encrypt('third'), 2)`);
  expect(provider.who(session)).toBeNull();
  expect((await browser().go("/sign-in?as=sam")).status).toBe(403);
});

test("a sign-in begins at /sign-in", () => {
  const db = new Database(":memory:");
  fileTables(db);
  db.run(tables);
  members(db, sql, { root: "first" });
  expect(() => sessions(db, { routes: () => ({}) })).toThrow("begins at /sign-in");
  expect(() => sessions(db, { routes: () => null as never })).toThrow("begins at /sign-in");
});

test("AUTH names the sign-in: unset or links is a link, and a module makes one from the settings", () => {
  expect(chosen("")).toBeUndefined();
  expect(chosen("links")).toBeUndefined();
  // by a path from where the server starts, as `.env` says it
  const made = chosen("./tests/core/auth-plugins/stand-in.ts", {})!;
  expect(Object.keys(made.routes(() => new Response()))).toEqual(["/sign-in"]);
});

test("an AUTH that can't be loaded, or makes no sign-in at once, stops the start in words", () => {
  expect(() => chosen("./nowhere.ts")).toThrow("AUTH=./nowhere.ts can't be loaded");
  expect(() => chosen("./tests/core/auth-plugins/none.ts")).toThrow("makes no sign-in");
  expect(() => chosen("./tests/core/auth-plugins/stand-in.ts", { WAITS: "1" })).toThrow("makes no sign-in");
});

test("with no session under a sign-in, the page redirects to /sign-in, authenticated pages mark data-sign-in, and closed sockets send the page there (todo 211, review 065 finding 3)", async () => {
  const { browser } = start();
  const guest = browser();
  const res = await guest.go("/");
  expect(res.status).toBe(302);
  expect(res.headers.get("location")).toBe("/sign-in");
  const wsNoSession = await guest.page();
  expect(await wsNoSession()).toEqual({ closed: 4401, reason: "Sign in to come in." });
  const stale = browser();
  stale.jar.set("session", "expired");
  const wsStale = await stale.page();
  expect(await wsStale()).toEqual({ closed: 4401, reason: "Sign in to come in." });
  const desk = browser();
  await samSignsIn(desk);
  const html = await (await desk.go("/")).text();
  expect(html).toContain('data-sign-in=""');
  // In the browser, a 4401 close on a page with `data-sign-in` navigates to `/sign-in`.
  const gone: string[] = [];
  const wasWs = globalThis.WebSocket;
  const assignSpy = { fn: (url: string) => void gone.push(url) };
  enter("http://localhost/");
  const origAssign = spyOn(location, "assign").mockImplementation((url) => assignSpy.fn(String(url)));
  let closeFn: ((e: { code: number; reason: string }) => void) | undefined;
  globalThis.WebSocket = class {
    readyState = 1;
    set onclose(fn: typeof closeFn) {
      closeFn = fn;
    }
    send() {}
  } as unknown as typeof WebSocket;
  try {
    document.body.innerHTML = `<catboat-doc doc="lists" data-sign-in=""></catboat-doc>`;
    await import("catboat/doc");
    closeFn!({ code: 4401, reason: "Sign in to come in." });
    expect(gone).toEqual(["/sign-in"]);
  } finally {
    origAssign.mockRestore();
    globalThis.WebSocket = wasWs;
    await leave();
  }
});

test("an app takes the sign-in AUTH names, and the account its settings say", async () => {
  const was = process.env.AUTH;
  try {
    process.env.AUTH = "./tests/core/auth-plugins/stand-in.ts";
    const db = new Database(":memory:");
    fileTables(db);
    db.run(tables);
    const { s } = app(db, sql, { root: "first", secret: "a key" });
    db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1);
      insert into catboat_link (token, member) values (encrypt('second'), 2)`);
    const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
    stops.push(() => (server.stop(true), db.close()));
    const invited = await fetch(new URL("/in/second", server.url), { redirect: "manual" });
    const cookie = invited.headers.getSetCookie()[0]!.split(";")[0]!;
    await fetch(new URL("/sign-in?as=sam", server.url), { redirect: "manual", headers: { cookie } });
    expect(db.query(`select issuer from catboat_account`).all()).toEqual([{ issuer: "stand-in" }]);
  } finally {
    if (was === undefined) delete process.env.AUTH;
    else process.env.AUTH = was;
  }
});
