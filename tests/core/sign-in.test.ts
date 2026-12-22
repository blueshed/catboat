// Signing in with an account of another's, as a person does: their invitation opened, a stand-in for the other's
// service, and the session catboat signs; and what ends one. AUTH names the sign-in an app takes.
import { Database } from "bun:sqlite";
import { afterEach, expect, setSystemTime, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { ANYONE, catboat, type CatboatOptions } from "catboat";
import { app, chosen, database } from "catboat/app";
import { files, fileTables, folder } from "catboat/files";
import { members } from "catboat/members";
import { sessions, type SignIn } from "catboat/sign-in";
import { sqliteDocStore } from "catboat/store";

import sql from "../../examples/lists/lists.sql" with { type: "text" };
import tables from "../../examples/lists/lists.tables.sql" with { type: "text" };
import { enter, leave } from "../dom.ts";
import { until } from "../until.ts";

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

test("account mode locks store, expires invitations, hides bound links, shows accounts, and supports rebind (todo 208)", async () => {
  const { db, s, browser } = start();
  // Link-mode start is refused once the store recorded account mode.
  expect(() => catboat(db, "a key")).toThrow("This store uses accounts (AUTH): refusing to start in link mode");

  // New person invitation expires after 7 days; agent invitation has no expiry.
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bea" } });
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bot", agent: 1 } });
  const bea = db
    .query<{ id: number; until: string | null }, []>(
      `select m.id, l.until from member m join catboat_link l on l.member = m.id where m.name = 'Bea'`,
    )
    .get()!;
  const bot = db
    .query<{ until: string | null }, []>(
      `select l.until from member m join catboat_link l on l.member = m.id where m.name = 'Bot'`,
    )
    .get()!;
  expect([typeof bea.until, bot.until]).toEqual(["string", null]);

  // Bound member hides path and shows account to self and inviter, never to agent or unrelated member.
  const samDesk = browser();
  await samSignsIn(samDesk);
  const forRoot = s.read(1, "members").find((t) => t.kind === "a-member" && t.key === 2)!.fields!;
  const forSam = s.read(2, "members").find((t) => t.kind === "a-member" && t.key === 2)!.fields!;
  const forAgent = s.read("agent/3", "members").find((t) => t.kind === "a-member" && t.key === 2)!.fields!;
  expect([forRoot.path, forRoot.account, forSam.path, forSam.account, forAgent.account]).toEqual([
    null,
    "stand-in:sam",
    null,
    "stand-in:sam",
    undefined,
  ]);

  // Rebind validation and execution: clears account & sessions, closes open page, rotates link with expiry.
  expect(() => s.write(2, { doc: "members", kind: "a-member", key: 2, fields: { rebind: 1 } })).toThrow(
    "you re-invite only those you invited",
  );
  expect(() => s.write(1, { doc: "members", kind: "a-member", key: 2, fields: { rebind: 2 } })).toThrow(
    "write { rebind: 1 } to re-invite a member",
  );
  const ws = await samDesk.page();
  await ws({ open: "list/1" });
  s.write(1, { doc: "members", kind: "a-member", key: 2, fields: { rebind: 1 } });
  expect(await ws()).toEqual({ closed: 4401, reason: "Sign in to come in." });
  expect(db.query(`select * from catboat_account where member = 2`).all()).toEqual([]);
  const rebound = s.read(1, "members").find((t) => t.kind === "a-member" && t.key === 2)!.fields!;
  expect([rebound.path, rebound.account]).toEqual([expect.stringMatching(/^\/in\/[0-9a-f]{32}$/), undefined]);
  const next = browser();
  await next.go(String(rebound.path));
  expect((await next.go("/sign-in?as=sam-new")).status).toBe(302);
  expect(s.read(1, "members").find((t) => t.kind === "a-member" && t.key === 2)!.fields!.account).toBe(
    "stand-in:sam-new",
  );
});

test("sessions enforce overall hours and idle minutes refreshed only by page loads and kept writes (todo 212)", async () => {
  const { db, provider, browser } = start();
  const base = Date.now();
  setSystemTime(new Date(base));
  const desk = browser();
  await samSignsIn(desk);
  const session = desk.jar.get("session")!;
  const ws = await desk.page();
  await ws({ open: "list/1" });

  // Advance 20 min and keep a write -> refreshes idle window.
  setSystemTime(new Date(base + 20 * 60_000));
  expect((await ws(add)).fields.text).toBe("milk");
  setSystemTime(new Date(base + 45 * 60_000));
  expect(provider.who(session)).toBe(2);

  // Page load at 45 min also refreshes idle window past +70 min.
  expect((await desk.go("/")).status).toBe(200);
  setSystemTime(new Date(base + 70 * 60_000));
  expect(provider.who(session)).toBe(2);

  // 31 min idle expires the session even though the socket stayed open.
  setSystemTime(new Date(base + 101 * 60_000));
  expect(provider.who(session)).toBeNull();
  expect(db.query(`select member from catboat_session`).all().length).toBe(1);

  // Explicit `days` and `idleMinutes: 0` disable idle timeout and honour day lifetime.
  const long = sessions(sqliteDocStore(db, { secret: "a key" }), standIn, { days: 2, idleMinutes: 0 });
  expect(long.who(session)).toBe(2);
  setSystemTime(new Date(base + 3 * 86_400_000));
  expect(long.who(session)).toBeNull();
});

test("members lists own sessions, /session identifies current browser, and deleting one ends only it (todo 213)", async () => {
  const { browser } = start();
  const desk = browser();
  const phone = browser();
  expect((await desk.go("/session")).status).toBe(401);
  await samSignsIn(desk);
  const deskWs = await desk.page();
  await deskWs({ open: "members" });
  const deskSid = ((await (await desk.go("/session")).json()) as { sid: string }).sid;

  // Signing in on a second browser pushes the new a-session live via attach -> s.changed().
  await phone.go("/sign-in?as=sam");
  const phoneSid = ((await (await phone.go("/session")).json()) as { sid: string }).sid;
  expect(phoneSid).not.toBe(deskSid);
  const phoneWs = await phone.page();
  await phoneWs({ open: "list/1" });
  const sessionsShown = async () => {
    const res = await desk.go("/members");
    expect(res.status).toBe(404);
    return deskSid;
  };
  await sessionsShown();
  // Wait for the live a-session push on deskWs, then verify both sids belong to member 2.
  let seenPhone = false;
  for (let i = 0; i < 6; i++) {
    const msg = await deskWs();
    if (msg.kind === "a-session" && msg.key === phoneSid) {
      seenPhone = true;
      break;
    }
  }
  expect(seenPhone).toBe(true);

  // Deleting phone's session closes only phone's socket; desk stays live.
  await deskWs({ open: "list/1" });
  await deskWs({ doc: "members", kind: "a-session", key: phoneSid, fields: null });
  expect(await phoneWs()).toEqual({ closed: 4401, reason: "Sign in to come in." });
  let added = await deskWs(add);
  for (let i = 0; i < 6 && added.kind !== "an-item"; i++) added = await deskWs();
  expect(added.fields.text).toBe("milk");
  expect((await desk.go("/session")).status).toBe(200);
  expect((await phone.go("/session")).status).toBe(401);
});

test("sessions accepts a DocStore directly with zero direct Database handle (todo 312)", async () => {
  const db = database(":memory:");
  fileTables(db);
  db.run(tables);
  members(db, sql, { root: "first", secret: "a key" });
  const store = sqliteDocStore(db, { secret: "a key" });
  const provider = sessions(store, standIn);
  const s = catboat(store, "a key", provider);
  const srv = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  stops.push(async () => {
    await srv.stop(true);
    db.close();
  });
  const invite = await fetch(new URL("/in/first", srv.url), { redirect: "manual" });
  const invited = invite.headers.getSetCookie()[0]!.split(";")[0]!;
  const signed = await fetch(new URL("/sign-in?as=owner", srv.url), {
    redirect: "manual",
    headers: { cookie: invited },
  });
  const tok = signed.headers
    .getSetCookie()
    .find((c) => c.startsWith("session="))!
    .split(";")[0]!
    .slice(8);
  expect(provider.who(tok)).toBe(1);
  expect(s.list(1)).toContain("members");
});

const GUEST_TABLES = `
  create table guest_pass (id integer primary key, token unique not null);
  create table brochure (id integer primary key, name text not null, file text);
`;
const GUEST_SQL = `${sql}
  create view link (token, who, agent) as
    select token, who, agent from member_links
    union all
    select token, 'guest/' || id, 0 from guest_pass;
  create view doc_guest (who, doc, kind, key, fields) as
    select 'guest/' || id, 'guest/' || id, 'a-pass', id, json_object('name', 'Pass ' || id) from guest_pass;
  create trigger edit_guest instead of update on doc_guest
  when new.kind = 'a-pass' begin
    update guest_pass set token = coalesce(new.fields ->> 'token', token) where id = new.key;
  end;
  create view doc_brochure (who, doc, kind, key, fields) as
    select 'anyone', 'brochure', 'a-file', id, json_object('name', name, 'file', file) from brochure
    union all
    select 1, 'brochure', 'a-file', id, json_object('name', name, 'file', file) from brochure;
`;

function startGuestApp(catboatOpts: CatboatOptions = {}, filesOpts: { publicFiles?: boolean } = {}) {
  const db = database(":memory:");
  fileTables(db);
  db.run(tables);
  db.run(GUEST_TABLES);
  members(db, GUEST_SQL, { root: "first", secret: "a key" });
  db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1);
    insert into catboat_link (token, member, label) values (encrypt('second'), 2, null), (encrypt('helper'), 2, 'Helper');
    insert into guest_pass (id, token) values (1, encrypt('guest-one'));
    insert into list (id, name, maker) values (1, 'Shared', 1);
    insert into share (list, member) values (1, 2)`);
  const provider = sessions(db, standIn);
  const s = catboat(db, "a key", provider, undefined, catboatOpts);
  const dir = `${tmpdir()}/catboat-guest-${crypto.randomUUID()}`;
  const server = Bun.serve({
    port: 0,
    routes: {
      ...s.page("/", () => new Response('<catboat-doc doc="lists"></catboat-doc>')),
      ...s.page("/guest", () => new Response('<catboat-doc doc="guest/1"></catboat-doc>'), { guest: true }),
      ...files(s, folder(dir), filesOpts),
      ...s.routes,
    },
    websocket: s.websocket,
  });
  stops.push(async () => {
    await server.stop(true);
    db.close();
    rmSync(dir, { recursive: true, force: true });
  });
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
    async function wsAt(path: string) {
      // @ts-expect-error Bun's WebSocket takes headers
      const ws = new WebSocket(`ws://localhost:${server.port}${path}`, { headers: { cookie: cookie() } });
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
    return { jar, go, wsAt };
  }
  return { db, s, provider, browser };
}

