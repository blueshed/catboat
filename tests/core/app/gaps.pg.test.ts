// What a write is answered, what a page that is shut out is sent, and what a stop leaves, whatever lands in between: tried at each
// step that the loop waits at, and not only at those where something went wrong once.
import { expect, jest, spyOn, test } from "bun:test";

import { app, database, snapshotApp } from "../../../src/app/app.ts";
import type { Told } from "../../../src/core/compare.ts";
import { isUnread } from "../../../src/core/delta.ts";
import { waitFor } from "../../../src/core/in-write.ts";
import type { Catboat } from "../../../src/core/loop.ts";
import { hearsNoWrites } from "../../../src/core/socket.ts";
import { hooksOf, type LocalDocStore } from "../../../src/core/store.ts";
import { Unchanged } from "../../../src/core/write.ts";
import { loadPg, onPostgres, pgTest, slowed } from "../../pg.ts";
import { until } from "../../until.ts";
import { memoryObjects } from "../snapshot/memory-objects.ts";

const { sql, fresh } = onPostgres();
const ROOT = "root-gaps";

// an agent isn't sent `keep` by a write that leaves it. One that says "breaks" makes the view fail, and the next mends it
const LITE = `create table pair (id integer primary key, text text not null, keep text not null default 'kept');
  create table fault (text text not null);
  insert into fault values ('{}');
  create view doc_pairs (who, doc, kind, key, fields) as
    select a.who, 'pairs', 'a-pair', p.id, json_object('is', p.text, 'keep', p.keep) from asks a, pair p
    union all
    select a.who, 'pairs', 'a-fault', 1, json(f.text) from asks a, fault f;
  create trigger add_pair instead of insert on doc_pairs begin
    insert into pair (text) values (new.fields ->> 'is');
  end;
  create trigger change_pair instead of update on doc_pairs begin
    update pair set text = new.fields ->> 'is' where id = new.key;
    update fault set text = iif(new.fields ->> 'is' = 'breaks', 'not JSON', '{}');
  end;`;
const PG_VIEW = `create or replace view doc_pairs (who, doc, kind, key, fields) as
    select a.who, 'pairs'::text, 'a-pair'::text, p.id, jsonb_build_object('is', p.text, 'keep', p.keep)
    from asks a cross join pair p
    union all
    select a.who, 'pairs'::text, 'a-fault'::text, 1, f.text::jsonb from asks a cross join fault f;`;
const PG = `create table pair (id serial primary key, text text not null, keep text not null default 'kept');
  create table fault (text text not null);
  insert into fault values ('{}');
  ${PG_VIEW}
  create function add_pair() returns trigger language plpgsql as $$ begin
    insert into pair (text) values (new.fields ->> 'is'); return new; end $$;
  create trigger add_pair instead of insert on doc_pairs for each row execute function add_pair();
  create function change_pair() returns trigger language plpgsql as $$ begin
    update pair set text = new.fields ->> 'is' where id = new.key;
    update fault set text = case when new.fields ->> 'is' = 'breaks' then 'not JSON' else '{}' end;
    return new; end $$;
  create trigger change_pair instead of update on doc_pairs for each row execute function change_pair();`;

type On = { s: Catboat; run: (text: string) => Promise<unknown>; stop: () => Promise<void> };

function onEach(name: string, walk: (on: On) => Promise<void>, { lite, pg } = { lite: LITE, pg: PG }) {
  test(`${name}, on SQLite`, async () => walk(onSqlite(lite)));
  test(`${name}, on a snapshot`, async () => {
    const { s, store, stop } = await snapshotApp(memoryObjects().store, lite, { root: ROOT, signals: false });
    await walk({ s, run: (text) => store.mutate((db) => void db.run(text)), stop });
  });
  pgTest(`${name}, on PostgreSQL`, async () => {
    const { postgresApp } = await loadPg();
    const { s, store, stop } = await postgresApp(sql, pg, { schema: fresh(), root: ROOT });
    await walk({ s, run: (text) => store.mutate((tx) => tx.unsafe(text)), stop });
  });
}
function onSqlite(lite = LITE): On {
  const { s } = app(database(":memory:"), lite, { root: ROOT });
  return { s, run: (text) => (s.store as LocalDocStore).mutate((db) => void db.run(text)), stop: s.drain };
}

const add = (is: string) => ({ doc: "pairs", kind: "a-pair", fields: { is } });
const edit = (key: number, is: string) => ({ ...add(is), key });
const own = (told: Told[]) =>
  told.filter(({ who, doc }) => String(who) === "1" && doc === "pairs").map(({ key, fields }) => [key, fields?.is]);
const steps = async (n: number) => {
  for (let i = 0; i < n; i++) await Promise.resolve();
};
const refusal = (e: Error) => e.message;

