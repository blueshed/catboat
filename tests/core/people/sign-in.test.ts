// Signing in with an account of another's, as a person does: their invitation opened, a stand-in for the other's
// service, and the session catboat signs; and what ends one.
import { Database } from "bun:sqlite";
import { afterEach, expect, setSystemTime, spyOn, test } from "bun:test";

import { ANYONE, catboat } from "catboat";
import { members } from "catboat/members";
import { sessions } from "catboat/sign-in";
import { sqliteDocStore } from "catboat/store";

import { enter, leave } from "../../dom.ts";
import { until } from "../../until.ts";
import { household, LISTS, serve, storeAt } from "./household.ts";
import { add, samSignsIn, standIn, start, startGuestApp } from "./signing-in.ts";

afterEach(() => void setSystemTime());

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
  members(db, "", { migrations: LISTS, root: "first", secret: "a key" });
  expect(provider.who(session)).toBe(1);
  members(db, "", { migrations: LISTS, root: "another", secret: "a key" });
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
  // whoever has only its hash is told whose it is, while it lasts
  const hashed = provider.hashed!;
  expect(await hashed.who(hashed.hash(session))).toBe(2);
  setSystemTime(new Date(Date.now() + 31 * 86_400_000));
  expect(provider.who(session)).toBeNull();
  expect(await hashed.who(hashed.hash(session))).toBeNull();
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
  await s.write(2, { doc: "members", kind: "a-member", key: 2, fields: { replace: 1 } });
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
  await s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
  expect(db.query(`select * from catboat_account`).all()).toEqual([]);
  expect(db.query(`select * from catboat_session`).all()).toEqual([]);
  db.run(`insert into member (id, name, inviter) values (2, 'Pat', 1);
    insert into catboat_link (token, member) values (encrypt('third'), 2)`);
  expect(provider.who(session)).toBeNull();
  expect((await browser().go("/sign-in?as=sam")).status).toBe(403);
});

test("a sign-in begins at /sign-in", () => {
  const db = new Database(":memory:");
  members(db, "", { migrations: LISTS, root: "first" });
  const store = sqliteDocStore(db);
  expect(() => sessions(store, { routes: () => ({}) })).toThrow("begins at /sign-in");
  expect(() => sessions(store, { routes: () => null as never })).toThrow("begins at /sign-in");
});

