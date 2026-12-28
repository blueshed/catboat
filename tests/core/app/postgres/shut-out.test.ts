// A page goes on while its link or session is good, and is shut before the next change once it isn't, on each kind of store:
// where the app has links of its own, where only time has ended it, and where its member is taken away as they sign in.
import { afterEach, expect, setSystemTime, test } from "bun:test";

import { app, database, snapshotApp } from "../../../../src/app/app.ts";
import type { SessionOptions, SignIn } from "../../../../src/features/people/sign-in/sign-in.ts";
import type { Catboat } from "../../../../src/runtime/loop.ts";
import { hooksOf } from "../../../../src/store/store.ts";
import { loadPg, onPostgres, pgTest } from "../../../pg.ts";
import { until } from "../../../until.ts";
import { memoryObjects } from "../../store/snapshot/memory-objects.ts";

const { sql, fresh } = onPostgres();
const ROOT = "root-shut-out";
const MINUTE = 60_000;
afterEach(() => void setSystemTime());

/** Notes, and customers, who each have a link of their own that they may change, and that may have an end. */
const LITE = `create table note (id integer primary key, text text not null);
  create view doc_notes (who, doc, kind, key, fields) as
    select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from asks a, note n;
  create trigger add_note instead of insert on doc_notes begin
    insert into note (text) values (new.fields ->> 'text');
  end;
  create table customer (id integer primary key, token text not null, ends real);
  insert into customer values (1, 'ann', null), (2, 'bob', null);
  create view link (token, who, agent) as select token, who, agent from member_links
    union all select token, 'customer/' || id, 0 from customer where ends is null or ends > julianday('now');
  create view doc_me (who, doc, kind, key, fields) as
    select 'customer/' || c.id, 'me', 'a-customer', c.id, json_object('token', c.token, 'notes', (select count(*) from note))
    from customer c;
  create trigger change_me instead of update on doc_me begin
    update customer set token = new.fields ->> 'token' where id = old.key;
  end;`;
const PG = `create table note (id serial primary key, text text not null);
  create view doc_notes (who, doc, kind, key, fields) as
    select a.who, 'notes'::text, 'a-note'::text, n.id, jsonb_build_object('text', n.text) from asks a cross join note n;
  create function add_note() returns trigger language plpgsql as $$ begin
    insert into note (text) values (new.fields ->> 'text'); return new; end $$;
  create trigger add_note instead of insert on doc_notes for each row execute function add_note();
  create table customer (id integer primary key, token text not null, ends timestamptz);
  insert into customer values (1, 'ann', null), (2, 'bob', null);
  create view link (token, who, agent) as select token, who, agent from member_links
    union all select token, 'customer/' || id, 0 from customer where ends is null or ends > now();
  create view doc_me (who, doc, kind, key, fields) as
    select 'customer/' || c.id, 'me'::text, 'a-customer'::text, c.id,
      jsonb_build_object('token', c.token, 'notes', (select count(*) from note))
    from customer c;
  create function change_me() returns trigger language plpgsql as $$ begin
    update customer set token = new.fields ->> 'token' where id = old.key; return new; end $$;
  create trigger change_me instead of update on doc_me for each row execute function change_me();`;

type Options = { signIn?: SignIn; session?: SessionOptions };
/** An app that is served. `run` is SQL that its code writes, and `schema` its schema, on PostgreSQL. */
type Running = { s: Catboat; url: URL; run: (text: string) => Promise<unknown>; schema: string };