test("guest links work beside a provider, isolate sessions, and refuse member/agent/spoofed identities (todo 209)", async () => {
  const { db, s, browser } = startGuestApp();
  expect([s.guest(), s.publicFiles()]).toEqual([true, true]);

  // Guest page, socket, write, and file upload/read work alongside provider sessions.
  const guest = browser();
  const page = await (await guest.go("/guest?link=guest-one")).text();
  expect(page).toContain("Pass 1");
  expect(guest.jar.size).toBe(0);
  const gws = await guest.wsAt("/_live/guest?link=guest-one");
  expect((await gws({ open: "guest/1" })).doc).toBe("guest/1");
  // Guest write does not touch provider sessions, and member /out does not close guest sockets.
  const owner = browser();
  await owner.go("/in/first");
  await owner.go("/sign-in?as=owner");
  expect((await owner.go("/out", { method: "POST" })).status).toBe(303);
  expect((await gws({ doc: "guest/1", kind: "a-pass", key: 1, fields: { note: "ok" }, mark: 1 })).done).toBe(1);
  expect((await guest.go("/file/note.txt?link=guest-one", { method: "PUT", body: "hi" })).status).toBe(201);

  // Member link, agent link, and unknown link never open guest pages or sockets under a provider.
  for (const bad of ["second", "helper", "nobody"]) {
    expect(await (await guest.go(`/guest?link=${bad}`)).text()).not.toContain("rev=");
    expect(await (await guest.wsAt(`/_live/guest?link=${bad}`))()).toEqual({
      closed: 4401,
      reason: "Sign in to come in.",
    });
  }
  // Signed-in member still falls back to their cookie when ?link= does not match a guest.
  await owner.go("/sign-in?as=owner");
  expect(await (await owner.go("/guest?link=nobody")).text()).toContain('guest=""');

  // Spoofed `link` view returning numeric member id, non-canonical numeric strings, 'agent/3', `ANYONE`, or `catboat_link` token is refused.
  db.run(`drop view link; create view link (token, who, agent) as
    select encrypt('num'), 1, 0
    union all select encrypt('str'), '1', 0
    union all select encrypt('znum'), '01', 0
    union all select encrypt('pnum'), '+1', 0
    union all select encrypt('snum'), ' 1 ', 0
    union all select encrypt('fnum'), '1.0', 0
    union all select encrypt('agt'), 'agent/3', 0
    union all select encrypt('AGTU'), 'AGENT/3', 0
    union all select encrypt('any'), '${ANYONE}', 0
    union all select token, 'guest/1', 0 from catboat_link where label is null
    union all select token, 'guest/' || id, 0 from guest_pass;`);
  for (const spoof of ["num", "str", "znum", "pnum", "snum", "fnum", "agt", "AGTU", "any", "second"]) {
    expect(await (await guest.wsAt(`/_live/guest?link=${spoof}`))()).toEqual({
      closed: 4401,
      reason: "Sign in to come in.",
    });
  }
  // Even if an assembly inserts a non-numeric `who` into `asks`, `guestWhose` refuses it.
  db.run(`drop view asks; create view asks (who, member, agent) as
    select id, id, agent from member union all select 'guest/1', 1, 0`);
  expect(await (await guest.wsAt("/_live/guest?link=guest-one"))()).toEqual({
    closed: 4401,
    reason: "Sign in to come in.",
  });
  db.run(`drop view asks; create view asks (who, member, agent) as
    select id, id, agent from member union all select 'agent/' || id, member, 1 from catboat_link where label is not null`);

  // Revoking the guest pass closes the open guest socket.
  db.run(`delete from guest_pass where id = 1`);
  expect(await gws({ open: "guest/1" })).toEqual({ closed: 4401, reason: "Sign in to come in." });
});