test("with no session under a sign-in, the page redirects to /sign-in, authenticated pages mark data-sign-in, and closed sockets send the page there", async () => {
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
  enter("http://localhost/");
  const origAssign = spyOn(location, "assign").mockImplementation((url) => void gone.push(String(url)));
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

test("account mode locks store, expires invitations, hides bound links, shows accounts, and supports rebind", async () => {
  const { db, s, browser } = start();
  // Link-mode start is refused once the store recorded account mode.
  expect(() => catboat(db, "a key")).toThrow("This store uses accounts (AUTH): refusing to start in link mode");

  // New person invitation expires after 7 days; agent invitation has no expiry.
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bea" } });
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bot", agent: 1 } });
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

  // A member who has signed in with an account has no link to show anybody. The account is shown to them and to whoever invited
  // them, and never to an agent or another member (Bea).
  const samDesk = browser();
  await samSignsIn(samDesk);
  const forRoot = (await s.read(1, "members")).find((t) => t.kind === "a-member" && t.key === 2)!.fields!;
  const forSam = (await s.read(2, "members")).find((t) => t.kind === "a-member" && t.key === 2)!.fields!;
  const forAgent = (await s.read("agent/3", "members")).find((t) => t.kind === "a-member" && t.key === 2)!.fields!;
  const forBea = async () =>
    (await s.read(bea.id, "members")).find((t) => t.kind === "a-member" && t.key === 2)!.fields!;
  expect([forRoot.path, forRoot.account, forSam.path, forSam.account, forAgent.account]).toEqual([
    null,
    "stand-in:sam",
    null,
    "stand-in:sam",
    undefined,
  ]);
  expect([(await forBea()).path, (await forBea()).account]).toEqual([null, undefined]);

  // Rebind validation and execution: clears account & sessions, closes open page, rotates link with expiry.
  await expect(s.write(2, { doc: "members", kind: "a-member", key: 2, fields: { rebind: 1 } })).rejects.toThrow(
    "you re-invite only those you invited",
  );
  await expect(s.write(1, { doc: "members", kind: "a-member", key: 2, fields: { rebind: 2 } })).rejects.toThrow(
    "write { rebind: 1 } to re-invite a member",
  );
  const ws = await samDesk.page();
  await ws({ open: "list/1" });
  await s.write(1, { doc: "members", kind: "a-member", key: 2, fields: { rebind: 1 } });
  expect(await ws()).toEqual({ closed: 4401, reason: "Sign in to come in." });
  expect(db.query(`select * from catboat_account where member = 2`).all()).toEqual([]);
  const rebound = (await s.read(1, "members")).find((t) => t.kind === "a-member" && t.key === 2)!.fields!;
  expect([rebound.path, rebound.account]).toEqual([expect.stringMatching(/^\/in\/[0-9a-f]{32}$/), undefined]);
  expect((await forBea()).path).toBe(rebound.path); // an invitation not yet taken up is shown to every person
  const next = browser();
  await next.go(String(rebound.path));
  expect((await next.go("/sign-in?as=sam-new")).status).toBe(302);
  expect((await s.read(1, "members")).find((t) => t.kind === "a-member" && t.key === 2)!.fields!.account).toBe(
    "stand-in:sam-new",
  );
});

test("sessions enforce overall hours and idle minutes refreshed only by page loads and kept writes", async () => {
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

test("a session may have ended once the first of those found is past its time, or one is written", async () => {
  const base = Date.now();
  setSystemTime(new Date(base));
  const { provider, browser } = start();
  const mayHaveEnded = (tables: string[] = [], whole = false) => provider.mayHaveEnded!({ whole, tables });
  const desk = browser();
  await samSignsIn(desk);
  expect([mayHaveEnded(["list"]), mayHaveEnded(["catboat_session"]), mayHaveEnded([], true)]).toEqual([
    false,
    true,
    true,
  ]);
  setSystemTime(new Date(base + 30 * 60_000));
  expect([mayHaveEnded(), provider.who(desk.jar.get("session")!)]).toEqual([true, null]);
  // none that goes on was found since
  expect(mayHaveEnded()).toBe(false);
});

test("members lists own sessions, /session identifies current browser, and deleting one ends only it", async () => {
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

test("sessions accepts a DocStore directly with zero direct Database handle", async () => {
  const db = storeAt();
  members(db, "", { migrations: LISTS, root: "first", secret: "a key" });
  const store = sqliteDocStore(db, { secret: "a key" });
  const provider = sessions(store, standIn);
  const s = catboat(store, "a key", provider);
  const { server: srv } = serve(s);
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
  expect(await s.list(1)).toContain("members");
});

test("guest links work beside a provider, isolate sessions, and refuse member/agent/spoofed identities", async () => {
  const { db, s, browser } = startGuestApp();
  expect([s.guest(), s.publicFiles()]).toEqual([true, true]);

  // Guest page, socket and write work alongside provider sessions.
  const guest = browser();
  const page = await (await guest.go("/guest?link=guest-one")).text();
  expect(page).toContain("Pass 1");
  expect(guest.jar.size).toBe(0);
  const gws = await guest.page("/_live/guest?link=guest-one");
  expect((await gws({ open: "guest/1" })).doc).toBe("guest/1");
  // Guest write does not touch provider sessions, and member /out does not close guest sockets.
  const owner = browser();
  await owner.go("/in/first");
  await owner.go("/sign-in?as=owner");
  expect((await owner.go("/out", { method: "POST" })).status).toBe(303);
  expect((await gws({ doc: "guest/1", kind: "a-pass", key: 1, fields: { note: "ok" }, mark: 1 })).done).toBe(1);

  // Member link, agent link, and unknown link never open guest pages or sockets under a provider.
  for (const bad of ["second", "helper", "nobody"]) {
    expect(await (await guest.go(`/guest?link=${bad}`)).text()).not.toContain("rev=");
    expect(await (await guest.page(`/_live/guest?link=${bad}`))()).toEqual({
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
    expect(await (await guest.page(`/_live/guest?link=${spoof}`))()).toEqual({
      closed: 4401,
      reason: "Sign in to come in.",
    });
  }
  // Even if an assembly inserts a non-numeric `who` into `asks`, `guestWhose` refuses it.
  db.run(`drop view asks; create view asks (who, member, agent) as
    select id, id, agent from member union all select 'guest/1', 1, 0`);
  expect(await (await guest.page("/_live/guest?link=guest-one"))()).toEqual({
    closed: 4401,
    reason: "Sign in to come in.",
  });
  db.run(`drop view asks; create view asks (who, member, agent) as
    select id, id, agent from member union all select 'agent/' || id, member, 1 from catboat_link where label is not null`);

  // Revoking the guest pass closes the open guest socket.
  db.run(`delete from guest_pass where id = 1`);
  expect(await gws({ open: "guest/1" })).toEqual({ closed: 4401, reason: "Sign in to come in." });
});

test("an app's own table called member_account, as catboat's was before 0.4.0, is no store of accounts", async () => {
  const db = storeAt();
  const sales = { sales: "create table member_account (sales); insert into member_account values (3)" };
  for (let n = 0; n < 2; n++) expect(await household(sales, { db }).s.whoHas("foo")).toBe(1);
  expect(db.query(`select sales from member_account`).values()).toEqual([[3]]);
  db.close();
});

test("a store of accounts is refused by links and left as it was, rebind/replace guards, bound members skip startup link, and local touch errors don't abort publish", async () => {
  const { db, s, browser } = start();
  const desk = browser();
  await samSignsIn(desk);
  const before = db.query(`select token from catboat_link where member = 1 and label is null`).get();
  // Started by links, it is refused.
  expect(() => catboat(db, "a key")).toThrow("refusing to start in link mode");
  expect(db.query(`select token from catboat_link where member = 1 and label is null`).get()).toEqual(before);
  expect(db.query<{ n: number }, []>(`select count(*) n from catboat_session`).get()!.n).toBe(1);

  // Rebind refused on agent members; replace refreshes 7-day expiry on unbound invites in account mode.
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bot", agent: 1 } });
  const botId = db.query<{ id: number }, []>(`select id from member where name = 'Bot'`).get()!.id;
  await expect(s.write(1, { doc: "members", kind: "a-member", key: botId, fields: { rebind: 1 } })).rejects.toThrow(
    "an agent is not re-invited",
  );
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Ula" } });
  const ulaId = db.query<{ id: number }, []>(`select id from member where name = 'Ula'`).get()!.id;
  db.run(`update catboat_link set until = '2000-01-01T00:00:00Z' where member = ?`, [ulaId]);
  await s.write(1, { doc: "members", kind: "a-member", key: ulaId, fields: { replace: 1 } });
  const refreshed = db
    .query<{ until: string }, [number]>(`select until from catboat_link where member = ?`)
    .get(ulaId)!;
  expect(Date.parse(refreshed.until)).toBeGreaterThan(Date.now());

  // Re-running members() does not create a new own link for an already-bound member with no link row.
  db.run(`delete from catboat_link where member = 2 and label is null`);
  members(db, "", { migrations: LISTS, root: "first", secret: "a key" });
  expect(db.query(`select 1 from catboat_link where member = 2 and label is null`).get()).toBeNull();

  // Rebind refused in link mode.
  const { s: ls } = household();
  await ls.write(1, { doc: "members", kind: "a-member", fields: { name: "Bob" } });
  await expect(ls.write(1, { doc: "members", kind: "a-member", key: 2, fields: { rebind: 1 } })).rejects.toThrow(
    "re-inviting needs account sign-in",
  );

  // Local Provider.touch sync throw and async rejection log cleanly without aborting publish.
  const tDb = storeAt();
  members(tDb, "", { migrations: LISTS, root: "first" });
  let touchMode: "sync" | "async" = "sync";
  const ts = catboat(tDb, undefined, {
    cookie: "session",
    who: () => 1,
    touch: () => {
      if (touchMode === "sync") throw new Error("sync-touch");
      return Promise.reject(new Error("async-touch"));
    },
  });
  const { server: srv } = serve(ts);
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
