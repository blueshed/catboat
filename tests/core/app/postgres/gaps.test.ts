// What a write is answered, what a page that is shut out is sent, and what a stop leaves, whatever lands in between: tried at each
// step that the loop waits at, and not only at those where something went wrong once.
import { expect, jest, spyOn, test } from "bun:test";

import { app, database, snapshotApp } from "../../../../src/app/app.ts";
import type { Catboat } from "../../../../src/runtime/loop.ts";
import type { Told } from "../../../../src/runtime/tell/compare.ts";
import { hooksOf, type LocalDocStore } from "../../../../src/store/store.ts";
import { loadPg, onPostgres, pgTest } from "../../../pg.ts";
import { until } from "../../../until.ts";
import { memoryObjects } from "../../store/snapshot/memory-objects.ts";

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

function onEach(name: string, walk: (on: On) => Promise<void>) {
  test(`${name}, on SQLite`, async () => walk(onSqlite()));
  test(`${name}, on a snapshot`, async () => {
    const { s, store, stop } = await snapshotApp(memoryObjects().store, LITE, { root: ROOT, signals: false });
    await walk({ s, run: (text) => store.mutate((db) => void db.run(text)), stop });
  });
  pgTest(`${name}, on PostgreSQL`, async () => {
    const { postgresApp } = await loadPg();
    const { s, store, stop } = await postgresApp(sql, PG, { schema: fresh(), root: ROOT });
    await walk({ s, run: (text) => store.mutate((tx) => tx.unsafe(text)), stop });
  });
}
function onSqlite(): On {
  const { s } = app(database(":memory:"), LITE, { root: ROOT });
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
  const { mcp } = await import("../../../../src/features/door/mcp.ts");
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
      const server = { publish: (topic: string, text: string) => void sent.push([topic, text]) };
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
      // what is published is heard only by whom it is for, and only while their page is open
      await (s.routes["/live"] as unknown as (...of: unknown[]) => unknown)(
        Object.assign(new Request("http://localhost/live"), { cookies: new Bun.CookieMap("") }),
        { ...server, upgrade: () => true },
      );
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

pgTest(
  "on PostgreSQL an answer has what a deferred trigger changes, and is whole after a change to the views",
  async () => {
    const { postgresApp } = await loadPg();
    const defer = `create function settle() returns trigger language plpgsql as $$ begin
      update pair set keep = 'final' where id = new.id and keep <> 'final';
      update pair set text = '7' where id = 2 and text <> '7'; return null; end $$;
    create constraint trigger settle after update on pair initially deferred for each row execute function settle();`;
    const { s, store, stop } = await postgresApp(sql, `${PG} ${defer}`, { schema: fresh(), root: ROOT });
    await store.mutate((tx) => tx.unsafe("insert into pair (text) values ('0'), ('0')"));
    const ask = await agentOn(s);
    const pair = (key: number, is: string, keep = "final") => ({ kind: "a-pair", key, fields: { is, keep } });
    expect((await ask(1, "1")).things).toEqual([pair(1, "1"), pair(2, "7")] as never);
    store.around(async (_me, _write, run, tx) => {
      await tx.unsafe(PG_VIEW.replace("p.keep)", "upper(p.keep))"));
      await tx.unsafe("select set_config('catboat.ddl', '1', true)");
      await run();
    });
    expect((await ask(1, "2")).things).toEqual([pair(1, "2", "FINAL"), pair(2, "7", "FINAL")] as never);
    expect((await s.read(1, "pairs")).flatMap(({ fields }) => fields!.keep ?? [])).toEqual(["FINAL", "FINAL"]);
    await stop();
  },
);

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

test("a stop doesn't wait for ever for an app that never answers what it hears", async () => {
  const { s, stop } = onSqlite();
  const error = spyOn(console, "error").mockImplementation(() => {});
  s.hear({ message: (_ws, { mark }) => (mark === 1 ? new Promise<boolean>(() => {}) : false), close() {} });
  const [page, other] = [pageOn(s), pageOn(s)];
  void page.say({ ...add("1"), mark: 1 });
  await other.say({ ...add("2"), mark: 2 });
  jest.useFakeTimers();
  const stopping = stop();
  await steps(50);
  jest.advanceTimersByTime(5_000);
  jest.useRealTimers();
  await stopping;
  expect(error.mock.calls).toEqual([["the server stops with 1 of its pages' messages unanswered"]]);
  expect(own((await s.read(1, "pairs")).map((t) => ({ ...t, who: 1, doc: "pairs" })))).toEqual([
    [1, "2"],
    [1, undefined],
  ]);
  error.mockRestore();
});
