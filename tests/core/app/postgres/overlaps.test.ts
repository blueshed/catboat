// What may come between two steps of the core, forced. The core awaits every question it asks its store, on each kind of store,
// so anything else may be done while it waits. Here something else is, at each question in turn, whichever store answers it:
// each write is still answered with what it changed, each page still ends with what is there, and nobody is shut out.
import { expect, spyOn, test } from "bun:test";

import { app, database, snapshotApp } from "../../../../src/app/app.ts";
import type { SignIn } from "../../../../src/features/people/sign-in/sign-in.ts";
import type { Catboat } from "../../../../src/runtime/loop.ts";
import { hooksOf, isSqliteDocStore, type LocalDocStore } from "../../../../src/store/store.ts";
import { loadPg, onPostgres, pgTest } from "../../../pg.ts";
import { until } from "../../../until.ts";
import { memoryObjects } from "../../store/snapshot/memory-objects.ts";

const { sql, fresh } = onPostgres();
const ROOT = "root-overlaps";
const ADD = "insert into note (text) values ('by code')";
const LITE = `create table note (id integer primary key, text text not null);
  create view doc_notes (who, doc, kind, key, fields) as
    select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from asks a, note n;
  create trigger add_note instead of insert on doc_notes begin
    insert into note (text) values (new.fields ->> 'text');
  end;`;
const PG = `create table note (id serial primary key, text text not null);
  create view doc_notes (who, doc, kind, key, fields) as
    select a.who, 'notes'::text, 'a-note'::text, n.id, jsonb_build_object('text', n.text) from asks a cross join note n;
  create function add_note() returns trigger language plpgsql as $$ begin
    insert into note (text) values (new.fields ->> 'text'); return new; end $$;
  create trigger add_note instead of insert on doc_notes for each row execute function add_note();`;

type Options = { signIn?: SignIn; compute?: object; undo?: { max: number } };
type Running = { s: Catboat; byCode: () => Promise<unknown>; stop: () => Promise<void> };
type Start = (options?: Options) => Promise<Running>;

function onEach(name: string, walk: (start: Start) => Promise<void>) {
  test(`${name}, on SQLite`, () => {
    const db = database(":memory:");
    return walk(async (options) => {
      const { s } = app(db, { notes: LITE }, { root: ROOT, ...options });
      const store = s.store as LocalDocStore;
      return { s, byCode: () => store.mutate((on) => void on.run(ADD)), stop: s.drain };
    });
  });
  test(`${name}, on a snapshot`, () => {
    const { store: objects } = memoryObjects();
    return walk(async (options) => {
      const { s, store, stop } = await snapshotApp(
        objects,
        { notes: LITE },
        { root: ROOT, signals: false, ...options },
      );
      return { s, byCode: () => store.mutate((on) => void on.run(ADD)), stop };
    });
  });
  pgTest(
    `${name}, on PostgreSQL`,
    () => {
      const schema = fresh();
      return walk(async (options) => {
        const { postgresApp } = await loadPg();
        const { s, store, stop } = await postgresApp(sql, { notes: PG }, { schema, root: ROOT, ...options });
        return { s, byCode: () => store.mutate((tx) => tx.unsafe(ADD)), stop };
      });
    },
    30_000,
  );
}

/** What the core asks its store, and waits for. */
const QUESTIONS = ["partsOf", "ask", "askAgain", "read", "write", "present"] as const;
type Question = (typeof QUESTIONS)[number];

