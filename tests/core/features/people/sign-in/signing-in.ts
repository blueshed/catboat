// People who sign in with an account of another's, for the tests: a stand-in for the other's service, a store of two people
// with their lists, and a browser, which keeps the cookies it is given.
import { afterEach, expect } from "bun:test";

import { type Catboat, catboat, type CatboatOptions } from "catboat";
import { members } from "catboat/members";
import { sessions, type SignIn } from "catboat/sign-in";
import { sqliteDocStore } from "catboat/store";

import { LISTS, storeAt } from "../household.ts";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

/** The stand-in for another's service: whoever `?as=` says, after a wait. */
export const standIn: SignIn = {
  routes: (signedIn) => ({
    "/sign-in": async (req) => {
      await Bun.sleep(5);
      return signedIn(req, { issuer: "stand-in", subject: new URL(req.url).searchParams.get("as") ?? "" });
    },
  }),
};

/** A browser: it keeps the cookies it is given, and sends them. */
export function browserOn(server: Bun.Server<unknown>) {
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
  async function page(path = "/live") {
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
  return { jar, go, page };
}

/** A store as an app opens one, with Root's two lists in it, one shared with Sam. */
export function peopled(sql = "", more = "") {
  const db = storeAt();
  if (more) db.run(more);
  members(db, sql, { migrations: LISTS, root: "first", secret: "a key" });
  db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1);
    insert into catboat_link (token, member, label) values (encrypt('second'), 2, null), (encrypt('helper'), 2, 'Helper');
    insert into list (id, name, maker) values (1, 'Shared', 1), (2, 'Private', 1);
    insert into share (list, member) values (1, 2)`);
  return db;
}

/** An app whose people sign in by the stand-in. */
export function start() {
  const db = peopled();
  const store = sqliteDocStore(db, { secret: "a key" });
  const provider = sessions(store, standIn);
  const s = catboat(store, "a key", provider);
  return { db, s, provider, browser: browsers(s) };
}

/** Browsers at an app served until the test ends, with its lists on `/` and `more` routes. */
export function browsers(s: Catboat, more: object = {}) {
  const lists = s.page("/", () => new Response('<catboat-doc doc="lists"></catboat-doc>'));
  const server = Bun.serve({ port: 0, routes: { ...lists, ...more, ...s.routes }, websocket: s.websocket });
  stops.push(() => server.stop(true));
  return () => browserOn(server);
}

/** An item for the shared list. */
export const add = { doc: "list/1", kind: "an-item", fields: { text: "milk" } };

/** Sam's invitation opened, and Sam signed in by the stand-in's `sam`. */
export async function samSignsIn(browser: ReturnType<typeof browserOn>) {
  const invited = await browser.go("/in/second");
  expect(invited.status).toBe(302);
  expect(invited.headers.get("location")).toBe("/sign-in");
  const signed = await browser.go("/sign-in?as=sam");
  expect(signed.status).toBe(302);
  expect(signed.headers.get("location")).toBe("/");
  return signed;
}

export const GUEST_TABLES = `
  create table guest_pass (id integer primary key, token unique not null);
  create table brochure (id integer primary key, name text not null, file text);
`;
/** Guests who come in by a link of the app's own, and a brochure anyone may read. */
export const GUEST_SQL = `  create view link (token, who, agent) as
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

/** An app whose people sign in by the stand-in, and whose guests come in by a link; with `more` routes. */
export function startGuestApp(options: CatboatOptions = {}, more?: (s: Catboat) => object) {
  const db = peopled(GUEST_SQL, GUEST_TABLES);
  db.run(`insert into guest_pass (id, token) values (1, encrypt('guest-one'))`);
  const store = sqliteDocStore(db, { secret: "a key" });
  const s = catboat(store, "a key", sessions(store, standIn), undefined, options);
  const guest = s.page("/guest", () => new Response('<catboat-doc doc="guest/1"></catboat-doc>'), { guest: true });
  return { db, s, browser: browsers(s, { ...guest, ...more?.(s) }) };
}
