// How an app's people sign in: `AUTH` names it, and an app's options and settings say how long a session lasts and what a guest
// may do.
import { Database } from "bun:sqlite";
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { tmpdir } from "node:os";

import { catboat } from "catboat";
import { app, chosen, database } from "catboat/app";
import { files, folder } from "catboat/files";
import { members } from "catboat/members";
import { sessions } from "catboat/sign-in";
import { sqliteDocStore } from "catboat/store";

import {
  browserOn,
  GUEST_SQL,
  GUEST_TABLES,
  standIn,
  start,
  startGuestApp,
} from "../features/people/sign-in/signing-in.ts";
import { LISTED } from "../store/lists.ts";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  setSystemTime();
  for (const stop of stops.splice(0)) await stop();
});

test("a store of accounts, started by links, is refused before anything in it is changed", async () => {
  const { db, browser } = start();
  const desk = browser();
  await desk.go("/in/second");
  await desk.go("/sign-in?as=sam");
  const kept = () => [
    db.query(`select token from catboat_link where member = 1 and label is null`).get(),
    db.query(`select count(*) n from catboat_session`).get(),
  ];
  const before = kept();
  expect(() => app(db, { lists: LISTED }, { root: "other-root", secret: "a key" })).toThrow(
    "refusing to start in link mode",
  );
  expect(kept()).toEqual(before);
  expect(before[1]).toEqual({ n: 1 });
});

test("AUTH names the sign-in: unset or links is a link, and a module makes one from the settings", () => {
  expect(chosen("")).toBeUndefined();
  expect(chosen("links")).toBeUndefined();
  // by a path from where the server starts, as `.env` says it
  const made = chosen("./tests/core/app/auth-plugins/stand-in.ts", {})!;
  expect(Object.keys(made.routes(() => new Response()))).toEqual(["/sign-in"]);
});

test("an AUTH that can't be loaded, or makes no sign-in at once, stops the start in words", () => {
  expect(() => chosen("./nowhere.ts")).toThrow("AUTH=./nowhere.ts can't be loaded");
  expect(() => chosen("./tests/core/app/auth-plugins/none.ts")).toThrow("makes no sign-in");
  expect(() => chosen("./tests/core/app/auth-plugins/stand-in.ts", { WAITS: "1" })).toThrow("makes no sign-in");
});