/** A gate at each question: `once(question, then)` does something as that is next answered, before whoever asked hears it. */
function gateOn(s: Catboat) {
  const hooks = hooksOf(s.store)!;
  let waiting: { question: Question; then: () => unknown } | undefined;
  const pass = async (question: Question) => {
    if (waiting?.question !== question) return;
    const { then } = waiting;
    waiting = undefined;
    // it may itself be waiting for whoever is asking, so it is given a moment, and not waited for
    await Promise.race([then(), Bun.sleep(5)]);
  };
  const asks = hooks as unknown as Record<Question, (...asked: unknown[]) => unknown>;
  for (const question of QUESTIONS) {
    const ask = asks[question];
    asks[question] = async (...asked) => {
      const answer = await ask(...asked);
      await pass(question);
      return answer;
    };
  }
  return {
    once: (question: Question, then: () => unknown) => void (waiting = { question, then }),
    clear: () => void (waiting = undefined),
  };
}

/** A page: what it holds of each doc, put together from what it is told, as a browser's does. */
async function pageOn(server: { port?: number }, cookie: string) {
  const ws = new WebSocket(`ws://localhost:${server.port}/live`, {
    // @ts-expect-error Bun's WebSocket takes headers
    headers: { cookie },
  });
  const docs = new Map<string, { rev?: string; things: Map<number, unknown> }>();
  const heard: Record<string, any>[] = [];
  let mark = 0;
  ws.onmessage = ({ data }) => {
    const said = JSON.parse(data) as Record<string, any>;
    heard.push(said);
    if (said.things)
      docs.set(said.doc, { rev: said.rev, things: new Map(said.things.map((t: any) => [t.key, t.fields])) });
    else if (said.kind) {
      const doc = docs.get(said.doc)!;
      if (said.fields) doc.things.set(said.key, said.fields);
      else doc.things.delete(said.key);
      doc.rev = said.rev ?? doc.rev;
    }
  };
  ws.onclose = ({ code }) => heard.push({ closed: code });
  await new Promise((resolve) => (ws.onopen = resolve));
  const say = (message: object) => ws.send(JSON.stringify(message));
  return {
    ws,
    docs,
    heard,
    say,
    open: async (doc = "notes") => {
      say({ open: doc });
      await until(() => docs.has(doc) || heard.some((said) => said.closed || said.no));
    },
    write: async (message: object) => {
      const mine = ++mark;
      say({ ...message, mark: mine });
      await until(() => heard.some((said) => said.done === mine || said.mark === mine || said.closed));
      return heard.find((said) => said.done === mine || said.mark === mine || said.closed)!;
    },
  };
}
const serving = (s: Catboat) => Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
const add = (text: string) => ({ doc: "notes", kind: "a-note", fields: { text } });