test("guestLinks and publicFiles options and env vars disable guests and public files independently (todo 209)", async () => {
  const { db, s, browser } = startGuestApp({ guestLinks: false, publicFiles: false });
  expect([s.guest(), s.publicFiles()]).toEqual([false, false]);
  const guest = browser();
  expect(await (await guest.go("/guest?link=guest-one")).text()).not.toContain("rev=");
  expect(await (await guest.wsAt("/_live/guest?link=guest-one"))()).toEqual({
    closed: 4401,
    reason: "Sign in to come in.",
  });
  expect((await guest.go("/file/p.txt?link=guest-one", { method: "PUT", body: "x" })).status).toBe(401);

  // Authenticated member uploads a file shown on `doc_brochure` (who = 'anyone'): anonymous read is blocked.
  const owner = browser();
  await owner.go("/in/first");
  await owner.go("/sign-in?as=owner");
  const up = await owner.go("/file/menu.txt", { method: "PUT", body: "soup" });
  expect(up.status).toBe(201);
  const file = await up.text();
  db.run(`insert into brochure (id, name, file) values (1, 'Menu', ?)`, [file]);
  expect((await guest.go(`/file/${file}?doc=brochure`)).status).toBe(401);
  expect(await (await owner.go(`/file/${file}?doc=brochure`)).text()).toBe("soup");

  // Env vars GUEST_LINKS=0 and PUBLIC_FILES=0 disable both via app().
  const wasG = process.env.GUEST_LINKS;
  const wasP = process.env.PUBLIC_FILES;
  try {
    process.env.GUEST_LINKS = "0";
    process.env.PUBLIC_FILES = "false";
    const envDb = database(":memory:");
    fileTables(envDb);
    envDb.run(tables);
    envDb.run(GUEST_TABLES);
    const { s: envS } = app(envDb, GUEST_SQL);
    envS.page("/guest", () => new Response('<catboat-doc doc="guest/1"></catboat-doc>'), { guest: true });
    expect([envS.guest(), envS.publicFiles()]).toEqual([false, false]);
    // GUEST_LINKS=0 in link mode also blocks guest tokens via /in/:link (review 075).
    envDb.run(`insert into guest_pass (id, token) values (9, 'guest-nine')`);
    expect(envS.who("guest-nine")).toBeNull();
    envDb.close();
  } finally {
    if (wasG === undefined) delete process.env.GUEST_LINKS;
    else process.env.GUEST_LINKS = wasG;
    if (wasP === undefined) delete process.env.PUBLIC_FILES;
    else process.env.PUBLIC_FILES = wasP;
  }
});

