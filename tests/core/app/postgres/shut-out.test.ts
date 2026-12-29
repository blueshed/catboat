// A page goes on while its link or session is good, and is shut before the next change once it isn't, on each kind of store:
// where the app has links of its own, where only time has ended it, and where its member is taken away as they sign in.
import { afterEach, expect, setSystemTime, spyOn, test } from "bun:test";

import { app, database, snapshotApp } from "../../../../src/app/app.ts";
import { catboat } from "../../../../src/features/people/catboat.ts";
import type { SessionOptions, SignIn } from "../../../../src/features/people/sign-in/sign-in.ts";
import type { Catboat } from "../../../../src/runtime/loop.ts";
import { waitFor } from "../../../../src/store/in-write.ts";
import { hooksOf, type Moment } from "../../../../src/store/store.ts";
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
type Running = {
  s: Catboat;
  url: URL;
  run: (text: string) => Promise<unknown>;
  stop: () => Promise<void>;
  /** Settles once the server has heard this many messages more, from any page, and had time to ask whose they are. */
  hears: (more: number, say: () => void) => Promise<void>;
  /** The notes that were kept, asked once it has stopped. */
  kept: () => Promise<string[]>;
  schema: string;
};

function served(s: Catboat, { schema = "", ...its }: Pick<Running, "run" | "stop" | "kept"> & { schema?: string }) {
  const guest = s.page("/guest", () => new Response("<catboat-doc doc=me></catboat-doc>"), { guest: true });
  let heard = 0;
  const message: typeof s.websocket.message = (ws, text) => {
    heard++;
    return s.websocket.message(ws, text);
  };
  const websocket = { ...s.websocket, message };
  const server = Bun.serve({ port: 0, routes: { ...s.routes, ...guest }, websocket });
  const hears = async (more: number, say: () => void) => {
    const all = heard + more;
    say();
    await until(() => heard >= all, "the server hears it");
    await Bun.sleep(30);
  };
  const close = () => server.stop(true).then(its.stop);
  return { s, url: server.url, schema, ...its, hears, close };
}
async function onPg(walk: (on: Running) => Promise<void>, options: Options = {}, shop = PG) {
  const { postgresApp } = await loadPg();
  const schema = fresh();
  const { s, store, stop } = await postgresApp(sql, { shop }, { schema, root: ROOT, ...options });
  const on = served(s, {
    run: (text) => store.mutate((tx) => tx.unsafe(text)),
    stop,
    kept: async () => texts(await sql.unsafe(`select text from ${schema}.note order by id`)),
    schema,
  });
  await walk(on).finally(on.close);
}
const texts = (rows: unknown[]) => (rows as { text: string }[]).map(({ text }) => text);
function onEach(name: string, walk: (on: Running) => Promise<void>, options: Options = {}) {
  test(`${name}, on SQLite`, async () => {
    const { s } = app(database(":memory:"), { shop: LITE }, { root: ROOT, ...options });
    const kept = async () => texts(s.db.query(`select text from note order by id`).all());
    const on = served(s, { run: async (text) => void s.db.run(text), stop: s.drain, kept });
    await walk(on).finally(on.close);
  });
  test(`${name}, on a snapshot`, async () => {
    // a lease long enough for the clock to be moved
    const own = { root: ROOT, signals: false, snapshot: { leaseTtlMs: 24 * 60 * MINUTE } };
    const { store: objects } = memoryObjects();
    const start = () => snapshotApp(objects, { shop: LITE }, { ...own, ...options });
    const { s, store, stop } = await start();
    const kept = async () => {
      const again = await start();
      const notes = await again.s.read(1, "notes");
      await again.stop();
      return texts(notes.map(({ fields }) => fields));
    };
    const on = served(s, { run: (text) => store.mutate((db) => void db.run(text)), stop, kept });
    await walk(on).finally(on.close);
  });
  pgTest(`${name}, on PostgreSQL`, () => onPg(walk, options));
}