test("an app takes the sign-in AUTH names, and the account its settings say", async () => {
  const was = process.env.AUTH;
  try {
    process.env.AUTH = "./tests/core/app/auth-plugins/stand-in.ts";
    const db = new Database(":memory:");
    const { s } = app(db, { lists: LISTED }, { root: "first", secret: "a key" });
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

test("pre-account/startup invite expiry, ROOT_TOKEN rotation clears binding, expired a-session hidden, re-login replaces old session, app() session limits, and GUEST_LINKS=0 respects link view", async () => {
  // 1. Pre-account unbound link gets 7-day expiry on move to accounts, startup link gets 7-day expiry, ROOT_TOKEN stays null.
  const db = database(":memory:");
  members(db, "", { migrations: { lists: LISTED }, root: "root-1", secret: "k" });
  db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1), (3, 'NoLink', 1);
    insert into catboat_link (token, member) values (encrypt('sam-old'), 2)`);
  const { s } = app(
    db,
    { lists: LISTED },
    {
      root: "root-1",
      secret: "k",
      signIn: standIn,
      session: { days: 2 },
    },
  );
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
  const browser = () => browserOn(server);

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
  const sids = (await s.read(1, "members")).filter((t) => t.kind === "a-session").map((t) => t.key);
  expect(sids).not.toContain("sid-idle");
  expect(sids).not.toContain("sid-age");
  expect(sids.length).toBe(2);

  // 5. Same ROOT_TOKEN preserves Root's binding; rotating ROOT_TOKEN clears member 1's binding & sessions.
  members(db, "", { migrations: { lists: LISTED }, root: "root-1", secret: "k" });
  expect(db.query(`select member from catboat_account where member = 1`).get()).toEqual({ member: 1 });
  members(db, "", { migrations: { lists: LISTED }, root: "root-2", secret: "k" });
  expect(db.query(`select member from catboat_account where member = 1`).get()).toBeNull();
  expect(db.query(`select member from catboat_session where member = 1`).get()).toBeNull();

  // 6. With GUEST_LINKS=0 in link mode, whose() still reads through the app's `link` view filter on members.
  const lDb = database(":memory:");
  members(
    lDb,
    `create view link (token, who, agent) as select token, who, agent from member_links where who <> 2;
     ${LISTED}`,
    { root: "root-link" },
  );
  lDb.run(`insert into member (id, name, inviter) values (2, 'Blocked', 1);
    insert into catboat_link (token, member) values ('blocked-tok', 2)`);
  const ls = catboat(lDb, undefined, undefined, undefined, { guestLinks: false });
  expect([await ls.whoHas("root-link"), await ls.whoHas("blocked-tok")]).toEqual([1, null]);
  lDb.close();
});

test("guestLinks and publicFiles options and env vars disable guests and public files independently", async () => {
  const { db, s, browser } = startGuestApp({ guestLinks: false, publicFiles: false }, (s) =>
    files(s, folder(tmpdir())),
  );
  expect([s.guest(), s.publicFiles()]).toEqual([false, false]);
  const guest = browser();
  expect(await (await guest.go("/guest?link=guest-one")).text()).not.toContain("rev=");
  expect(await (await guest.page("/_live/guest?link=guest-one"))()).toEqual({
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
    envDb.run(GUEST_TABLES);
    const { s: envS } = app(envDb, `${LISTED}\n${GUEST_SQL}`);
    envS.page("/guest", () => new Response('<catboat-doc doc="guest/1"></catboat-doc>'), { guest: true });
    expect([envS.guest(), envS.publicFiles()]).toEqual([false, false]);
    // GUEST_LINKS=0 in link mode also blocks guest tokens via /in/:link.
    envDb.run(`insert into guest_pass (id, token) values (9, 'guest-nine')`);
    expect(await envS.whoHas("guest-nine")).toBeNull();
    envDb.close();
  } finally {
    if (wasG === undefined) delete process.env.GUEST_LINKS;
    else process.env.GUEST_LINKS = wasG;
    if (wasP === undefined) delete process.env.PUBLIC_FILES;
    else process.env.PUBLIC_FILES = wasP;
  }
});

test("AUTH=./examples/auth/dev.ts runs as a SignIn plugin end-to-end", async () => {
  const db = new Database(":memory:");
  members(db, "", { migrations: { lists: LISTED }, root: "first", secret: "a key" });
  const signIn = chosen("./examples/auth/dev.ts", {})!;
  const store = sqliteDocStore(db, { secret: "a key" });
  const provider = sessions(store, signIn);
  const s = catboat(store, "a key", provider);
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

test("AUTH=catboat/google takes its settings, and stops the start on those it can't use", () => {
  const settings = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "sec" };
  for (const missing of [{}, { GOOGLE_CLIENT_ID: "id" }])
    expect(() => chosen("catboat/google", missing)).toThrow(
      "catboat/google requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET",
    );
  for (const [uri, why] of [
    ["not-a-url", "GOOGLE_REDIRECT_URI must be an absolute http(s) URL ending in /auth/google/callback"],
    ["https://app.example/wrong", "GOOGLE_REDIRECT_URI must use http(s) and path /auth/google/callback"],
    ["ftp://app.example/auth/google/callback", "GOOGLE_REDIRECT_URI must use http(s) and path /auth/google/callback"],
  ] as const)
    expect(() => chosen("catboat/google", { ...settings, GOOGLE_REDIRECT_URI: uri })).toThrow(why);
  const routes = chosen("catboat/google", settings)!.routes(() => new Response());
  expect(Object.keys(routes)).toEqual(["/sign-in", "/auth/google/callback"]);
});