/** What an agent is answered by an edit, and whether it is said to have failed. */
async function agentOn(s: Catboat) {
  const { mcp } = await import("../../../src/mcp/mcp.ts");
  await s.write(1, { doc: "members", kind: "a-link", fields: { name: "ada" } });
  const door = String((await s.read(1, "members")).find((t) => t.kind === "a-link")!.fields!.path);
  const answer = mcp(s, "") as unknown as (req: Request) => Promise<Response>;
  return async (key: number, is: string) => {
    const params = { name: "edit_thing", arguments: edit(key, is) };
    const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params });
    const req = Object.assign(new Request(new URL(door, "http://localhost"), { method: "POST", body }), {
      params: { token: door.split("/").pop()! },
    });
    const { result } = (await (await answer(req)).json()) as {
      result: { isError?: boolean; content: { text: string }[]; structuredContent: { things: Told[] } };
    };
    return {
      text: result.content[0]!.text,
      isError: !!result.isError,
      things: result.structuredContent?.things.sort((a, b) => Number(a.key) - Number(b.key)),
    };
  };
}

/** A page's socket, whose messages are given to the server straight. */
function pageOn(s: Catboat) {
  const sent: Record<string, unknown>[] = [];
  const closed: number[] = [];
  const ws = {
    data: { link: hooksOf(s.store)!.links.seal(ROOT)!, who: 1, docs: [] as string[] },
    readyState: WebSocket.OPEN as number,
    send: (text: string) => sent.push(JSON.parse(text)),
    subscribe() {},
    unsubscribe() {},
    close: (code: number) => {
      ws.readyState = WebSocket.CLOSING;
      closed.push(code);
    },
  };
  const say = async (message: object) => s.websocket.message(ws as never, JSON.stringify(message));
  return { ws: ws as never, sent, closed, say };
}

/** Hear what is published. A page hears only what is for it, and only while it is open. */
const publishTo = async (s: Catboat, publish: (topic: string, text: string) => unknown) =>
  (s.routes["/live"] as unknown as (...of: unknown[]) => unknown)(
    Object.assign(new Request("http://localhost/live"), { cookies: new Bun.CookieMap("") }),
    { publish, upgrade: () => true },
  );

onEach(
  "each of several writes at once is answered with its own, or with nothing where it can't be read",
  async (on) => {
    const { s, run, stop } = on;
    const error = spyOn(console, "error").mockImplementation(() => {});
    await run("insert into pair (text) values ('0'), ('0')");
    await s.open(1, "pairs");
    const told = await Promise.all(["f", "breaks", "h", "i"].map((is) => s.write(1, edit(1, is))));
    expect(told.map(own)).toEqual([[[1, "f"]], [], [], [[1, "i"]]]);
    await stop();
    error.mockRestore();
  },
);

onEach(
  "an agent is answered with all of what it changed, by its first edit too, or that it can't be read",
  async (on) => {
    const { s, run, stop } = on;
    const error = spyOn(console, "error").mockImplementation(() => {});
    await run("insert into pair (text) values ('0'), ('0')");
    const ask = await agentOn(s);
    const things = (key: number, is: string) => [{ kind: "a-pair", key, fields: { is, keep: "kept" } }];
    expect((await ask(1, "1")).things).toEqual(things(1, "1") as never);
    const unread = "it was written, and needn't be again, but pairs couldn't be read to say what changed";
    expect(await ask(1, "breaks")).toEqual({ text: unread, isError: false, things: [] });
    await s.write(1, edit(1, "mends"));
    expect((await ask(1, "3")).things).toEqual(things(1, "3") as never);
    await stop();
    error.mockRestore();
  },
);

test("whatever step the app's own SQL lands at, a write is answered with its own change, and an agent with all of it", async () => {
  const { s, stop } = onSqlite();
  s.db.run("insert into pair (text) values ('0'), ('0'), ('0')");
  const ask = await agentOn(s);
  await s.open(1, "pairs");
  // until all is told before it lands
  for (let [n, wasTold] = [0, false]; !wasTold; n++) {
    let isTold = false;
    // an agent whose first edit comes as what was written before isn't told
    s.db.run(`update pair set text = '${-n}' where id = 3`);
    const writing = [s.write(1, edit(1, `a${n}`)), s.write(1, edit(2, `b${n}`)), s.write(1, edit(1, `c${n}`))];
    const asked = ask(2, `d${n}`);
    void asked.then(() => (isTold = true));
    await steps(n);
    wasTold = isTold;
    s.db.run(`update pair set text = '${n}' where id = 3`);
    expect([n, (await Promise.all(writing)).map(own)]).toEqual([n, [[[1, `a${n}`]], [[2, `b${n}`]], [[1, `c${n}`]]]]);
    expect((await asked).things).toEqual([{ kind: "a-pair", key: 2, fields: { is: `d${n}`, keep: "kept" } }] as never);
  }
  await stop();
});