/** A page that came by a cookie, with a doc open, and what it has heard since. */
async function pageOn({ url }: Running, cookie: string, doc: string, path = "/live") {
  // @ts-expect-error Bun's WebSocket takes headers
  const ws = new WebSocket(new URL(path, url), { headers: { cookie } });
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

onEach("a page is shut once its link is somebody else's, before it hears whose", async (on) => {
  const [anns, bobs] = [await pageOn(on, "link=ann", "me"), await pageOn(on, "link=bob", "me")];
  await on.run(`update customer set token = case id when 1 then 'fresh' else 'ann' end`);
  await on.s.write(1, add("after"));
  expect([await anns.next(), await bobs.next()]).toEqual([[{ closed: 4401 }], [{ closed: 4401 }]]);
  expect([await on.s.whoHas("fresh"), await on.s.whoHas("ann")]).toEqual(["customer/1", "customer/2"]);
});

onEach("a customer's page hears no more once their link's time is up, with nothing written to it", async (on) => {
  const [anns, bobs] = [await pageOn(on, "link=ann", "me"), await pageOn(on, "link=bob", "me")];
  await on.run(
    `update customer set ends = ${on.schema ? "now() + interval '2 s'" : "julianday('now') + 2.0 / 86400"} where id = 1`,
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

pgTest("whose one link or session is, asked for alone, is what it is asked for among others, until it ends", () =>
  onPg(async (on) => {
    const { links } = hooksOf(on.s.store)!;
    const { auth } = on.s.store;
    await auth.createSession("one", "sid-1", 1, 1000, 0, 0);
    await auth.createSession("two", "sid-2", 1, 2000, 0, 0);
    const whose = (link: string, tx?: unknown) => links.who(link, false, true, tx);
    const member = async (session: string, madeAfter: number, tx?: unknown) =>
      (await auth.findSession(session, madeAfter, 0, tx))?.sid ?? null;
    /** Each asked for alone, and then all at the same moment in one transaction. */
    const both = async (madeAfter: number) => {
      const all = (tx?: unknown): (() => Promise<unknown>)[] => [
        ...["ann", "bob", "it's, \"nobody\"'s"].map((link) => async () => whose(link, tx)),
        ...["one", "two"].map((session) => () => member(session, madeAfter, tx)),
      ];
      const alone: unknown[] = [];
      for (const ask of all()) alone.push(await ask());
      const together = await hooksOf(on.s.store)!.atOneMoment(
        ({ tx }) => waitFor(Promise.all(all(tx).map((ask) => ask()))),
        (answers) => answers,
      );
      expect(together).toEqual(alone);
      return alone;
    };
    expect(await both(0)).toEqual(["customer/1", "customer/2", null, "sid-1", "sid-2"]);
    await on.run(`update customer set ends = now() where id = 1`);
    expect(await both(1000)).toEqual([null, "customer/2", null, null, "sid-2"]);
    await auth.deleteSession("two");
    await on.run(`update customer set token = 'other' where id = 2`);
    expect(await both(0)).toEqual([null, null, null, "sid-1", null]);
  }),
);

onEach("a page's HTML isn't filled for somebody who was shut out as it was", async (on) => {
  const page = (token: string) => fetch(new URL("/guest", on.url), { headers: { cookie: `link=${token}` } });
  expect(await (await page("ann")).text()).toContain("ann");
  const hooks = hooksOf(on.s.store)!;
  const { ask } = hooks;
  hooks.ask = async (...of) => {
    hooks.ask = ask;
    await on.run("update customer set token = 'the new one' where id = 1");
    return ask(...of);
  };
  expect(await (await page("ann")).text()).not.toContain("the new one");
});

pgTest("a page is shut once the app's own clock on members' links ends its link, on PostgreSQL", () => {
  const ends = Date.now() + 1500;
  const shop = PG.replace(
    "from member_links\n",
    `from member_links where statement_timestamp() + length(token) * interval '0' < '${new Date(ends).toISOString()}'::timestamptz\n`,
  ).replace(" where ends is null or ends > now()", "");
  return onPg(
    async (on) => {
      const ada = await pageOn(on, `link=${ROOT}`, "notes");
      await on.s.write(1, add("before"));
      expect(await ada.next()).toMatchObject([{ fields: { text: "before" } }]);
      await Bun.sleep(ends - Date.now() + 100); // its time comes, with nothing written that says so
      await on.s.write(1, add("after"));
      expect(await ada.next()).toEqual([{ closed: 4401 }]);
    },
    {},
    shop,
  );
});

pgTest(
  "where a provider's SQL fails for one page, that page alone is shut, and the others are told, on PostgreSQL",
  async () => {
    const { postgresApp, openPostgresDocStore } = await loadPg();
    const schema = fresh();
    const made = await postgresApp(sql, { shop: PG }, { schema, root: ROOT });
    await sql.unsafe(`create table ${schema}.session (id text primary key, who text not null);
    insert into ${schema}.session values ('a', '1'), ('b', '1'), ('c', '1')`);
    const store = await openPostgresDocStore(sql, { schema });
    const whoAsync = async (session: string, tx: unknown) => {
      const [found] = await ((tx as typeof sql) ?? sql).unsafe(
        `select who::integer from ${schema}.session where id = $1`,
        [session],
      );
      return (found as { who: number } | undefined)?.who ?? null;
    };
    const s = catboat(store, "", { cookie: "own", who: () => null, whoAsync }, undefined, { guestLinks: false });
    const on = served(s, { run: async (text) => sql.unsafe(text), stop: s.drain, kept: async () => [], schema });
    const error = spyOn(console, "error").mockImplementation(() => {});
    try {
      const [first, ...others] = [
        await pageOn(on, "own=a", "notes"),
        await pageOn(on, "own=b", "notes"),
        await pageOn(on, "own=c", "notes"),
      ];
      await on.run(`update ${schema}.session set who = 'not a number' where id = 'a'`);
      for (const text of ["one", "two"]) {
        await s.write(1, add(text));
        for (const page of others) expect(await page.next()).toMatchObject([{ fields: { text } }]);
      }
      expect(await first.next()).toEqual([{ closed: 4401 }]);
    } finally {
      error.mockRestore();
      await on.close();
      await store.close();
      await made.stop();
    }
  },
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

/** Count the times a store is asked for a session. */
pgTest("a session is over at the first telling after it ends, however it ended, on PostgreSQL", () =>
  onPg(
    async (on) => {
      const start = Date.now();
      const first = await pageOn(on, (await signedIn(on, "peter", `/in/${ROOT}`)).cookie, "notes");
      const second = await pageOn(on, (await signedIn(on, "peter")).cookie, "notes");
      const third = await pageOn(on, (await signedIn(on, "peter")).cookie, "notes");
      for (const text of ["one", "two"]) {
        await on.s.write(1, add(text));
        for (const page of [first, second, third]) expect(await page.next()).toMatchObject([{ fields: { text } }]);
      }

      // one is ended by another program, which says only that the table was written
      const sessions = `${on.schema}.catboat_session`;
      await sql.unsafe(`delete from ${sessions} where token = (select token from ${sessions} order by made limit 1)`);
      expect(await first.next()).toEqual([{ closed: 4401 }]);
      // another was used on another server, and so outlasts the time that was known for it
      await sql.unsafe(`update ${sessions} set used = ${start + 20 * MINUTE}
        where token = (select token from ${sessions} order by made limit 1)`);
      setSystemTime(start + 31 * MINUTE);
      await on.s.write(1, add("three"));
      expect(await second.next()).toMatchObject([{ fields: { text: "three" } }]);
      expect(await third.next()).toEqual([{ closed: 4401 }]);
      setSystemTime(start + 51 * MINUTE);
      await on.s.write(1, add("four"));
      expect(await second.next()).toEqual([{ closed: 4401 }]);
    },
    { signIn },
    // a guest's link that may end by the clock has every page asked after
    PG.replace(" where ends is null or ends > now()", ""),
  ),
);

pgTest("a guest's page is shut once their link is changed, where people sign in with accounts, on PostgreSQL", () =>
  onPg(
    async (on) => {
      const { links } = hooksOf(on.s.store)!;
      expect(await links.guestWhose("ann")).toBe("customer/1");
      const page = await pageOn(on, "", "me", "/_live/guest?link=ann");
      await on.run(`update customer set token = 'other' where id = 1`);
      expect(await page.next()).toEqual([{ closed: 4401 }]);
    },
    { signIn },
  ),
);

pgTest("a member with an account can be deleted from `member` itself, on PostgreSQL, and on a store from before", () =>
  onPg(
    async (on) => {
      const { s, schema } = on;
      const { postgresApp } = await loadPg();
      const remove = async (name: string) => {
        await s.write(1, { doc: "members", kind: "a-member", fields: { name } });
        const its = (await s.read(1, "members")).find((t) => t.fields?.name === name)!;
        const { cookie } = await signedIn(on, name, String(its.fields!.path));
        const page = await pageOn(on, cookie, "notes");
        // a link is taken away by whoever removes its member, on every store
        await on.run(`delete from catboat_link where member = ${its.key}; delete from member where id = ${its.key}`);
        expect(await page.next()).toEqual([{ closed: 4401 }]);
      };
      await remove("Sam");
      // as 0.5.1 made it
      await sql.unsafe(`drop trigger catboat_member_gone on ${schema}.member;
        create trigger catboat_member_gone after delete on ${schema}.member
          for each row execute function ${schema}.catboat_member_gone_fn()`);
      await expect(remove("Ann")).rejects.toThrow("violates foreign key");
      const again = await postgresApp(sql, { shop: PG }, { schema, root: ROOT, signIn });
      await again.stop();
      await remove("Bob");
    },
    { signIn },
  ),
);

pgTest(
  "SQL of another program that takes away all of a member as they sign in doesn't wait for them, and they for it, on PostgreSQL",
  () =>
    onPg(
      async (on) => {
        const { s, schema } = on;
        await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
        const sam = (await s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
        await signedIn(on, "sam", String(sam.fields!.path));
        const signing = await sql.begin(async (tx) => {
          await tx.unsafe(`set local search_path to ${schema}; delete from catboat_account where member = ${sam.key}`);
          const answer = signedIn(on, "sam");
          await until(async () => {
            const [row] = await sql`select count(*)::int as waiting from pg_stat_activity
            where datname = current_database() and wait_event_type = 'Lock'`;
            return (row as { waiting: number }).waiting > 0;
          }, "the sign-in waits for it");
          for (const table of ["catboat_session", "catboat_link"])
            await tx.unsafe(`delete from ${table} where member = ${sam.key}`);
          await tx.unsafe(`delete from member where id = ${sam.key}`);
          return { answer };
        });
        expect(await signing.answer).toEqual({ status: 403, cookie: "" });
      },
      { signIn },
    ),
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

for (const isFirst of [true, false])
  pgTest(
    `SQL of another program can take a member away as they sign in ${isFirst ? "for the first time" : "again"}, on PostgreSQL`,
    () =>
      onPg(
        async (on) => {
          const { s, schema } = on;
          await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
          const sam = (await s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
          const path = String(sam.fields!.path);
          if (!isFirst) await signedIn(on, "sam", path);
          const isWaiting = async () => {
            const [row] = await sql`select count(*)::int as waiting from pg_stat_activity
              where datname = current_database() and wait_event_type = 'Lock'`;
            return (row as { waiting: number }).waiting > 0;
          };
          // it takes no turn with the app's writes, and has not kept what it did when the sign-in comes
          const signing = await sql.begin(async (tx) => {
            await tx.unsafe(`set local search_path to ${schema};
              delete from catboat_link where member = ${sam.key}; delete from member where id = ${sam.key}`);
            const answer = signedIn(on, "sam", isFirst ? path : undefined);
            await until(isWaiting, "the sign-in waits for it");
            return { answer };
          });
          expect(await signing.answer).toEqual({ status: 403, cookie: "" });
        },
        { signIn },
      ),
  );

pgTest(
  "SQL of another program can invite a member again as they sign in, and the old account makes no session, on PostgreSQL",
  () =>
    onPg(
      async (on) => {
        const { s, schema } = on;
        await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
        const sam = (await s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
        expect((await signedIn(on, "sam", String(sam.fields!.path))).status).toBe(302);
        let isAnswered = false;
        const isWaitingOrDone = async () => {
          const [row] = await sql`select count(*)::int as waiting from pg_stat_activity
          where datname = current_database() and wait_event_type = 'Lock'`;
          return isAnswered || (row as { waiting: number }).waiting > 0;
        };
        const signing = await sql.begin(async (tx) => {
          await tx.unsafe(`set local search_path to ${schema};
          delete from catboat_account where member = ${sam.key}; delete from catboat_session where member = ${sam.key}`);
          const answer = signedIn(on, "sam").finally(() => (isAnswered = true));
          await until(isWaitingOrDone, "the sign-in waits for it");
          return { answer };
        });
        expect(await signing.answer).toEqual({ status: 403, cookie: "" });
        expect(await sql.unsafe(`select 1 from ${schema}.catboat_session where member = ${sam.key}`)).toHaveLength(0);
      },
      { signIn },
    ),
);

onEach(
  "a member who is invited again as they sign in isn't let in by the account they had",
  async (on) => {
    const { s } = on;
    await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
    const sam = async () => (await s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
    const { key, fields } = await sam();
    expect((await signedIn(on, "sam", String(fields!.path))).status).toBe(302);
    // whose the account is has been asked, and its session is to be made
    const { auth } = s.store;
    const createSession = auth.createSession.bind(auth);
    auth.createSession = async (...session) => {
      auth.createSession = createSession;
      await s.write(1, { doc: "members", kind: "a-member", key, fields: { rebind: 1 } });
      return createSession(...session);
    };
    expect(await signedIn(on, "sam")).toEqual({ status: 403, cookie: "" });
    // and the new invitation is for another account
    expect((await signedIn(on, "sam's other", String((await sam()).fields!.path))).status).toBe(302);
    expect((await signedIn(on, "sam")).status).toBe(403);
  },
  { signIn },
);

/** Do something once, as the core is next answered, before it hears the answer. */
function atNext(s: Catboat, question: "write" | "atOneMoment", then: () => unknown) {
  const hooks = hooksOf(s.store) as unknown as Record<string, (...asked: unknown[]) => unknown>;
  const ask = hooks[question]!;
  hooks[question] = async (...asked) => {
    hooks[question] = ask;
    // what comes as a moment is read isn't in it, and comes after: so this comes just before
    if (question === "atOneMoment") await then();
    const answer = await ask(...asked);
    if (question === "write") await then();
    return answer;
  };
}
/** Do something once the next docs that are told have been read, and before the pages are asked after. */
function onceRead(s: Catboat, then: () => void) {
  const hooks = hooksOf(s.store)!;
  const { atOneMoment } = hooks;
  const watched = (at: Moment): Moment => ({
    ...at,
    ask: (...of) => (then(), at.ask(...of)),
    apart: (work) => at.apart((inner) => work(watched(inner))),
  });
  hooks.atOneMoment = (work, then) => {
    hooks.atOneMoment = atOneMoment;
    return atOneMoment((at) => work(watched(at)), then);
  };
}
const said = (heard: Record<string, any>[]) => heard.map(({ fields, done, closed }) => fields?.text ?? done ?? closed);

/** Three pages: Peter's, whose session ends first, Sam's, and Peter's on another browser. `end` is the time that first one ends at. */
async function threePages(on: Running) {
  const start = Date.now();
  const first = await pageOn(on, (await signedIn(on, "peter", `/in/${ROOT}`)).cookie, "notes");
  await on.s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const sam = (await on.s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
  setSystemTime(start + 30 * MINUTE);
  const sams = await pageOn(on, (await signedIn(on, "sam", String(sam.fields!.path))).cookie, "notes");
  const second = await pageOn(on, (await signedIn(on, "peter")).cookie, "notes");
  setSystemTime(start + 59 * MINUTE);
  return { first, sams, second, sam: sam.key, endFirst: () => void setSystemTime(start + 61 * MINUTE) };
}
const accounts = { signIn, session: { hours: 1, idleMinutes: 0 } };

for (const stops of [false, true])
  onEach(
    `a session that ends among writes made together has none of its own made after${stops ? ", on a server that is stopping" : ""}`,
    async (on) => {
      const { first, sams, second, endFirst } = await threePages(on);
      let stopping: Promise<void> | undefined;
      // while one is made, three more are heard, to be made together
      atNext(on.s, "write", async () => {
        for (const [mark, page] of [second, first, sams].entries()) {
          await on.hears(1, () => page.say({ ...add(`by ${mark}`), mark }));
        }
        atNext(on.s, "write", () => {
          endFirst();
          if (stops) stopping = on.stop();
        });
      });
      await on.s.write(1, add("before"));
      if (stops) {
        await until(() => !!stopping, "it is told to stop");
        await stopping;
        expect(await on.kept()).toEqual(["before", "by 0", "by 2"]);
        expect(JSON.stringify(first.heard)).not.toContain("by");
        return;
      }
      const hasHeard = ({ heard }: typeof first, ...all: unknown[]) => all.every((one) => said(heard).includes(one));
      await until(() => hasHeard(first, 4401) && hasHeard(second, 0, "by 2") && hasHeard(sams, 2), "all is told");
      expect(said(first.heard)).toEqual(["before", 4401]);
      // a slow machine makes, and tells, the last of them after the first is answered
      expect([
        ["before", "by 0", "by 2", 0],
        ["before", "by 0", 0, "by 2"],
      ]).toContainEqual(said(second.heard));
      expect(said(sams.heard)).toEqual(["before", "by 0", "by 2", 2]);
    },
    accounts,
  );

onEach(
  "a session whose time ends as a change is read for its page isn't sent it",
  async (on) => {
    const { first, second, endFirst } = await threePages(on);
    onceRead(on.s, endFirst);
    await on.s.write(1, add("one"));
    await until(() => first.heard.length && said(second.heard).includes("one"), "it is told");
    expect(said(first.heard)).toEqual([4401]);
  },
  accounts,
);

for (const [what, sql] of [
  ["a member is taken away", "delete from catboat_link where member = $; delete from member where id = $"],
  [
    "a member's link is replaced",
    "update catboat_link set token = 'other' where member = $; delete from catboat_session where member = $",
  ],
] as const)
  for (const stops of [false, true])
    onEach(
      `${what} as another's ended session is noticed, and both are shut${stops ? ", on a server that is stopping" : ""}`,
      async (on) => {
        const { first, sams, second, sam, endFirst } = await threePages(on);
        endFirst();
        let stopping: Promise<void> | undefined;
        atNext(on.s, "atOneMoment", async () => {
          if (stops) stopping = on.stop();
          await on.run(`${sql.replaceAll("$", String(sam))}; insert into note (text) values ('after')`);
        });
        await on.s.write(1, add("one"));
        await until(() => first.heard.length && sams.heard.length, "both are shut out");
        if (stops) {
          await stopping;
          expect((await on.kept()).toSorted()).toEqual(["after", "one"]);
          // a server that stops may have closed them by then, as it does every page: they are refused as they come back
          for (const { heard } of [first, sams]) expect([[4401], [1001]]).toContainEqual(said(heard));
          return;
        }
        await until(() => said(second.heard).includes("after"), "it is told");
        expect([said(first.heard), said(sams.heard)]).toEqual([[4401], [4401]]);
        expect(said(second.heard).toSorted()).toEqual(["after", "one"]);
      },
      accounts,
    );

onEach(
  "a customer's link that ends among writes made together is shut out, and one changed then goes on",
  async (on) => {
    const [anns, bobs] = [await pageOn(on, "link=ann", "me"), await pageOn(on, "link=bob", "me")];
    const change = (key: number, token: string) => ({
      doc: "me",
      kind: "a-customer",
      key,
      fields: { token },
      mark: key,
    });
    atNext(on.s, "write", async () => {
      await on.hears(1, () => bobs.say(change(2, "bob's new")));
      await on.hears(1, () => anns.say(change(1, "ann's new")));
      atNext(on.s, "write", () =>
        on.run(
          `update customer set ends = ${on.schema ? "now() - interval '1 s'" : "julianday('now') - 1"} where id = 1`,
        ),
      );
    });
    await on.s.write(1, add("before"));
    await until(() => anns.heard.at(-1)?.closed && bobs.heard.some(({ done }) => done), "all is told");
    expect(anns.heard.at(-1)).toEqual({ closed: 4401 });
    expect(JSON.stringify(anns.heard)).not.toContain("new");
    expect([await on.s.whoHas("bob"), await on.s.whoHas("bob's new")]).toEqual([null, "customer/2"]);
    await on.s.write(1, add("after"));
    await until(() => bobs.heard.some(({ fields }) => fields?.notes === 2), "Bob's page goes on");
  },
);