onEach("whatever comes between two steps, writes are answered and pages end with what is there", async (start) => {
  const { s, byCode, stop } = await start();
  const server = serving(s);
  const gate = gateOn(s);
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const sam = (await s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
  const linkOf = async () =>
    `link=${String((await s.read(1, "members")).find((t) => t.key === sam.key)!.fields!.path)
      .split("/")
      .pop()}`;
  const watching = await pageOn(server, `link=${ROOT}`);
  await watching.open();
  await s.open(1, "notes"); // as an agent has it open while it writes

  let n = 0;
  /** What may come between: another's write, one by code, somebody who opens the doc and goes, and a telling. */
  const between: Record<string, () => unknown> = {
    "a write": () => s.write(Number(sam.key), add(`between ${++n}`)),
    "a write by code": byCode,
    "another page": async () => {
      const page = await pageOn(server, `link=${ROOT}`);
      await page.open();
      page.ws.close();
    },
    "a telling": () => s.changed(),
  };
  const walks: Record<string, () => Promise<unknown>> = {
    async "a write"() {
      const text = `mine ${++n}`;
      const told = await s.write(1, add(text));
      expect(told.map(({ fields }) => fields?.text)).toContain(text);
    },
    async "a write by a page"() {
      expect(await watching.write(add(`page ${++n}`))).toHaveProperty("done");
    },
    async "a page that comes"() {
      const page = await pageOn(server, await linkOf());
      await page.open();
      await settled(page);
      page.ws.close();
    },
    async "a page that replaces its link"() {
      const page = await pageOn(server, await linkOf());
      const replace = { doc: "members", kind: "a-member", key: sam.key, fields: { replace: 1 } };
      expect(await page.write(replace)).toHaveProperty("done");
      await page.open();
      await settled(page);
      page.ws.close();
    },
  };
  async function settled(page: Awaited<ReturnType<typeof pageOn>>) {
    const isSame = async () => {
      const now = new Map((await s.read(1, "notes")).map((t) => [t.key, t.fields]));
      return Bun.deepEquals(now, page.docs.get("notes")?.things);
    };
    gate.clear(); // what looks at the store here isn't what is tried
    // what came between may be written still, so once is enough
    await until(isSame, "the page has what is there");
    expect(page.heard.filter((said) => said.closed || said.no)).toEqual([]);
  }

  const passed = new Set<string>();
  for (const question of QUESTIONS)
    for (const [what, then] of Object.entries(between))
      for (const [name, walk] of Object.entries(walks)) {
        const others: Promise<unknown>[] = [];
        gate.once(question, () => others[others.push(Promise.resolve(then())) - 1]);
        try {
          await walk();
          await Promise.all(others);
          await settled(watching);
        } catch (e) {
          throw new Error(`${what}, as ${question} is answered in ${name}`, { cause: e });
        }
        if (others.length) passed.add(question);
      }
  expect([...passed].sort()).toEqual([...QUESTIONS].sort());

  // and once they have all gone, nothing is held open for a page that isn't there
  s.close(1, ["notes"]);
  watching.ws.close();
  await until(() => !s.heard().length, "every doc closed");
  await server.stop(true);
  await stop();
});

onEach("a page that goes at any step of opening a doc leaves nothing open", async (start) => {
  const { s, stop } = await start();
  const server = serving(s);
  const gate = gateOn(s);
  const steady = await pageOn(server, `link=${ROOT}`);
  await steady.open();
  for (const question of ["partsOf", "ask"] as const)
    for (let nth = 0; nth < 4; nth++) {
      const page = await pageOn(server, `link=${ROOT}`);
      const gone = Promise.withResolvers<void>();
      // it goes at the first, second… time that is asked, while the other page is behind, which it is then told
      const goes = async (left: number): Promise<void> => {
        if (left) return gate.once(question, () => goes(left - 1));
        page.ws.close();
        await Bun.sleep(3);
        gone.resolve();
      };
      gate.once(question, () => goes(nth));
      page.say({ open: "notes" });
      void s.write(1, add(`n${nth}`));
      await Promise.race([gone.promise, Bun.sleep(30)]);
      page.ws.close();
      gate.clear();
      await until(() => s.heard().every(({ n }) => n === 1), `one page left (${question} ${nth})`);
    }
  steady.ws.close();
  await until(() => !s.heard().length, "every doc closed");
  await server.stop(true);
  await stop();
});

onEach("a server told to stop at any step of a write answers it with what it changed", async (start) => {
  for (const question of ["partsOf", "ask", "askAgain", "read", "write"] as const) {
    const { s, stop } = await start();
    await s.open(1, "notes");
    const gate = gateOn(s);
    let stopping: Promise<void> | undefined;
    gate.once(question, () => void (stopping = stop()));
    const told = await s.write(1, add(`as ${question}`));
    expect(told.map(({ fields }) => fields?.text)).toEqual([`as ${question}`]);
    await (stopping ?? stop());
  }
});

onEach(
  "writes that pages send at once are made in the order they came, however long each is asked after",
  async (start) => {
    const { s, stop } = await start();
    const ws = Array.from({ length: 6 }, () => ({
      data: { link: ROOT, who: 1, docs: [] },
      readyState: WebSocket.OPEN,
      send() {},
      close() {},
    })) as never[];
    const { links } = hooksOf(s.store)!;
    const { seal, who } = links;
    for (const one of ws as { data: { link: string } }[]) one.data.link = seal(ROOT)!;
    // the first to ask is answered last. SQLite answers at once, so there it can't be
    let asked = 0;
    links.who = (...of) => {
      const answer = who(...of);
      const wait = 12 - 2 * (asked++ % 6);
      return answer instanceof Promise ? Bun.sleep(wait).then(() => answer) : answer;
    };
    const sent = ws.map(async (one, i) => s.websocket.message(one, JSON.stringify(add(`${i}`))));
    await Promise.all(sent);
    expect((await s.read(1, "notes")).map(({ fields }) => fields?.text)).toEqual(["0", "1", "2", "3", "4", "5"]);
    await stop();
  },
);

onEach("pages that write at once are told together, and an agent among them hears of its own alone", async (start) => {
  const { s, stop } = await start();
  const server = serving(s);
  const pages = await Promise.all(Array.from({ length: 8 }, () => pageOn(server, `link=${ROOT}`)));
  for (const page of pages) await page.open();
  const hooks = hooksOf(s.store)!;
  const { askAgain } = hooks;
  let tellings = 0;
  hooks.askAgain = (views) => (tellings++, askAgain(views));
  const rounds = 5;
  for (let round = 0; round < rounds; round++) {
    const agents = ["before", "between"].map((when) => `${when} ${round}`);
    const first = s.write(1, add(agents[0]!));
    const writing = pages.map(async (page, i) => {
      const text = `${round} ${i}`;
      expect(await page.write(add(text))).toHaveProperty("done");
      // it was told of its own before it heard that it was done
      const before = page.heard.slice(
        0,
        page.heard.findLastIndex((said) => said.done),
      );
      expect(before.some(({ fields }) => fields?.text === text)).toBe(true);
    });
    const second = s.write(1, add(agents[1]!));
    expect((await Promise.all([first, second])).map((told) => told.map(({ fields }) => fields?.text))).toEqual(
      agents.map((text) => [text]),
    );
    await Promise.all(writing);
  }
  // SQLite has made and told one before the next is heard, so there none waits for another
  if (!isSqliteDocStore(s.store)) expect(tellings).toBeLessThan(rounds * (pages.length + 2));
  const there = new Map((await s.read(1, "notes")).map((t) => [t.key, t.fields]));
  expect(there.size).toBe(rounds * (pages.length + 2));
  for (const { docs } of pages) await until(() => Bun.deepEquals(docs.get("notes")!.things, there), "each has it all");
  await server.stop(true);
  await stop();
});

const standIn: SignIn = {
  routes: (signedIn) => ({
    "/sign-in": (req) => signedIn(req, { issuer: "stand-in", subject: new URL(req.url).searchParams.get("as") ?? "" }),
  }),
};
/** Sign somebody in by their invitation, and answer their cookie. */
async function signedIn(server: { url: URL }, path: string, as: string) {
  const invited = await fetch(new URL(path, server.url), { redirect: "manual" });
  const cookie = invited.headers.getSetCookie()[0]!.split(";")[0]!;
  const answer = await fetch(new URL(`/sign-in?as=${as}`, server.url), { redirect: "manual", headers: { cookie } });
  return { status: answer.status, cookie: answer.headers.getSetCookie().find((one) => one.startsWith("session="))! };
}

onEach(
  "a store that can't be reached for a moment signs nobody out, and an agent is told to come again",
  async (start) => {
    const { s, stop } = await start({ signIn: standIn });
    const error = spyOn(console, "error").mockImplementation(() => {});
    const { mcp } = await import("../../../../src/features/door/mcp.ts");
    const routes = { ...s.routes, ...s.page("/", () => new Response("<p>here</p>")), "/mcp/:token": mcp(s, "") };
    const server = Bun.serve({ port: 0, routes, websocket: s.websocket });
    const { cookie } = await signedIn(server, `/in/${ROOT}`, "peter");
    await s.write(1, { doc: "members", kind: "a-link", fields: { name: "ada" } });
    const door = String((await s.read(1, "members")).find((t) => t.kind === "a-link")!.fields!.path);
    const page = await pageOn(server, cookie.split(";")[0]!);
    await page.open();

    const lost = Object.assign(new Error("Connection closed"), { code: "ERR_POSTGRES_CONNECTION_CLOSED" });
    const hooks = hooksOf(s.store)!;
    const { auth } = s.store;
    const findSession = auth.findSession.bind(auth);
    auth.findSession = () => {
      throw lost;
    };
    const get = () => fetch(server.url, { redirect: "manual", headers: { cookie } });
    expect((await get()).status).toBe(503);
    page.say({ open: "members" });
    await until(() => page.heard.some((said) => said.closed));
    expect(page.heard.at(-1)!.closed).not.toBe(4401); // it comes back, and isn't sent to sign in
    auth.findSession = findSession;
    expect((await get()).status).toBe(200);

    const { ask } = hooks;
    const read = () =>
      fetch(new URL(door, server.url), {
        method: "POST",
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name: "read_doc", arguments: { doc: "notes" } },
        }),
      });
    hooks.ask = () => Promise.reject(lost);
    const answer = await read();
    expect([answer.status, await answer.text()]).toEqual([503, "Service temporarily unavailable."]);
    hooks.ask = ask;
    expect((await read()).status).toBe(200);
    error.mockRestore();
    await server.stop(true);
    await stop();
  },
);