test("review 075: app() refuses account store before mutating links, rebind/replace guards, bound members skip startup link, and local touch errors don't abort publish", async () => {
  const { db, s, browser } = start();
  const desk = browser();
  await samSignsIn(desk);
  const before = db.query(`select token from catboat_link where member = 1 and label is null`).get();
  // Starting in link mode via app() refuses BEFORE members() overwrites ROOT_TOKEN or clears sessions.
  expect(() => app(db, sql, { root: "other-root", secret: "a key" })).toThrow("refusing to start in link mode");
  expect(db.query(`select token from catboat_link where member = 1 and label is null`).get()).toEqual(before);
  expect(db.query<{ n: number }, []>(`select count(*) n from catboat_session`).get()!.n).toBe(1);

  // Rebind refused on agent members; replace refreshes 7-day expiry on unbound invites in account mode.
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bot", agent: 1 } });
  const botId = db.query<{ id: number }, []>(`select id from member where name = 'Bot'`).get()!.id;
  expect(() => s.write(1, { doc: "members", kind: "a-member", key: botId, fields: { rebind: 1 } })).toThrow(
    "an agent is not re-invited",
  );
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Ula" } });
  const ulaId = db.query<{ id: number }, []>(`select id from member where name = 'Ula'`).get()!.id;
  db.run(`update catboat_link set until = '2000-01-01T00:00:00Z' where member = ?`, [ulaId]);
  s.write(1, { doc: "members", kind: "a-member", key: ulaId, fields: { replace: 1 } });
  const refreshed = db
    .query<{ until: string }, [number]>(`select until from catboat_link where member = ?`)
    .get(ulaId)!;
  expect(Date.parse(refreshed.until)).toBeGreaterThan(Date.now());

  // Re-running members() does not create a new own link for an already-bound member with no link row.
  db.run(`delete from catboat_link where member = 2 and label is null`);
  members(db, sql, { root: "first", secret: "a key" });
  expect(db.query(`select 1 from catboat_link where member = 2 and label is null`).get()).toBeNull();

  // Rebind refused in link mode.
  const linkDb = database(":memory:");
  fileTables(linkDb);
  linkDb.run(tables);
  const { s: ls } = app(linkDb, sql, { root: "first" });
  ls.write(1, { doc: "members", kind: "a-member", fields: { name: "Bob" } });
  expect(() => ls.write(1, { doc: "members", kind: "a-member", key: 2, fields: { rebind: 1 } })).toThrow(
    "re-inviting needs account sign-in",
  );
  linkDb.close();

  // Local Provider.touch sync throw and async rejection log cleanly without aborting publish.
  const tDb = database(":memory:");
  fileTables(tDb);
  tDb.run(tables);
  members(tDb, sql, { root: "first" });
  let touchMode: "sync" | "async" = "sync";
  const ts = catboat(tDb, undefined, {
    cookie: "session",
    who: () => 1,
    touch: () => {
      if (touchMode === "sync") throw new Error("sync-touch");
      return Promise.reject(new Error("async-touch"));
    },
  });
  const srv = Bun.serve({ port: 0, routes: ts.routes, websocket: ts.websocket });
  stops.push(async () => {
    await srv.stop(true);
    tDb.close();
  });
  const errSpy = spyOn(console, "error").mockImplementation(() => {});
  try {
    // @ts-expect-error Bun WebSocket takes headers
    const ws = new WebSocket(`ws://localhost:${srv.port}/live`, { headers: { cookie: "session=tok" } });
    const msgs: Record<string, unknown>[] = [];
    let wake = () => {};
    ws.onmessage = (e) => (msgs.push(JSON.parse(String(e.data))), wake());
    await new Promise((r) => (ws.onopen = r));
    ws.send(JSON.stringify({ doc: "lists", kind: "a-list", fields: { name: "A" }, mark: 1 }));
    if (!msgs.length) await new Promise<void>((r) => (wake = r));
    expect(msgs.shift()!.done).toBe(1);
    touchMode = "async";
    ws.send(JSON.stringify({ doc: "lists", kind: "a-list", fields: { name: "B" }, mark: 2 }));
    if (!msgs.length) await new Promise<void>((r) => (wake = r));
    expect(msgs.shift()!.done).toBe(2);
    await until(() => errSpy.mock.calls.length >= 2);
    expect(errSpy).toHaveBeenCalledTimes(2);
    ws.close();
  } finally {
    errSpy.mockRestore();
  }
});

