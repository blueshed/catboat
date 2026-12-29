// What may come between two steps of the core, forced. The core awaits every question it asks its store, on each kind of store,
// so anything else may be done while it waits. Here something else is, at each question in turn, whichever store answers it:
// each write is still answered with what it changed, each page still ends with what is there, and nobody is shut out.
import { expect, spyOn, test } from "bun:test";

import { SQL } from "bun";

import { app, database, snapshotApp } from "../../../../src/app/app.ts";
import type { SignIn } from "../../../../src/features/people/sign-in/sign-in.ts";
import type { Catboat } from "../../../../src/runtime/loop.ts";
import { hooksOf, isLocalDocStore, isSqliteDocStore, type LocalDocStore } from "../../../../src/store/store.ts";
import { loadPg, onPostgres, pgTest } from "../../../pg.ts";
import { until } from "../../../until.ts";
import { memoryObjects } from "../../store/snapshot/memory-objects.ts";

const { sql, fresh } = onPostgres();
const ROOT = "root-overlaps";
const ADD = "insert into note (text) values ('by code')";
const LITE = `create table note (id integer primary key, text text not null);
  create unique index one_only on note (text) where text = 'only one';
  create table gone (id integer primary key);
  create view doc_gone (who, doc, kind, key, fields) as
    select a.who, 'gone', 'a-note', n.id, '{}' from asks a, note n where n.id not in (select id from gone);
  create view doc_notes (who, doc, kind, key, fields) as
    select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from asks a, note n;
  create trigger add_note instead of insert on doc_notes begin
    insert into note (text) values (new.fields ->> 'text');
  end;
  create trigger change_note instead of update on doc_notes begin
    update note set text = new.fields ->> 'text' where id = new.key;
  end;
  create view doc_uneven (who, doc, kind, key, fields) as
    select a.who, 'uneven', 'a-note', n.id,
      json_object('is', case when a.who = 1 then n.text else json(n.text) end) from asks a, note n;
  create trigger add_uneven instead of insert on doc_uneven begin
    insert into note (text) values (new.fields ->> 'is');
  end;
  create view doc_numbers (who, doc, kind, key, fields) as
    select a.who, 'numbers', 'a-number', n.id, json_object('is', json(n.text)) from asks a, note n;
  create trigger add_number instead of insert on doc_numbers begin
    insert into note (text) values (new.fields ->> 'is');
  end;`;
const PG = `create table note (id serial primary key, text text not null);
  create unique index one_only on note (text) where text = 'only one';
  create table gone (id integer primary key);
  create view doc_gone (who, doc, kind, key, fields) as
    select a.who, 'gone'::text, 'a-note'::text, n.id, '{}'::jsonb from asks a cross join note n
    where n.id not in (select id from gone);
  create view doc_notes (who, doc, kind, key, fields) as
    select a.who, 'notes'::text, 'a-note'::text, n.id, jsonb_build_object('text', n.text) from asks a cross join note n;
  create function add_note() returns trigger language plpgsql as $$ begin
    insert into note (text) values (new.fields ->> 'text'); return new; end $$;
  create trigger add_note instead of insert on doc_notes for each row execute function add_note();
  create function change_note() returns trigger language plpgsql as $$ begin
    update note set text = new.fields ->> 'text' where id = new.key; return new; end $$;
  create trigger change_note instead of update on doc_notes for each row execute function change_note();
  create view doc_uneven (who, doc, kind, key, fields) as
    select a.who, 'uneven'::text, 'a-note'::text, n.id,
      jsonb_build_object('is', case when a.who = '1' then n.text else n.text::jsonb::text end)
    from asks a cross join note n;
  create function add_uneven() returns trigger language plpgsql as $$ begin
    insert into note (text) values (new.fields ->> 'is'); return new; end $$;
  create trigger add_uneven instead of insert on doc_uneven for each row execute function add_uneven();
  create view doc_numbers (who, doc, kind, key, fields) as
    select a.who, 'numbers'::text, 'a-number'::text, n.id, jsonb_build_object('is', n.text::jsonb)
    from asks a cross join note n;
  create function add_number() returns trigger language plpgsql as $$ begin
    insert into note (text) values (new.fields ->> 'is'); return new; end $$;
  create trigger add_number instead of insert on doc_numbers for each row execute function add_number();`;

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
const QUESTIONS = ["partsOf", "ask", "atOneMoment", "write", "present"] as const;
type Question = (typeof QUESTIONS)[number];