test("whatever step the app's own SQL lands at, a page that it shuts out is sent nothing written after", async () => {
  for (const goes of ["another page is shut out too", "it alone is"])
    for (let [n, isTold] = [0, false]; !isTold; n++) {
      const { s, run, stop } = onSqlite();
      for (const name of ["Sam", "Kit"]) await s.write(1, { doc: "members", kind: "a-member", fields: { name } });
      const [sam, kit] = ["Sam", "Kit"].map((name) => s.db.query(`select id from member where name = ?`).get(name)) as [
        { id: number },
        { id: number },
      ];
      const sent: unknown[] = [];
      const pages: ReturnType<typeof pageOn>[] = [];
      for (const { id } of [sam, kit]) {
        const page = pageOn(s);
        const { data } = page.ws as { data: { link: string; who: number } };
        Object.assign(data, {
          who: id,
          link: (s.db.query("select token from catboat_link where member = ?").get(id) as { token: string }).token,
        });
        const close = (page.ws as { close: (code: number) => void }).close;
        (page.ws as { close: (code: number) => void }).close = (code) => {
          close(code);
          s.websocket.close(page.ws);
        };
        s.websocket.open(page.ws);
        await page.say({ open: "pairs" });
        pages.push(page);
      }
      await publishTo(s, (topic, text) => sent.push([topic, text]));
      const shut = (id: number) => `update catboat_link set token = token || '-old' where member = ${id};`;
      const first = goes === "it alone is" ? "" : shut(kit.id);
      const writing = run(`${first} insert into pair (text) values ('1')`);
      await steps(n);
      isTold = sent.length > 0;
      s.db.run(`${shut(sam.id)} insert into pair (text) values ('SECRET')`);
      await writing;
      await s.changed();
      await until(() => pages[0]!.closed.length, `shut out, at step ${n}`);
      const theirs = sent.filter(([topic]: any) => topic === JSON.stringify([String(sam.id), "pairs"]));
      expect([goes, n, JSON.stringify(theirs).includes("SECRET")]).toEqual([goes, n, false]);
      await stop();
    }
});