test("review 076: pre-account/startup invite expiry, ROOT_TOKEN rotation clears binding, expired a-session hidden, re-login replaces old session, app() session limits, and GUEST_LINKS=0 respects link view", async () => {
  // 1. Pre-account unbound link gets 7-day expiry on move to accounts, startup link gets 7-day expiry, ROOT_TOKEN stays null.
  const db = database(":memory:");
  fileTables(db);
  db.run(tables);
  members(db, sql, { root: "root-1", secret: "k" });
  db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1), (3, 'NoLink', 1);
    insert into catboat_link (token, member) values (encrypt('sam-old'), 2)`);
  const { s } = app(db, sql, {
    root: "root-1",
    secret: "k",
    signIn: standIn,
    session: { days: 2 },
  });
  await Bun.sleep(5);
  const links = db
    .query<{ member: number; until: string | null }, []>(`select member, until from catboat_link order by member`)
    .all();
  expect(links[0]!.until).toBeNull();
  expect(typeof links[1]!.until).toBe("string");
  expect(typeof links[2]!.until).toBe("string");
  const server = Bun.serve({
    port: 0,
    routes: { ...s.page("/", () => new Response('<catboat-doc doc="lists"></catboat-doc>')), ...s.routes },
    websocket: s.websocket,
  });
  stops.push(async () => {
    await server.stop(true);
    db.close();
  });
  const browser = () => {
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
    return { jar, go };
  };

  // 2. app() forwards session: { days: 2 } without imposing a 30m idle cap.
  const rootB = browser();
  await rootB.go("/in/root-1");
  await rootB.go("/sign-in?as=root-acc");
  expect(db.query<{ max_age: number; idle: number }, []>(`select max_age, idle from catboat_auth`).get()).toEqual({
    max_age: 2 * 86_400_000,
    idle: 0,
  });
  const base = Date.now();
  setSystemTime(new Date(base + 60 * 60_000));
  expect((await rootB.go("/")).status).toBe(200);
  setSystemTime();

  // 3. Re-signing in on the same browser replaces Sam's earlier session atomically (only 1 row for Sam, Root's replaced).
  const samB = browser();
  await samB.go("/in/sam-old");
  await samB.go("/sign-in?as=sam-acc");
  const oldSam = samB.jar.get("session")!;
  await samB.go("/sign-in?as=root-acc");
  expect(samB.jar.get("session")).not.toBe(oldSam);
  expect(db.query<{ member: number }, []>(`select member from catboat_session where member = 2`).all()).toEqual([]);

  // 4. Expired sessions (by made or used) are hidden from `a-session` in `members` even before cleanup.
  db.run(`update catboat_auth set max_age = 28800000, idle = 1800000`);
  const now = Date.now();
  db.run(
    `insert into catboat_session (token, member, made, used, sid) values
      ('exp-idle', 1, ?, ?, 'sid-idle'),
      ('exp-age', 1, ?, ?, 'sid-age')`,
    [now, now - 31 * 60_000, now - 9 * 3_600_000, now],
  );
  const sids = s
    .read(1, "members")
    .filter((t) => t.kind === "a-session")
    .map((t) => t.key);
  expect(sids).not.toContain("sid-idle");
  expect(sids).not.toContain("sid-age");
  expect(sids.length).toBe(2);

  // 5. Same ROOT_TOKEN preserves Root's binding; rotating ROOT_TOKEN clears member 1's binding & sessions.
  members(db, sql, { root: "root-1", secret: "k" });
  expect(db.query(`select member from catboat_account where member = 1`).get()).toEqual({ member: 1 });
  members(db, sql, { root: "root-2", secret: "k" });
  expect(db.query(`select member from catboat_account where member = 1`).get()).toBeNull();
  expect(db.query(`select member from catboat_session where member = 1`).get()).toBeNull();

  // 6. With GUEST_LINKS=0 in link mode, whose() still reads through the app's `link` view filter on members.
  const lDb = database(":memory:");
  fileTables(lDb);
  lDb.run(tables);
  members(
    lDb,
    `create view link (token, who, agent) as select token, who, agent from member_links where who <> 2;
     ${sql}`,
    { root: "root-link" },
  );
  lDb.run(`insert into member (id, name, inviter) values (2, 'Blocked', 1);
    insert into catboat_link (token, member) values ('blocked-tok', 2)`);
  const ls = catboat(lDb, undefined, undefined, undefined, { guestLinks: false });
  expect([ls.who("root-link"), ls.who("blocked-tok")]).toEqual([1, null]);
  lDb.close();
});