onEach("a member taken away as they sign in has no session", async (start) => {
  const { s, stop } = await start({ signIn: standIn });
  const server = serving(s);
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const sam = (await s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
  const { auth } = s.store;
  const bindInvite = auth.bindInvite.bind(auth);
  auth.bindInvite = async (...of) => {
    const member = await bindInvite(...of);
    await s.write(1, { doc: "members", kind: "a-member", key: sam.key, fields: null });
    return member;
  };
  const { status, cookie } = await signedIn(server, String(sam.fields!.path), "sam");
  expect([status, cookie]).toEqual([403, undefined as never]);
  // and one who has signed in can be taken away: their page is shut
  auth.bindInvite = bindInvite;
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Kit" } });
  const kit = (await s.read(1, "members")).find((t) => t.fields?.name === "Kit")!;
  const theirs = await signedIn(server, String(kit.fields!.path), "kit");
  const page = await pageOn(server, theirs.cookie.split(";")[0]!);
  await page.open();
  await s.write(1, { doc: "members", kind: "a-member", key: kit.key, fields: null });
  await until(() => page.heard.at(-1)?.closed);
  expect(page.heard.at(-1)!.closed).toBe(4401);
  await server.stop(true);
  await stop();
});

onEach("a start that fails part way leaves nothing running", async (start) => {
  const waiting = new Set<object>();
  const timers = {
    now: () => new Date(),
    after(ms: number, run: () => void) {
      const timer = setTimeout(() => (waiting.delete(timer), run()), ms);
      waiting.add(timer);
      return () => (waiting.delete(timer), clearTimeout(timer));
    },
  };
  const compute = { timers };
  const first = await start({ compute });
  await first.s.write(1, {
    doc: "cells",
    kind: "a-cell",
    fields: { name: "sources/clock", json: '{"kind":"cron","every":60000,"into":"~/now"}' },
  });
  await until(() => waiting.size, "the source waits");
  await first.stop();
  expect(waiting.size).toBe(0);
  // undo is served after compute, and refuses
  const failed = await Promise.resolve()
    .then(() => start({ compute, undo: { max: 0 } }))
    .catch((e: Error) => e.message);
  expect(failed).toBe("undo max is a whole number above zero");
  await Bun.sleep(30); // a source that had been started would wait for its next time by now
  expect(waiting.size).toBe(0);
  // and it can be started again
  const again = await start({ compute });
  await until(() => waiting.size, "the source waits again");
  await again.stop();
});