function served(s: Catboat, run: Running["run"], stop: () => Promise<void>, schema = "") {
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  const close = () => server.stop(true).then(stop);
  return { s, url: server.url, run, schema, close };
}
async function onPg(walk: (on: Running) => Promise<void>, options: Options = {}) {
  const { postgresApp } = await loadPg();
  const schema = fresh();
  const { s, store, stop } = await postgresApp(sql, { shop: PG }, { schema, root: ROOT, ...options });
  const on = served(s, (text) => store.mutate((tx) => tx.unsafe(text)), stop, schema);
  await walk(on).finally(on.close);
}
function onEach(name: string, walk: (on: Running) => Promise<void>, options: Options = {}) {
  test(`${name}, on SQLite`, async () => {
    const { s } = app(database(":memory:"), { shop: LITE }, { root: ROOT, ...options });
    const on = served(s, async (text) => void s.db.run(text), s.drain);
    await walk(on).finally(on.close);
  });
  test(`${name}, on a snapshot`, async () => {
    // a lease long enough for the clock to be moved
    const own = { root: ROOT, signals: false, snapshot: { leaseTtlMs: 24 * 60 * MINUTE } };
    const { s, store, stop } = await snapshotApp(memoryObjects().store, { shop: LITE }, { ...own, ...options });
    const on = served(s, (text) => store.mutate((db) => void db.run(text)), stop);
    await walk(on).finally(on.close);
  });
  pgTest(`${name}, on PostgreSQL`, () => onPg(walk, options));
}

/** A page that came by a cookie, with a doc open, and what it has heard since. */
async function pageOn({ url }: Running, cookie: string, doc: string) {
  // @ts-expect-error Bun's WebSocket takes headers
  const ws = new WebSocket(new URL("/live", url), { headers: { cookie } });
  const heard: Record<string, any>[] = [];
  ws.onmessage = (e) => heard.push(JSON.parse(e.data));
  ws.onclose = (e) => heard.push({ closed: e.code });
  await new Promise((resolve) => (ws.onopen = resolve));
  const say = (message: object) => ws.send(JSON.stringify(message));
  say({ open: doc });
  await until(() => heard.length, `${doc} is opened`);
  heard.length = 0;
  return { heard, say, next: async () => (await until(() => heard.length, "it hears"), heard.splice(0)) };
}
const add = (text: string) => ({ doc: "notes", kind: "a-note", fields: { text } });

onEach("a customer who changes their own link goes on, and their other page is shut", async (on) => {
  const [mine, other, bobs] = [
    await pageOn(on, "link=ann", "me"),
    await pageOn(on, "link=ann", "me"),
    await pageOn(on, "link=bob", "me"),
  ];
  for (const [mark, token] of ["second", "third"].entries()) {
    mine.say({ doc: "me", kind: "a-customer", key: 1, fields: { token }, mark });
    await until(() => mine.heard.some((said) => said.done === mark || said.closed), "it is answered");
    expect(mine.heard.splice(0)).toMatchObject([{ fields: { token } }, { done: mark }]);
  }
  expect(await other.next()).toEqual([{ closed: 4401 }]);
  expect(bobs.heard).toEqual([]);
  expect([await on.s.whoHas("ann"), await on.s.whoHas("third")]).toEqual([null, "customer/1"]);
});

onEach("a customer's page hears no more once their link's time is up, with nothing written to it", async (on) => {
  const [anns, bobs] = [await pageOn(on, "link=ann", "me"), await pageOn(on, "link=bob", "me")];
  await on.run(
    `update customer set ends = ${on.schema ? "now() + interval '400 ms'" : "julianday('now') + 0.4 / 86400"} where id = 1`,
  );
  await on.s.write(1, add("before"));
  expect(await anns.next()).toMatchObject([{ fields: { notes: 1 } }]);
  await bobs.next();
  await until(async () => (await on.s.whoHas("ann")) == null, "its time is up");
  await on.s.write(1, add("after"));
  expect(await anns.next()).toEqual([{ closed: 4401 }]);
  expect(await bobs.next()).toMatchObject([{ fields: { notes: 2 } }]);
});

pgTest("the links, or sessions, of all the pages open are one question to PostgreSQL, however many there are", () =>
  onPg(async (on) => {
    const { links } = hooksOf(on.s.store)!;
    const queries: string[] = [];
    await sql.begin(async (tx) => {
      await tx.unsafe(`set local search_path to ${on.schema}`);
      const counted = new Proxy(tx, {
        get: (its, name) =>
          name === "unsafe" ? (text: string, of: unknown[]) => (queries.push(text), its.unsafe(text, of)) : undefined,
      });
      const all = ["ann", "bob", "nobody", "ann", ROOT];
      expect(await Promise.all(all.map(async (link) => links.who(link, false, true, counted)))).toEqual([
        ...["customer/1", "customer/2", null, "customer/1"],
        1,
      ]);
      expect(queries.splice(0)).toHaveLength(1);
      // where people sign in with accounts, a guest's link is looked up more closely
      expect(await Promise.all(all.map(async (link) => links.guestWhose(link, counted)))).toEqual([
        ...["customer/1", "customer/2", null, "customer/1", null],
      ]);
      expect(queries.splice(0)).toHaveLength(3);
      const { auth } = on.s.store;
      expect(await Promise.all(all.map(async (session) => auth.findSession(session, 0, 0, counted)))).toEqual(
        all.map(() => null),
      );
      expect(queries).toHaveLength(1);
    });
  }),
);