/** A gate at each question: `once(question, then)` does something as that is next answered, before whoever asked hears it. */
function gateOn(s: Catboat, patience = 5) {
  const hooks = hooksOf(s.store)!;
  let waiting: { question: Question; then: () => unknown } | undefined;
  const pass = async (question: Question) => {
    if (waiting?.question !== question) return;
    const { then } = waiting;
    waiting = undefined;
    // it may itself be waiting for whoever is asking, so it is given a moment, and not waited for
    await Promise.race([then(), Bun.sleep(patience)]);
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
    isPassed: () => !waiting,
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
  for (const question of ["partsOf", "ask", "atOneMoment", "write"] as const) {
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
  const { atOneMoment } = hooks;
  let tellings = 0;
  hooks.atOneMoment = (...of) => (tellings++, atOneMoment(...of));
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

onEach(
  "each write has its place as it is heard, but one that an app is still to hear has it after that",
  async (start) => {
    const { s, stop } = await start();
    // an app that hears each message first, and takes its time over some
    s.hear({
      message(_ws, { fields }) {
        const { text } = (fields ?? {}) as { text?: string };
        return text === "a1" ? Bun.sleep(10).then(() => false) : false;
      },
      close() {},
    });
    const link = hooksOf(s.store)!.links.seal(ROOT)!;
    const page = () => {
      const sent: Record<string, unknown>[] = [];
      const data = { link, who: 1, docs: [] };
      const ws = {
        data,
        readyState: WebSocket.OPEN,
        subscribe() {},
        send: (said: string) => sent.push(JSON.parse(said)),
      };
      return { sent, say: async (message: object) => s.websocket.message(ws as never, JSON.stringify(message)) };
    };
    const [a, b] = [page(), page()];
    const said = [a.say({ ...add("a1"), mark: 1 }), a.say({ open: "notes" }), a.say({ ...add("a2"), mark: 2 })];
    said.push(b.say({ ...add("b"), mark: 1 }), a.say({ ...add("a3"), mark: 3 }));
    await Promise.all(said);
    expect((await s.read(1, "notes")).map(({ fields }) => fields?.text)).toEqual([
      "b", // the others go on meanwhile, and what the page itself says after waits for it
      "a1",
      "a2",
      "a3",
    ]);
    // and each page is answered in the order it asked
    expect(a.sent.map(({ done, things }) => done ?? !!things)).toEqual([1, true, 2, 3]);
    await stop();
  },
);

onEach("and so has an agent's or code's among them, and one that an app makes as it hears another", async (start) => {
  const { s, stop } = await start();
  s.hear({
    message(_ws, { fields }) {
      const { text } = fields as { text: string };
      if (text === "page 1") return s.write(1, add(`before ${text}`)).then(() => false);
      return text === "page 2";
    },
    close() {},
  });
  const data = { link: hooksOf(s.store)!.links.seal(ROOT)!, who: 1, docs: [] };
  const ws = { data, readyState: WebSocket.OPEN, send() {} } as never;
  const byPage = async (text: string) => s.websocket.message(ws, JSON.stringify(add(text)));
  await Promise.all([
    s.write(1, add("code 1")),
    byPage("page 1"),
    s.write(1, add("code 2")),
    byPage("page 2"), // the app answers this one itself
    byPage("page 3"),
    s.write(1, add("code 3")),
  ]);
  expect((await s.read(1, "notes")).map(({ fields }) => fields?.text)).toEqual([
    "code 1",
    "code 2",
    "code 3",
    "before page 1",
    "page 1",
    "page 3",
  ]);
  await stop();
});

onEach("pages' writes, and an agent's or code's, are made in the order they were heard or asked for", async (start) => {
  const { s, stop } = await start();
  const link = hooksOf(s.store)!.links.seal(ROOT)!;
  const socket = () => ({ data: { link, who: 1, docs: [] }, readyState: WebSocket.OPEN, send() {} }) as never;
  const [a, b] = [socket(), socket()];
  const byPage = async (ws: never, text: string) => s.websocket.message(ws, JSON.stringify(add(text)));
  const texts = ["page a", "code", "page b", "page a again", "code again"];
  await Promise.all(
    texts.map((text) =>
      text.startsWith("code") ? s.write(1, add(text)) : byPage(text.includes("a") && text !== "page b" ? a : b, text),
    ),
  );
  expect((await s.read(1, "notes")).map(({ fields }) => fields?.text)).toEqual(texts);
  await stop();
});

onEach(
  "an app that hears a write may wait for a write by its own worker, and nothing else waits for it",
  async (start) => {
    const { s, stop } = await start();
    const server = serving(s);
    const page = await pageOn(server, `link=${ROOT}`);
    const other = await pageOn(server, `link=${ROOT}`);
    const asked = Promise.withResolvers<void>();
    const work = asked.promise.then(() => s.write(1, add("by the worker"))); // begun before the page says anything
    const heard: unknown[] = [];
    const later = Promise.withResolvers<void>();
    s.hear({
      message(_ws, { mark }) {
        heard.push(mark);
        if (mark !== 1) return false;
        void later.promise.then(() => s.write(1, add("left behind")));
        asked.resolve();
        return work.then(() => false);
      },
      close() {},
    });
    expect(await Promise.all([page.write(add("heard")), other.write(add("other"))])).toEqual([
      expect.objectContaining({ done: 1 }),
      expect.objectContaining({ done: 1 }),
    ]);
    const texts = async () => (await s.read(1, "notes")).map(({ fields }) => fields!.text);
    const made = await texts();
    expect(made.indexOf("by the worker")).toBeLessThan(made.indexOf("heard"));
    // what a hearer left behind has no better place than anything else that is asked for
    later.resolve();
    await Promise.all([s.write(1, add("first")), s.write(1, add("second"))]);
    await until(async () => (await texts()).includes("left behind"));
    expect((await texts()).slice(made.length)[0]).toBe("first");
    await stop();
    await server.stop(true);
  },
);

onEach("an app hears what a page says in the order it was said", async (start) => {
  const { s, stop } = await start();
  const server = serving(s);
  const heard: unknown[] = [];
  s.hear({
    message(_ws, { n, fields }) {
      heard.push(n ?? (fields as { text?: string })?.text);
      return n === 2 ? Bun.sleep(5).then(() => true) : false;
    },
    close() {},
  });
  const page = await pageOn(server, `link=${ROOT}`);
  const first = page.write(add("1"));
  page.ws.send(JSON.stringify({ n: 2 }));
  await Promise.all([first, page.write(add("3"))]);
  expect(heard).toEqual(["1", 2, "3"]);
  await stop();
  await server.stop(true);
});

onEach(
  "an agent's call that is under way as the server stops is finished, and nothing is written after",
  async (start) => {
    const { s, stop } = await start();
    const call = await byAgent(s, "add_thing", add("asked"));
    const gate = gateOn(s);
    let stopping: Promise<void> | undefined;
    gate.once("ask", () => void (stopping = stop())); // as it opens the doc, before it writes
    const answer = await call();
    expect(stopping).toBeDefined();
    expect(answer).toContain("asked");
    await stopping;
    const late = await s.write(1, add("late")).catch((e: Error) => e.message);
    expect(late).toBe("the server has stopped, and nothing was written");
  },
);

onEach("a page that replaces its link and writes again at once goes on", async (start) => {
  const { s, stop } = await start();
  const server = serving(s);
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const sam = (await s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
  const page = await pageOn(server, `link=${String(sam.fields!.path).split("/").pop()}`);
  const replace = { doc: "members", kind: "a-member", key: sam.key, fields: { replace: 1 } };
  const answers = await Promise.all([
    page.write(replace),
    page.write(add("one")),
    page.write(replace),
    page.write(add("two")),
  ]);
  expect(answers.map(({ done }) => done)).toEqual([1, 2, 3, 4]);
  await server.stop(true);
  await stop();
});

/** Shut Sam out and change their name, both as code would, just before what is `asked` of the store next is answered. */
async function shutOutAsAsked(start: Start, question: "ask" | "atOneMoment", ask: (page: Page, s: Catboat) => unknown) {
  const { s, stop } = await start();
  const server = serving(s);
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const sam = (await s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
  const page = await pageOn(server, `link=${String(sam.fields!.path).split("/").pop()}`);
  if (question === "atOneMoment") await page.open("members");
  const hooks = hooksOf(s.store) as unknown as Record<string, (...asked: unknown[]) => unknown>;
  const answer = hooks[question]!;
  hooks[question] = async (...asked) => {
    hooks[question] = answer;
    const store = s.store as LocalDocStore;
    const sql = [
      `delete from catboat_link where member = ${Number(sam.key)}`,
      `update member set name = 'After' where id = 1`,
    ];
    await store.mutate((on: any) => (on.unsafe ? on.unsafe(sql.join("; ")) : void sql.forEach((one) => on.run(one))));
    return answer(...asked);
  };
  void ask(page, s);
  await until(() => page.heard.at(-1)?.closed);
  expect(page.heard.at(-1)!.closed).toBe(4401);
  expect(JSON.stringify(page.heard)).not.toContain("After");
  await server.stop(true);
  await stop();
}
type Page = Awaited<ReturnType<typeof pageOn>>;

onEach("a page shut out as a change is read for it isn't sent what was written after", (start) =>
  shutOutAsAsked(start, "atOneMoment", (_page, s) =>
    s.write(1, { doc: "members", kind: "a-member", key: 1, fields: { name: "Before" } }),
  ),
);

onEach("nor is one shut out as a doc is read for it to open", (start) =>
  shutOutAsAsked(start, "ask", (page) => page.say({ open: "members" })),
);

/** Somebody new, as a thing of the members' doc, and their link. */
async function newMember(s: Catboat, name: string) {
  await s.write(1, { doc: "members", kind: "a-member", fields: { name } });
  const { key, fields } = (await s.read(1, "members")).find((t) => t.fields?.name === name)!;
  return { key, link: `link=${String(fields!.path).split("/").pop()}` };
}
/** Replace somebody's link while their page has the members open: what the page hears, which isn't to be the new one. */
async function replacedAs(
  s: Catboat,
  server: { port?: number },
  name: string,
  asReplaced: (replace: () => unknown) => unknown,
) {
  const { key, link } = await newMember(s, name);
  const page = await pageOn(server, link);
  await page.open("members");
  const replace = { doc: "members", kind: "a-member", key, fields: { replace: 1 } };
  await asReplaced(() => s.write(1, replace));
  await until(() => page.heard.at(-1)?.closed);
  const now = String((await s.read(1, "members")).find((t) => t.key === key)!.fields!.path);
  return JSON.stringify(page.heard).includes(now);
}

onEach("a page whose link is replaced as a doc is read for it isn't sent the new link", async (start) => {
  const { s, stop } = await start();
  const server = serving(s);
  const gate = gateOn(s, 50);
  for (const question of ["partsOf", "atOneMoment"] as const) {
    const wasSent = await replacedAs(s, server, `by ${question}`, async (replace) => {
      gate.once(question, replace);
      await s.changed();
      // SQLite knows that nothing was written, and asks nothing until something is
      if (!gate.isPassed()) await s.write(1, { doc: "members", kind: "a-member", key: 1, fields: { name: question } });
    });
    expect([question, wasSent]).toEqual([question, false]);
  }
  await server.stop(true);
  await stop();
});

pgTest(
  "nor is it where nothing is held, with others coming and going and another server writing",
  async () => {
    const { a, b, stop } = await twoServers();
    const server = serving(a);
    let isOver = false;
    const others = [
      (async () => {
        for (let i = 0; !isOver; i++)
          await b.write(1, { doc: "members", kind: "a-member", key: 1, fields: { name: `me ${i}` } });
      })(),
      (async () => {
        while (!isOver) {
          const page = await pageOn(server, `link=${ROOT}`);
          await page.open();
          page.ws.close();
        }
      })(),
    ];
    const sent: number[] = [];
    for (let i = 0; i < 40; i++) if (await replacedAs(a, server, `sam ${i}`, (replace) => replace())) sent.push(i);
    isOver = true;
    await Promise.all(others);
    expect(sent).toEqual([]);
    await server.stop(true);
    await stop();
  },
  60_000,
);

onEach("a write that is kept as one before it is told is answered with itself alone", async (start) => {
  const { s, byCode, stop } = await start();
  await s.open(1, "notes");
  const gate = gateOn(s, 50);
  let writing: ReturnType<Catboat["write"]> | undefined;
  gate.once("atOneMoment", () => (writing = s.write(1, add("mine"))));
  await byCode();
  await until(() => writing, "what code wrote is being told");
  expect((await writing!).map(({ fields }) => fields?.text)).toEqual(["mine"]);
  await stop();
});

/** Two servers on one schema, each with the notes open; `sql` is the first's own. */
async function twoServers() {
  const { postgresApp } = await loadPg();
  const schema = fresh();
  const own = new SQL(process.env.POSTGRES_URL!);
  // what the first hears of the other can be held back, as it is when the network is slow
  const held: (() => void)[] = [];
  let isHeld = false;
  const listen = own.listen.bind(own);
  own.listen = (channel, heard, ...more) =>
    listen(channel, (notice) => void (isHeld ? held.push(() => heard(notice)) : heard(notice)), ...more);
  const hold = (is: boolean) => {
    isHeld = is;
    if (!is) for (const hear of held.splice(0)) hear();
  };
  const a = await postgresApp(own, { notes: PG }, { schema, root: ROOT });
  const b = await postgresApp(sql, { notes: PG }, { schema, root: ROOT });
  await a.s.open(1, "notes");
  await b.s.open(1, "notes");
  const stop = async () => {
    await a.stop();
    await b.stop();
    await own.close();
  };
  return { a: a.s, b: b.s, own, hold, stop };
}
const schemaOf = (s: Catboat) => (s.store as unknown as { schema: string }).schema;
const revOn = (s: Catboat) => s.heard().find(({ doc }) => doc === "notes")!.rev;
/** What an agent is answered by a tool. */
async function byAgent(s: Catboat, name: string, args: object) {
  const { mcp } = await import("../../../../src/features/door/mcp.ts");
  await s.write(1, { doc: "members", kind: "a-link", fields: { name: "ada" } });
  const door = String((await s.read(1, "members")).find((t) => t.kind === "a-link")!.fields!.path);
  const server = Bun.serve({ port: 0, routes: { ...s.routes, "/mcp/:token": mcp(s, "") }, websocket: s.websocket });
  const body = JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } });
  return async () => {
    const answer = (await (await fetch(new URL(door, server.url), { method: "POST", body })).json()) as {
      result: { content: { text: string }[] };
    };
    await server.stop(true);
    return answer.result.content[0]!.text;
  };
}

pgTest("a write that another server's follows before it is told is answered with its own change", async () => {
  const { a, b, stop } = await twoServers();
  await a.write(1, add("zero"));
  const edit = (text: string) => ({ doc: "notes", kind: "a-note", key: 1, fields: { text } });
  const hooks = hooksOf(a.store)!;
  const { write } = hooks;
  /** Once A's next write is kept, B's follows, and A's pages are told of it, before A goes on. */
  const followedBy = (text: string) => {
    hooks.write = async (...asked) => {
      hooks.write = write;
      const outcome = await write(...asked);
      const before = revOn(a);
      await b.write(1, edit(text));
      await until(() => revOn(a) !== before, "A has told it");
      return outcome;
    };
  };
  followedBy("two");
  expect((await a.write(1, edit("one"))).map(({ fields }) => fields)).toEqual([{ text: "one" }]);
  const ask = await byAgent(a, "edit_thing", edit("three"));
  followedBy("four");
  expect(await ask()).toContain("three");
  expect((await a.read(1, "notes"))[0]!.fields).toEqual({ text: "four" });
  await stop();
});

pgTest("every page is asked after at the moment its docs are read, whatever has been heard of by then", async () => {
  const { a, b, stop } = await twoServers();
  const server = serving(a);
  const { link, key } = await newMember(a, "Sam");
  const page = await pageOn(server, link);
  await page.open();
  const { links } = hooksOf(a.store)!;
  const { who } = links;
  let asks = 0;
  links.who = (...asked) => (asks++, who(...asked));
  await a.changed(); // each is asked after, as code may have written anything
  for (const [by, text] of [
    [a, "ours"],
    [b, "theirs"],
  ] as const) {
    asks = 0;
    await by.write(1, add(text));
    await until(() => page.heard.some(({ fields }) => fields?.text === text));
    expect(asks).toBeGreaterThan(0);
  }
  // Sam is shut out there, and all that is written just after is read here before that is heard of
  const hooks = hooksOf(a.store)!;
  const { atOneMoment } = hooks;
  hooks.atOneMoment = async (...of) => {
    hooks.atOneMoment = atOneMoment;
    await sql.begin(async (tx) => {
      await tx.unsafe(`set local search_path to ${schemaOf(a)}`);
      await tx`delete from catboat_link where member = ${Number(key)}`;
      await tx.unsafe("insert into note (text) values ('not for Sam')");
    });
    return atOneMoment(...of);
  };
  await a.write(1, add("last"));
  await until(() => page.heard.at(-1)?.closed);
  expect(JSON.stringify(page.heard)).not.toContain("not for Sam");
  await server.stop(true);
  await stop();
});

pgTest("a page shut out by another server as a doc is read again for the next to open it isn't sent more", async () => {
  const { a, b, hold, stop } = await twoServers();
  const server = serving(a);
  const { link, key } = await newMember(a, "Sam");
  const page = await pageOn(server, link);
  await page.open();
  await a.write(1, add("before"));
  await a.changed(); // the docs are read, and nothing is new
  hold(true);
  await b.write(1, add("meanwhile")); // so the doc isn't as that page has it, and is read again in turn
  const hooks = hooksOf(a.store)!;
  const { ask } = hooks;
  let asked = 0;
  hooks.ask = async (...of) => {
    if (++asked === 2) {
      await b.write(1, { doc: "members", kind: "a-member", key, fields: { replace: 1 } });
      await b.write(1, add("after"));
    }
    return ask(...of);
  };
  await a.open(key, "notes");
  expect(asked).toBeGreaterThan(1);
  hold(false);
  await until(() => page.heard.at(-1)?.closed);
  expect(page.heard.map(({ fields, closed }) => fields?.text ?? closed).filter(Boolean)).toEqual(["before", 4401]);
  await server.stop(true);
  await stop();
});

pgTest("a write isn't answered with what another server wrote before it, told as it is kept", async () => {
  const { a, b, own, stop } = await twoServers();
  const [asked, told, kept] = [0, 0, 0].map(() => Promise.withResolvers<void>()) as [Gate, Gate, Gate];
  const hooks = hooksOf(a.store)!;
  const { atOneMoment } = hooks;
  hooks.atOneMoment = async (...of) => {
    hooks.atOneMoment = atOneMoment;
    const done = await atOneMoment(...of);
    asked.resolve();
    await told.promise;
    return done;
  };
  const before = revOn(a);
  await b.write(1, add("earlier"));
  await asked.promise;
  const begin = own.begin.bind(own) as (...of: any[]) => Promise<unknown>;
  let isWriting = false;
  own.begin = ((...of: any[]) => {
    const work = of.pop() as (tx: unknown) => Promise<unknown>;
    if (isWriting || of.length) return begin(...of, work);
    isWriting = true;
    return begin(async (tx: unknown) => {
      const done = await work(tx);
      kept.resolve();
      await until(() => revOn(a) !== before, "what was before is told");
      await Bun.sleep(5);
      return done;
    });
  }) as typeof own.begin;
  const writing = a.write(1, add("mine"));
  await kept.promise;
  told.resolve();
  expect((await writing).map(({ fields }) => fields?.text)).toEqual(["mine"]);
  await stop();
});
type Gate = PromiseWithResolvers<void>;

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

onEach("a write that its own doc can't be read after is kept, and answered with nothing", async (start) => {
  const { s, stop } = await start();
  const error = spyOn(console, "error").mockImplementation(() => {});
  const add = (is: unknown) => s.write(1, { doc: "numbers", kind: "a-number", fields: { is } });
  await s.open(1, "numbers");
  expect(await add(4)).toMatchObject([{ doc: "numbers", fields: { is: 4 } }]);
  expect(await add("four")).toEqual([]);
  expect((await s.read(1, "notes")).map(({ fields }) => fields!.text)).toEqual(["4", "four"]);
  await stop();
  error.mockRestore();
});

onEach(
  "with many docs open, one refused hears why first, a write is answered alone, and a stop tells all",
  async (start) => {
    const { s, stop } = await start();
    const server = serving(s);
    await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
    const sam = (await s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
    const pages = [
      await pageOn(server, `link=${ROOT}`),
      await pageOn(server, `link=${String(sam.fields!.path).split("/").pop()}`),
    ];
    for (const page of pages) await page.open();
    for (let i = 0; i < 40; i++) await s.open(100 + i, "notes"); // more than are told before a write is answered
    const heard = (page: Page) => page.heard.map(({ fields, no }) => fields?.text ?? (no && "refused")).filter(Boolean);

    const answers = await Promise.all(pages.map((page) => page.write(add("only one"))));
    expect(answers.filter(({ no }) => no)).toHaveLength(1);
    expect(heard(pages.find((_, i) => answers[i]!.no)!)).toEqual(["only one", "refused"]);

    const [, told] = await Promise.all([s.write(1, add("theirs")), s.write(Number(sam.key), add("own"))]);
    // the other who has it open is among those told, on PostgreSQL
    expect(told.filter(({ who }) => String(who) === String(sam.key)).map(({ fields }) => fields?.text)).toEqual([
      "own",
    ]);
    expect(told.every(({ fields }) => fields?.text === "own")).toBe(true);

    await s.write(1, add("last"));
    await stop();
    // a store in a bucket closes its pages first, and they open their docs again on the next server
    await until(() => pages.every((page) => heard(page).includes("last") || page.heard.at(-1)!.closed === 1001));
    await server.stop(true);
  },
);

onEach("writes by code and by a page at once are each answered with their own", async (start) => {
  const { s, stop } = await start();
  const server = serving(s);
  const page = await pageOn(server, `link=${ROOT}`);
  await page.open();
  let tellings = 0;
  const hooks = hooksOf(s.store)!;
  const { atOneMoment } = hooks;
  hooks.atOneMoment = (...of) => (tellings++, atOneMoment(...of));
  const texts = Array.from({ length: 12 }, (_, i) => `note ${i}`);
  const [byPage, twice, ...told] = await Promise.all([
    page.write(add("by the page")),
    Promise.all([s.write(1, add("only one")), s.write(1, add("only one"))]).catch((e: Error) => e.message),
    ...texts.map((text) => s.write(1, add(text))),
  ]);
  expect(byPage).toHaveProperty("done");
  expect(twice).toBe("that couldn't be written");
  const own = told.map((its) => its.filter(({ who, doc }) => String(who) === "1" && doc === "notes"));
  expect(own.map((its) => its.map(({ fields }) => fields!.text))).toEqual(texts.map((text) => [text]));
  // on a store of this process's own each is told alone, which says what it changed
  if (!isLocalDocStore(s.store)) expect(tellings).toBeLessThan(texts.length);
  await until(() => texts.every((text) => page.heard.some(({ fields }) => fields?.text === text)));
  await server.stop(true);
  await stop();
});

onEach("a view that fails for one person alone keeps nobody else who has the doc from being told", async (start) => {
  const { s, stop } = await start();
  const error = spyOn(console, "error").mockImplementation(() => {});
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const sam = (await s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
  const server = serving(s);
  const page = await pageOn(server, `link=${ROOT}`);
  const theirs = await pageOn(server, `link=${String(sam.fields!.path).split("/").pop()}`);
  await page.open("uneven");
  await theirs.open("uneven");
  const textsOn = ({ docs }: Page) =>
    [...docs.get("uneven")!.things.values()].map((fields) => (fields as { is: unknown }).is);
  for (const text of ["not JSON", "nor this"]) {
    expect(await page.write({ doc: "notes", kind: "a-note", fields: { text } })).toHaveProperty("done");
    expect(textsOn(page)).toContain(text); // by the time it is answered
  }
  const byAgent = await s.write(1, { doc: "uneven", kind: "a-note", fields: { is: "by code" } });
  expect(byAgent.filter(({ who }) => String(who) === "1").map(({ fields }) => fields)).toEqual([{ is: "by code" }]);
  expect(error.mock.calls.filter(([said]) => String(said).startsWith("doc_uneven"))).toHaveLength(3); // once for each write
  expect(textsOn(theirs)).toEqual([]);
  await stop();
  await server.stop(true);
  error.mockRestore();
});

test("a page shut out by the app's own SQL, as another write is told, is sent nothing written after", async () => {
  for (let ticks = 0; ticks <= 40; ticks++) {
    const db = database(":memory:");
    const { s } = app(db, { notes: LITE }, { root: ROOT });
    await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
    const sam = (await s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
    const server = serving(s);
    const page = await pageOn(server, `link=${String(sam.fields!.path).split("/").pop()}`);
    await page.open();
    const writing = s.write(1, add("one"));
    for (let i = 0; i < ticks; i++) await Promise.resolve();
    db.run("update catboat_link set token = token || '-old' where member = ?", [sam.key]);
    db.run("insert into note (text) values ('after')");
    await s.changed();
    await writing;
    await until(() => page.heard.at(-1)?.closed);
    expect(page.heard.some(({ fields }) => fields?.text === "after")).toBe(false);
    await server.stop(true);
    await s.drain();
  }
});

onEach(
  "what code changes just after a write is no part of its answer, and an agent is told what was",
  async (start) => {
    const { s, stop } = await start();
    await s.write(1, add("one"));
    await s.write(1, add("two"));
    await s.open(1, "notes");
    const store = s.store as LocalDocStore;
    for (let ticks = 0; ticks <= 40; ticks += 2) {
      const text = `edit ${ticks}`;
      const writing = s.write(1, { doc: "notes", kind: "a-note", key: 1, fields: { text } });
      for (let i = 0; i < ticks; i++) await Promise.resolve();
      const by = store.mutate((on: any) => {
        const sql = `update note set text = 'code ${ticks}' where id = 2`;
        return on.unsafe ? on.unsafe(sql) : void on.run(sql);
      });
      expect((await writing).filter(({ doc }) => doc === "notes").map(({ key, fields }) => [key, fields])).toEqual([
        [1, { text }],
      ]);
      await by;
    }
    await stop();
  },
);

onEach("what a hook writes once the write it goes round is made is told with it", async (start) => {
  const { s, stop } = await start();
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const { key } = (await s.read(1, "members")).find((t) => t.fields?.name === "Sam")!;
  const rename = `update member set name = 'Kit' where id = ${key}`;
  (s.store as LocalDocStore).around(((_me: unknown, _write: unknown, run: () => unknown, on: any) => {
    const made = run();
    return made instanceof Promise ? made.then(() => on.unsafe(rename)) : void on.run(rename);
  }) as never);
  await s.open(1, "members");
  const told = await s.write(1, add("one"));
  expect(told.filter(({ doc }) => doc === "members").map(({ fields }) => fields?.name)).toEqual(["Kit"]);
  await stop();
});

onEach(
  "a stop isn't held up by code that writes until it is told to stop, and tells what that writes",
  async (start) => {
    const { s, stop } = await start();
    for (let i = 0; i < 40; i++) await s.open(100 + i, "notes"); // more than are told before a write is answered
    let [isStopping, made] = [false, 0];
    s.onStop(async () => {
      isStopping = true;
      await s.write(1, add("as it stops"));
    });
    const writing = (async () => {
      while (!isStopping && made < 200) made += (await s.write(1, add(`busy ${made}`)), 1);
    })();
    await stop();
    await writing;
    expect(made).toBeLessThan(10);
    expect(s.behind()).toBe(0);
  },
);

onEach("a doc whose view reads a table that has gone keeps nobody from being told of another", async (start) => {
  const { s, stop } = await start();
  const error = spyOn(console, "error").mockImplementation(() => {});
  await s.open(1, "gone");
  await s.open(1, "notes");
  const store = s.store as LocalDocStore;
  await store.mutate((on: any) => (on.unsafe ? on.unsafe("drop table gone cascade") : void on.run("drop table gone")));
  const server = serving(s);
  const page = await pageOn(server, `link=${ROOT}`);
  await page.open();
  expect(await page.write(add("still told"))).toHaveProperty("done");
  expect(page.heard.some(({ fields }) => fields?.text === "still told")).toBe(true);
  await server.stop(true);
  await stop();
  error.mockRestore();
});

onEach("a page is emptied of a doc whose view failed and is then dropped", async (start) => {
  const { s, stop } = await start();
  const error = spyOn(console, "error").mockImplementation(() => {});
  await s.write(1, { doc: "numbers", kind: "a-number", fields: { is: "1" } });
  const server = serving(s);
  const page = await pageOn(server, `link=${ROOT}`);
  await page.open("numbers");
  const numbers = () => [...page.docs.get("numbers")!.things.values()];
  expect(await page.write(add("not a number"))).toHaveProperty("done");
  expect([numbers(), s.behind()]).toEqual([[{ is: 1 }], 1]);
  // on PostgreSQL it is said that the views change, as a migration does
  const { mutate } = s.store as unknown as { mutate: (work: (on: any) => unknown, how: object) => Promise<unknown> };
  const drop = "drop view doc_numbers";
  await mutate((on) => (on.unsafe ? on.unsafe(`${drop} cascade`) : void on.run(drop)), { ddl: true });
  await until(() => !numbers().length, "the page is emptied");
  expect(s.behind()).toBe(0);
  await server.stop(true);
  await stop();
  error.mockRestore();
});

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

onEach("an agent whose doc can't be read is told so in plain words, and nothing is written", async (start) => {
  const { s, stop } = await start();
  const hooks = hooksOf(s.store)!;
  const ask = await byAgent(s, "add_thing", add("not kept"));
  const { ask: its } = hooks;
  const logged = spyOn(console, "error").mockImplementation(() => {});
  hooks.ask = () => Promise.reject(new Error("division by zero"));
  expect(await ask()).toContain("notes couldn't be read, so nothing was written");
  hooks.ask = its;
  expect(logged.mock.calls.flat().join()).toContain("division by zero");
  logged.mockRestore();
  expect(await s.read(1, "notes")).toEqual([]);
  // what may pass is said as it is anywhere
  const again = await byAgent(s, "add_thing", add("nor this"));
  hooks.ask = () => Promise.reject(Object.assign(new Error("Connection closed"), { errno: "08006" }));
  expect(await again().catch((e: Error) => e.message)).not.toContain("couldn't be read, so");
  hooks.ask = its;
  await stop();
});