/** Sam's page, with the pairs open, and what it is sent while it is. */
async function samsPage(s: Catboat) {
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const { key, fields } = (await s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
  const page = pageOn(s);
  const ws = page.ws as { data: object; readyState: number };
  Object.assign(ws.data, { who: key, link: hooksOf(s.store)!.links.seal(String(fields!.path).split("/").pop()!) });
  s.websocket.open(page.ws);
  await page.say({ open: "pairs" });
  const told: string[] = [];
  await publishTo(s, (topic, text) => {
    if (topic === JSON.stringify([String(key), "pairs"]) && ws.readyState === WebSocket.OPEN) told.push(text);
  });
  /** Take the link away, and then write as Sam. */
  const shutOut = async (run: On["run"]) => {
    await run(`delete from catboat_link where member = ${Number(key)}`);
    await s.write(Number(key), add("SECRET"));
  };
  return { ...page, told, shutOut };
}

onEach("a page is sent nothing that code wrote to its doc after it was shut out", async ({ s, run, stop }) => {
  for (let [n, isTold] = [0, false]; !isTold; n++) {
    const { told, closed, shutOut } = await samsPage(s);
    const writing = run("insert into pair (text) values ('before')").then(() => s.changed());
    void writing.then(() => (isTold = true));
    await steps(n);
    // on PostgreSQL what is waited for isn't a step
    if ("sql" in s.store) isTold = n > 20;
    await Promise.all([writing, shutOut(run)]);
    await until(() => closed.length, `shut out, at step ${n}`);
    expect([n, told.join().includes("SECRET")]).toEqual([n, false]);
    await run("delete from member where id <> 1");
  }
  await stop();
});

pgTest("nor by a telling that began before that, on PostgreSQL", async () => {
  const { postgresApp } = await loadPg();
  const schema = fresh();
  const { s, store, stop } = await postgresApp(sql, PG, { schema, root: ROOT });
  const run = (text: string) => store.mutate((tx) => tx.unsafe(text));
  const { told, closed, shutOut } = await samsPage(s);
  const [begun, goOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const hooks = hooksOf(s.store)!;
  const { atOneMoment } = hooks;
  hooks.atOneMoment = (work, then) => {
    hooks.atOneMoment = atOneMoment;
    return atOneMoment(function* (at) {
      yield* waitFor((at.tx as typeof sql)`select 1 from member`);
      begun.resolve();
      yield* waitFor(goOn.promise);
      return yield* work(at);
    }, then);
  };
  await run("insert into pair (text) values ('before')");
  await begun.promise;
  const shutting = shutOut(run);
  await until(
    async () => (await sql.unsafe(`select 1 from ${schema}.pair where text = 'SECRET'`)).length,
    "it is written",
  );
  goOn.resolve();
  await shutting;
  await until(() => closed.length, "shut out");
  expect(told.join()).toContain("before");
  expect(told.join()).not.toContain("SECRET");
  await stop();
});

pgTest("on PostgreSQL what is left for the commit is done there, and is in the answer", async () => {
  const { postgresApp } = await loadPg();
  // each trigger relies on being deferred: the receipt settles the pair after the pair's own trigger is through with it, and a line may
  // come before the receipt that it is of
  const defer = `create table receipt (id integer primary key, pair integer not null);
    create table line (receipt integer not null references receipt deferrable initially deferred);
    create function prepare() returns trigger language plpgsql as $$ begin
      if new.keep <> 'kept' then return null; end if;
      insert into line values (new.id);
      insert into receipt values (new.id, new.id);
      update pair set keep = 'prepared' where id = new.id; return null; end $$;
    create function settle() returns trigger language plpgsql as $$ begin
      update pair set keep = 'paid' where id = new.pair; return null; end $$;
    create constraint trigger prepare after update on pair initially deferred for each row execute function prepare();
    create constraint trigger settle after insert on receipt initially deferred for each row execute function settle();`;
  let isDown = false;
  const reads = slowed(sql, (how) => {
    if (!isDown || !String(how).startsWith("read only")) return;
    isDown = false; // the first is of the answer, and the next of what the pages are told
    throw new Error("not now");
  });
  const { s, store, stop } = await postgresApp(reads, `${PG} ${defer}`, { schema: fresh(), root: ROOT });
  await store.mutate((tx) => tx.unsafe("insert into pair (text) values ('0'), ('0'), ('0'), ('0')"));
  const page = pageOn(s);
  await page.say({ ...edit(1, "by a page"), mark: 1 });
  await s.write(1, edit(2, "by code"));
  const ask = await agentOn(s);
  const things = [{ kind: "a-pair", key: 3, fields: { is: "by an agent", keep: "paid" } }];
  expect((await ask(3, "by an agent")).things).toEqual(things as never);
  await s.open(1, "pairs");
  const told = await s.write(1, edit(4, "by code, open"));
  expect(told.map(({ key, fields }) => [key, fields])).toEqual([[4, { is: "by code, open", keep: "paid" }]]);
  // what can't be read once it is kept is kept all the same, and nothing is said of it
  isDown = true;
  const unread = await s.write(1, edit(2, "again"));
  expect([own(unread), isUnread(unread)]).toEqual([[], true]);
  expect(page.sent).toEqual([{ doc: "pairs", done: 1 }]);
  const keep = (await s.read(1, "pairs")).flatMap(({ fields }) => fields!.keep ?? []);
  expect(keep).toEqual(["paid", "paid", "paid", "paid"]);
  await stop();
});

pgTest("on PostgreSQL an answer is whole after a change to the views in the write itself", async () => {
  const { postgresApp } = await loadPg();
  const { s, store, stop } = await postgresApp(sql, PG, { schema: fresh(), root: ROOT });
  await store.mutate((tx) => tx.unsafe("insert into pair (text) values ('0'), ('0')"));
  const ask = await agentOn(s);
  await ask(1, "1");
  store.around(async (_me, _write, run, tx) => {
    await tx.unsafe(PG_VIEW.replace("p.keep)", "upper(p.keep))"));
    await tx.unsafe("select set_config('catboat.ddl', '1', true)");
    await run();
  });
  const pair = (key: number, is: string) => ({ kind: "a-pair", key, fields: { is, keep: "KEPT" } });
  expect((await ask(1, "2")).things).toEqual([pair(1, "2"), pair(2, "0")] as never);
  expect((await s.read(1, "pairs")).flatMap(({ fields }) => fields!.keep ?? [])).toEqual(["KEPT", "KEPT"]);
  await stop();
});

onEach("an app that hears a write may wait for another by a promise of its own making", async ({ s, stop }) => {
  s.hear({
    message: (_ws, { mark }) =>
      mark === 1
        ? // what `node:vm` gives, or a library: it can be waited for, and isn't a Promise here
          ({ then: (done: (is: boolean) => void) => void s.write(1, add("0")).then(() => done(false)) } as never)
        : false,
    close() {},
  });
  const [page, other] = [pageOn(s), pageOn(s)];
  await Promise.all([page.say({ ...add("1"), mark: 1 }), other.say({ ...add("2"), mark: 2 })]);
  expect([page.sent, other.sent]).toEqual([[{ doc: "pairs", done: 1 }], [{ doc: "pairs", done: 2 }]]);
  expect((await s.read(1, "pairs")).flatMap(({ fields }) => fields!.is ?? []).sort()).toEqual(["0", "1", "2"]);
  await stop();
});

onEach(
  "a write that waits behind what its page said first is heard as from whoever the page is by then",
  async (on) => {
    const { s, run, stop } = on;
    const waits = Promise.withResolvers<boolean>();
    const heard: unknown[] = [];
    s.hear({
      message: (_ws, { app, mark }) => (heard.push(app ?? mark), app ? waits.promise : false),
      close() {},
    });
    const page = pageOn(s);
    const said = [page.say({ app: "slow" }), page.say({ ...add("1"), mark: 1 })];
    await until(() => heard.length, "heard");
    await run("delete from catboat_link");
    waits.resolve(true);
    await Promise.all(said);
    expect([heard, page.closed]).toEqual([["slow"], [4401]]);
    await stop();
  },
);

onEach("a stop asked for twice is one, and what a hook or a page writes meanwhile is made and told", async (on) => {
  const { s, stop } = on;
  const page = pageOn(s);
  await s.open(1, "pairs");
  const texts: unknown[] = [];
  s.onStop(async () => {
    await s.write(1, add("1"));
    const saying = page.say({ ...add("2"), mark: 2 });
    await Bun.sleep(2);
    texts.push(...own(await s.write(1, add("3"))));
    void saying;
    void page.say({ ...add("4"), mark: 4 }); // and one that comes as the hook ends
  });
  const { close } = hooksOf(s.store)!;
  let last: unknown[] = [];
  hooksOf(s.store)!.close = async () => {
    last = (await s.read(1, "pairs")).flatMap(({ fields }) => fields!.is ?? []).sort();
    await close?.();
  };
  await Promise.all([s.drain(), s.drain()]);
  expect([texts.length, last]).toEqual([1, ["1", "2", "3", "4"]]);
  expect(page.sent.map(({ done }) => done)).toEqual([2, 4]);
  expect(await s.write(1, add("5")).catch(refusal)).toBe("the server has stopped, and nothing was written");
  await page.say({ ...add("6"), mark: 6 });
  expect(page.closed).toEqual([1011]);
  await stop();
});

/** What is in the pairs, by when it was added. */
const pairs = async (s: Catboat) => (await s.read(1, "pairs")).flatMap(({ fields }) => fields!.is ?? []);

pgTest("what a trigger of another schema's leaves for the commit is in the answer too, on PostgreSQL", async () => {
  const { postgresApp } = await loadPg();
  const [schema, other] = [fresh(), fresh()];
  await sql.unsafe(`create schema ${other}; create table ${other}.receipt (pair integer not null)`);
  const receipts = `create function receive() returns trigger language plpgsql as $$ begin
      insert into ${other}.receipt values (new.id); return null; end $$;
    create trigger receive after insert on pair for each row execute function receive();
    create function settle() returns trigger language plpgsql as $$ begin
      update ${schema}.pair set keep = 'paid' where id = new.pair; return null; end $$;
    create constraint trigger settle after insert on ${other}.receipt initially deferred for each row execute function settle();`;
  const { s, stop } = await postgresApp(sql, `${PG} ${receipts}`, { schema, root: ROOT });
  await s.open(1, "pairs");
  const told = await s.write(1, add("bought"));
  expect(told.map(({ fields }) => fields)).toEqual([{ is: "bought", keep: "paid" }]);
  await stop();
});

pgTest("an agent whose link is replaced as its write is kept isn't answered with what came after", async () => {
  const { postgresApp } = await loadPg();
  const late = `create function late() returns trigger language plpgsql as $$ begin return null; end $$;
    create constraint trigger late after update on pair initially deferred for each row execute function late();`;
  let asKept: (() => Promise<unknown>) | undefined;
  const schema = fresh();
  const reads = slowed(sql, async (how) => {
    if (!asKept || !String(how).startsWith("read only")) return;
    if (!(await sql.unsafe(`select 1 from ${schema}.pair where text = 'mine'`)).length) return;
    const work = asKept;
    asKept = undefined;
    await work();
  });
  const { s, store, stop } = await postgresApp(reads, `${PG} ${late}`, { schema, root: ROOT });
  await store.mutate((tx) => tx.unsafe("insert into pair (text) values ('0')"));
  const ask = await agentOn(s);
  await ask(1, "first");
  asKept = () =>
    store.mutate((tx) =>
      tx.unsafe(
        `update catboat_link set token = 'another' where label = 'ada'; insert into pair (text) values ('SECRET')`,
      ),
    );
  const text = "it was written, and needn't be again, but pairs couldn't be read to say what changed";
  expect(await ask(1, "mine")).toEqual({ text, isError: false, things: [] });
  await stop();
});

onEach("what an app answers a write with comes after the answers to those before it", async ({ s, stop }) => {
  const heard: unknown[] = [];
  s.hear({
    message(ws, { mark }) {
      heard.push(mark);
      if (Number(mark) % 2) ws.send(JSON.stringify({ done: mark }));
      return Number(mark) % 2 === 1;
    },
    close() {},
  });
  // one that hears no writes is given none
  const others: unknown[] = [];
  s.hear(hearsNoWrites({ message: (_ws, { app, mark }) => (others.push(app ?? mark), !!app), close() {} }));
  const page = pageOn(s);
  await Promise.all([0, 1, 2, 3, 4, 5].map((mark) => page.say({ ...add(String(mark)), mark })));
  await page.say({ app: "mine" });
  expect(page.sent.map(({ done }) => done)).toEqual([0, 1, 2, 3, 4, 5]);
  expect([heard, others]).toEqual([[0, 1, 2, 3, 4, 5, undefined], ["mine"]]);
  expect(await pairs(s)).toEqual(["0", "2", "4"]);
  await stop();
});

onEach("an app that hears a write and answers nothing keeps it in its place", async ({ s, stop }) => {
  s.hear({ message: () => undefined as never, close() {} });
  const page = pageOn(s);
  await Promise.all([page.say({ ...add("1"), mark: 1 }), s.write(1, add("2"))]);
  expect(await pairs(s)).toEqual(["1", "2"]);
  await stop();
});

/** Do something while the clock goes `ms` further, in steps, as what is waited for may begin a wait of its own. */
async function whileClockGoes(ms: number, work: () => Promise<unknown>) {
  jest.useFakeTimers();
  try {
    let isOver = false;
    const working = work().finally(() => (isOver = true));
    for (let at = 0; at < ms && !isOver; at += 500) {
      await steps(100);
      jest.advanceTimersByTime(500);
    }
    await steps(100);
    return { isOver, working };
  } finally {
    jest.useRealTimers();
  }
}

test("a stop waits for what its pages said, however slow the store is", async () => {
  const { s, stop } = onSqlite();
  const slow = Promise.withResolvers<void>();
  const hooks = hooksOf(s.store)!;
  const { write } = hooks;
  hooks.write = async (...asked) => (await slow.promise, write(...asked));
  const page = pageOn(s);
  const said = [{ ...add("1"), mark: 1 }, { open: "pairs" }, { ...add("2"), mark: 2 }].map(page.say);
  const { isOver, working } = await whileClockGoes(20_000, stop);
  expect(isOver).toBe(false);
  slow.resolve();
  await Promise.all([working, ...said]);
  expect([page.closed, page.sent.flatMap(({ done }) => done ?? [])]).toEqual([[], [1, 2]]);
  expect(await pairs(s)).toEqual(["1", "2"]);
});

test("a stop doesn't wait for ever for an app that never answers what it hears", async () => {
  const { s, stop } = onSqlite();
  const error = spyOn(console, "error").mockImplementation(() => {});
  s.hear({ message: (_ws, { app, mark }) => (app || mark === 1 ? new Promise(() => {}) : false), close() {} });
  const [asks, writes, other] = [pageOn(s), pageOn(s), pageOn(s)];
  s.onStop(() => void other.say({ app: "as it stops" }));
  void asks.say({ app: "never" });
  void asks.say({ ...add("behind it"), mark: 2 });
  void writes.say({ ...add("never heard"), mark: 1 });
  await other.say({ ...add("another's"), mark: 3 });
  // three wait for an answer, one after another, and the stop waits as long for them all as for one
  const { isOver, working } = await whileClockGoes(6_000, stop);
  expect(isOver).toBe(true);
  await working;
  const late = "the app hasn't answered what its page said, and the server stops";
  expect(error.mock.calls).toEqual(Array.from({ length: 3 }, () => ["a page couldn't be checked:", late]));
  expect([asks.closed, writes.closed, other.closed]).toEqual([[1011], [1011], [1011]]);
  expect(await pairs(s)).toEqual(["another's", "behind it"]);
  error.mockRestore();
});

test("a stop waits for as long as an app goes on answering what was said before it", async () => {
  const { s, stop } = onSqlite();
  s.hear({ message: () => new Promise((resolve) => setTimeout(resolve, 1000, false)), close() {} });
  const page = pageOn(s);
  const marks = [1, 2, 3, 4, 5, 6, 7, 8, 9];
  const { isOver, working } = await whileClockGoes(20_000, () => {
    for (const mark of marks) void page.say({ ...add(String(mark)), mark });
    return stop();
  });
  expect(isOver).toBe(true);
  await working;
  expect([page.closed, page.sent.map(({ done }) => done)]).toEqual([[], marks]);
  expect(await pairs(s)).toEqual(marks.map(String));
});

test("but no longer for what it never answers because a page goes on talking", async () => {
  const { s, stop } = onSqlite();
  const error = spyOn(console, "error").mockImplementation(() => {});
  s.hear({ message: (_ws, { app }) => (app === "never" ? new Promise(() => {}) : true), close() {} });
  const [stuck, talks] = [pageOn(s), pageOn(s)];
  const { isOver, working } = await whileClockGoes(7_000, () => {
    void stuck.say({ app: "never" });
    const talking = setInterval(() => void talks.say({ app: "more" }), 500);
    return stop().finally(() => clearInterval(talking));
  });
  expect(isOver).toBe(true);
  await working;
  expect([stuck.closed, talks.closed]).toEqual([[1011], []]);
  error.mockRestore();
});

onEach("what a page says as the last hook of a stop ends is done too, and a hook may wait for the rest", async (on) => {
  const { s, stop } = on;
  const { close } = hooksOf(s.store)!;
  let last: unknown[] = [];
  hooksOf(s.store)!.close = async () => {
    last = await pairs(s);
    await close?.();
  };
  s.hear({ message: (_ws, { app }) => (app ? Bun.sleep(5).then(() => true) : false), close() {} });
  const page = pageOn(s);
  s.onStop(async () => {
    void s.write(1, add("1"));
    await s.drain();
    last = await pairs(s);
    expect(last).toEqual(["1"]);
    for (const message of [{ app: "slow" }, { open: "pairs" }, { ...add("2"), mark: 2 }]) void page.say(message);
  });
  await s.drain();
  expect([last, page.closed, page.sent.at(-1)]).toEqual([["1", "2"], [], { doc: "pairs", done: 2 }]);
  await stop();
});

// tasks that move from one table to another, whose views give them the same key in either: in the tables' order, sorted, and beside a
// box that holds one of them
const BOARD = (json: string, list: string, text: (words: string) => string) => {
  const view = (name: string, sort: string, more = "") => {
    const from = (table: string, done: number) =>
      `select a.who, ${text(name)}, ${text("a-task")}, t.id, ${json}('name', t.name, 'done', ${done})${sort && ", t.at"}
       from asks a cross join ${table} t`;
    return `create view doc_${name} (who, doc, kind, key, fields${sort}) as
      ${from("active", 0)} union all ${from("finished", 1)} ${more};`;
  };
  const box = `${json}('has', ${list}(${json}('kind', 'a-task', 'key', 3)))`;
  return `create table active (id integer primary key, name text not null, at integer not null default 1);
    create table finished (id integer primary key, name text not null, at integer not null default 0);
    ${view("board", "")}
    ${view("sorted", ", sort")}
    ${view("boxed", "", `union all select who, ${text("boxed")}, ${text("a-box")}, 99, ${box} from asks`)}`;
};

onEach(
  "a thing that moves from one table to another stays on a page that is open, with what the other says of it",
  async ({ s, run, stop }) => {
    const docs = ["board", "sorted", "boxed"];
    // what a page has of each, from what it is sent as it opens it and what it is told after
    const boards = new Map<string, Map<unknown, Record<string, unknown>>>();
    const told: Told[] = [];
    await publishTo(s, (_topic, text) => {
      const change = JSON.parse(text) as Told;
      told.push(change);
      const { doc, key, fields, some } = change;
      const board = boards.get(doc)!;
      if (fields) board.set(key, { ...(some && board.get(key)), ...fields });
      else board.delete(key);
    });
    const [ACTIVE, FINISHED] = [`into active (id, name)`, `into finished (id, name)`];
    await run(`insert ${ACTIVE} values (1, 'one'), (2, 'two'), (3, 'three')`);
    for (const doc of docs) {
      const things = await s.open(1, doc);
      boards.set(doc, new Map(things.map(({ key, fields }) => [key, { ...fields }])));
    }
    const isAsRead = async (when: string) => {
      await s.changed();
      for (const doc of docs) {
        const read = (await s.read(1, doc)).map(({ key, fields }) => [key, fields]);
        expect([when, doc, new Map(boards.get(doc))]).toEqual([when, doc, new Map(read as never)]);
      }
    };
    // two in a row, the first to the table that the second moves a thing to, or from
    for (let i = 10; i < 20; i++) {
      await run(`insert ${FINISHED} values (${i}, 'x')`);
      await run(`delete from active where id = 1; insert ${FINISHED} values (1, 'one, done')`);
      await isAsRead(`moved, ${i}`);
      await run(`insert ${ACTIVE} values (${i + 10}, 'x')`);
      await run(`delete from finished where id = 1; insert ${ACTIVE} values (1, 'one')`);
      await isAsRead(`moved back, ${i}`);
    }
    // and one that both tables have a while
    for (const [gone, left] of [
      ["active", "finished"],
      ["finished", "active"],
    ]) {
      await run(`insert ${gone === "active" ? FINISHED : ACTIVE} values (2, 'two, in ${left}')`);
      await isAsRead(`in ${left} too`);
      told.length = 0;
      await run(
        `update active set name = name || '!' where id = 2; update finished set name = name || '!' where id = 2`,
      );
      await isAsRead(`changed in both`);
      const once = told.filter(({ doc }) => doc !== "boxed").map(({ doc, key }) => [doc, key]);
      expect(once.sort()).toEqual([
        ["board", 2],
        ["sorted", 2],
      ]);
      await run(`delete from ${gone} where id = 2`);
      await isAsRead(`no longer in ${gone}`);
    }
    await stop();
  },
  {
    lite: BOARD("json_object", "json_array", (words) => `'${words}'`),
    pg: BOARD("jsonb_build_object", "jsonb_build_array", (words) => `'${words}'::text`),
  },
);

pgTest("on PostgreSQL a doc is told of what only a deferred trigger writes to it", async () => {
  const { postgresApp } = await loadPg();
  const defer = `create table tally (id integer primary key, n integer not null);
    insert into tally values (1, 0);
    create view doc_tally (who, doc, kind, key, fields) as
      select a.who, 'tally'::text, 'a-tally'::text, t.id, jsonb_build_object('n', t.n) from asks a cross join tally t;
    create function count_pairs() returns trigger language plpgsql as $$ begin
      update tally set n = n + 1; return null; end $$;
    create constraint trigger count_pairs after insert on pair initially deferred for each row execute function count_pairs();`;
  const { s, stop } = await postgresApp(sql, `${PG} ${defer}`, { schema: fresh(), root: ROOT });
  await s.open(1, "tally");
  const revNow = () => s.heard().find(({ doc }) => doc === "tally")!.rev;
  const before = revNow();
  await s.write(1, add("a pair"));
  await until(() => revNow() !== before, "it is told");
  expect((await s.read(1, "tally"))[0]!.fields).toEqual({ n: 1 });
  await stop();
});

pgTest("on PostgreSQL a view that was made again in work that wasn't kept isn't read afterwards", async () => {
  const { postgresApp } = await loadPg();
  const { s, store, stop } = await postgresApp(sql, PG, { schema: fresh(), root: ROOT });
  await store.mutate((tx) => tx.unsafe("insert into pair (text) values ('0')"));
  const given = store.mutate(async (tx) => {
    await tx.unsafe(PG_VIEW.replace("p.keep)", "upper(p.keep))"));
    expect(await store.applyInTx(tx, 1, add("1"))).toBe(true);
    throw new Error("not this");
  });
  expect(await given.catch(refusal)).toBe("not this");
  expect((await s.read(1, "pairs")).flatMap(({ fields }) => fields!.keep ?? [])).toEqual(["kept"]);
  await stop();
});

for (const [name, hooked] of [
  [
    "SQLite",
    async () => {
      const on = onSqlite();
      (on.s.store as LocalDocStore).around((_me, _write, run, db) => {
        run();
        db.run("insert into pair (text) values ('by a hook')");
      });
      return on;
    },
  ],
  [
    "PostgreSQL",
    async () => {
      const { postgresApp } = await loadPg();
      const { s, store, stop } = await postgresApp(sql, PG, { schema: fresh(), root: ROOT });
      store.around(async (_me, _write, run, tx) => {
        await run();
        await tx.unsafe("insert into pair (text) values ('by a hook')");
      });
      return { s, stop, run: async () => {} };
    },
  ],
] as [string, () => Promise<On>][])
  (name === "SQLite" ? test : pgTest)(
    `pages are told what an app's hook wrote round a write that changes nothing, on ${name}`,
    async () => {
      const { s, stop } = await hooked();
      await s.open(1, "pairs");
      const revNow = () => s.heard().find(({ doc }) => doc === "pairs")!.rev;
      // the second as well: the look at each second may tell of one alone
      for (const all of [["by a hook"], ["by a hook", "by a hook"]]) {
        const before = revNow();
        // whoever wrote is told, as ever, that nothing came of it
        await expect(s.write(1, edit(99, "nobody's"))).rejects.toBeInstanceOf(Unchanged);
        await until(() => revNow() !== before, "it is told");
        expect((await s.read(1, "pairs")).flatMap(({ fields }) => fields!.is ?? [])).toEqual(all);
      }
      await stop();
    },
  );