const signIn: SignIn = {
  routes: (signedIn) => ({
    "/sign-in": (req) => signedIn(req, { issuer: "stand-in", subject: new URL(req.url).searchParams.get("as") ?? "" }),
  }),
};
const get = ({ url }: Running, path: string, cookie = "") =>
  fetch(new URL(path, url), { redirect: "manual", headers: { cookie } });
/** Sign in, by an invitation if this is the first time. Answers the status, and the session's cookie. */
async function signedIn(on: Running, as: string, invitation?: string) {
  const invited = invitation && (await get(on, invitation)).headers.getSetCookie()[0]!.split(";")[0];
  const answer = await get(on, `/sign-in?as=${as}`, invited);
  const cookie = answer.headers.getSetCookie().find((one) => one.startsWith("session="));
  return { status: answer.status, cookie: cookie?.split(";")[0] ?? "" };
}

for (const [limit, session, lasts] of [
  ["it lasts", { hours: 1, idleMinutes: 0 }, 60 * MINUTE],
  ["it may be idle", { days: 30, idleMinutes: 30 }, 30 * MINUTE],
] as const)
  onEach(
    `a page left open longer than ${limit} is shut before the next change, and one signed in since isn't`,
    async (on) => {
      const start = Date.now();
      const first = await pageOn(on, (await signedIn(on, "peter", `/in/${ROOT}`)).cookie, "notes");
      setSystemTime(start + lasts / 2);
      const second = await pageOn(on, (await signedIn(on, "peter")).cookie, "notes");
      setSystemTime(start + lasts - MINUTE);
      await on.s.write(1, add("before"));
      for (const page of [first, second]) expect(await page.next()).toMatchObject([{ fields: { text: "before" } }]);
      setSystemTime(start + lasts + MINUTE);
      await on.s.write(1, add("after"));
      expect(await first.next()).toEqual([{ closed: 4401 }]);
      expect(await second.next()).toMatchObject([{ fields: { text: "after" } }]);
    },
    { signIn, session },
  );

for (const [when, table] of [
  ["before the member's row goes", "catboat_account"],
  ["after it, and before that is kept", "member"],
] as const)
  pgTest(`a member can be taken away as they sign in, ${when}, and has no session, on PostgreSQL`, () =>
    onPg(
      async (on) => {
        const { s, schema } = on;
        await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
        const sam = (await s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
        expect((await signedIn(on, "sam", String(sam.fields!.path))).status).toBe(302);
        // the removal stops there for a while, and says so by a lock that anyone can see
        await sql.unsafe(`create function ${schema}.wait() returns trigger language plpgsql as $$ begin
            perform pg_advisory_xact_lock(hashtext('${schema} waits')); perform pg_sleep(0.3); return old; end $$;
          create trigger a_wait after delete on ${schema}.${table} for each row execute function ${schema}.wait()`);
        const isWaiting = async () => {
          const [row] = await sql`select pg_try_advisory_xact_lock(hashtext(${`${schema} waits`})) as free`;
          return !(row as { free: boolean }).free;
        };
        const removed = s.write(1, { doc: "members", kind: "a-member", key: sam.key, fields: null });
        await until(isWaiting, "the removal has begun");
        const again = await signedIn(on, "sam");
        await removed;
        expect(again).toEqual({ status: 403, cookie: "" });
        expect((await s.read(1, "members")).filter((t) => t.kind === "a-member")).toHaveLength(1);
      },
      { signIn },
    ),
  );
