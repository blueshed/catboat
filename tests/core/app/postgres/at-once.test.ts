// Two writes at once, on SQLite and on PostgreSQL: each is kept whole or not at all, in the order it was asked for, by
// someone who may still write, and told before it is answered.
import { expect, test } from "bun:test";

import { app, database } from "../../../../src/app/app.ts";
import type { Catboat } from "../../../../src/runtime/loop.ts";
import { loadPg, onPostgres, pgTest } from "../../../pg.ts";
import { until } from "../../../until.ts";

const { sql, fresh } = onPostgres();
const ROOT = "root-at-once";

const LITE = `create table note (id integer primary key, text text not null check (text <> 'never'), seen integer);
  create view doc_notes (who, doc, kind, key, fields) as
    select a.who, 'notes', 'a-note', n.id, json_object('text', n.text, 'seen', n.seen) from asks a, note n;
  create trigger add_note instead of insert on doc_notes begin
    insert into note (text, seen) values (new.fields ->> 'text', (select count(*) from note));
  end;
  create trigger edit_note instead of update on doc_notes begin
    update note set text = new.fields ->> 'text' where id = new.key;
  end;`;
const PG = `create table note (id serial primary key, text text not null check (text <> 'never'), seen integer);
  create view doc_notes (who, doc, kind, key, fields) as
    select a.who, 'notes'::text, 'a-note'::text, n.id, jsonb_build_object('text', n.text, 'seen', n.seen)
    from asks a cross join note n;
  create function add_note() returns trigger language plpgsql as $$ begin
    insert into note (text, seen) values (new.fields ->> 'text', (select count(*) from note)); return new; end $$;
  create trigger add_note instead of insert on doc_notes for each row execute function add_note();
  create function edit_note() returns trigger language plpgsql as $$ begin
    update note set text = new.fields ->> 'text' where id = new.key; return new; end $$;
  create trigger edit_note instead of update on doc_notes for each row execute function edit_note();`;

function onBoth(name: string, walk: (s: Catboat) => Promise<void>) {
  test(`${name}, on SQLite`, async () => {
    const db = database(":memory:");
    const { s } = app(db, LITE, { root: ROOT });
    await walk(s);
    await s.drain();
  });
  pgTest(`${name}, on PostgreSQL`, async () => {
    const { postgresApp } = await loadPg();
    const { s, stop } = await postgresApp(sql, PG, { schema: fresh(), root: ROOT });
    try {
      await walk(s);
    } finally {
      await stop();
    }
  });
}

const add = (text: string) => ({ doc: "notes", kind: "a-note", fields: { text } });
const notes = async (s: Catboat) => (await s.read(1, "notes")).map((t) => t.fields as { text: string; seen: number });
const serving = (s: Catboat) => Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });

/** A page, by its link: all it hears, in order. */
async function page(server: { port?: number }, link = ROOT) {
  const ws = new WebSocket(`ws://localhost:${server.port}/live`, {
    // @ts-expect-error Bun's WebSocket takes headers
    headers: { cookie: `link=${link}` },
  });
  const heard: Record<string, any>[] = [];
  ws.onmessage = (e) => heard.push(JSON.parse(e.data));
  ws.onclose = (e) => heard.push({ closed: e.code });
  await new Promise((resolve) => (ws.onopen = resolve));
  return { heard, say: (...all: object[]) => all.forEach((m) => ws.send(JSON.stringify(m))), close: () => ws.close() };
}

onBoth("writes made at once are each made whole, in turn, and each answers what it told itself", async (s) => {
  await s.open(1, "notes");
  const words = ["one", "two", "three", "four", "five"];
  const told = await Promise.all(words.map((w) => s.write(1, add(w))));
  expect(told.map((t) => t.map((n) => (n.fields as { text: string }).text))).toEqual(words.map((w) => [w]));
  // each found all those before it
  expect(await notes(s)).toEqual(words.map((text, seen) => ({ text, seen })));
});

onBoth("of writes made at once, one refused keeps nothing and stops none", async (s) => {
  await s.open(1, "notes");
  const made = await Promise.allSettled(["one", "never", "two"].map((w) => s.write(1, add(w))));
  expect(made.map((m) => m.status)).toEqual(["fulfilled", "rejected", "fulfilled"]);
  expect((await notes(s)).map((n) => n.text)).toEqual(["one", "two"]);
});

onBoth("a page's writes are made in the order it sent them, each told before it is answered", async (s) => {
  const server = serving(s);
  const [ann, other] = [await page(server), await page(server)];
  for (const p of [ann, other]) p.say({ open: "notes" });
  await until(() => ann.heard.length && other.heard.length);
  ann.heard.length = other.heard.length = 0;
  ann.say(...[1, 2, 3, 4].map((mark) => ({ ...add(`n${mark}`), mark })));
  await until(() => ann.heard.length === 8);
  const heard = ann.heard.map((m) => (m.done ?? m.fields.text) as string | number);
  // those that wait together are told together
  expect(heard.filter((one) => typeof one === "string")).toEqual(["n1", "n2", "n3", "n4"]);
  expect(heard.filter((one) => typeof one === "number")).toEqual([1, 2, 3, 4]);
  for (const mark of [1, 2, 3, 4]) expect(heard.indexOf(`n${mark}`)).toBeLessThan(heard.indexOf(mark));
  await until(() => other.heard.length === 4);
  expect(other.heard.map((m) => m.fields.text)).toEqual(["n1", "n2", "n3", "n4"]);
  await server.stop(true);
});

onBoth("a link taken away and a write by it, made at once: the write isn't kept, and its page is shut", async (s) => {
  const server = serving(s);
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  const sam = (await s.read(1, "members")).find((t) => (t.fields as { name: string }).name === "Sam")!;
  const link = (sam.fields as { path: string }).path.split("/").pop()!;
  const theirs = await page(server, link);
  theirs.say({ open: "notes" });
  await until(() => theirs.heard.length);
  let ws: Parameters<typeof s.whoIs>[0] | undefined;
  s.hear({ message: (from, m) => ((ws = from), !!m.hello), close() {} });
  theirs.say({ hello: 1 });
  await until(() => ws);
  const [gone, late] = await Promise.allSettled([
    s.write(1, { doc: "members", kind: "a-member", key: sam.key, fields: null }),
    s.write(Number(sam.key), add("too late"), ws),
  ]);
  expect([gone.status, late.status]).toEqual(["fulfilled", "rejected"]);
  expect(await notes(s)).toEqual([]);
  await until(() => theirs.heard.some((m) => m.closed === 4401));
  await server.stop(true);
});

onBoth("pages that open, write and close as others do end with what is there, each change heard once", async (s) => {
  const server = serving(s);
  const pages = await Promise.all(Array.from({ length: 6 }, () => page(server)));
  const steady = pages[0]!;
  steady.say({ open: "notes" });
  await until(() => steady.heard.length);
  for (let i = 0; i < 60; i++) {
    const p = pages[1 + (i % 5)]!;
    p.say({ open: "notes" }, { ...add(`w${i}`), mark: i }, { close: "notes" });
    if (i % 7 === 0) await Bun.sleep(1);
    if (i % 5 === 0) void s.write(1, add(`code${i}`));
  }
  const last = await until(async () => {
    const all = await notes(s);
    return all.length === 72 && all;
  });
  await until(() => steady.heard.length === 1 + 72);
  // one opened now has what the page that was there throughout was told
  const late = await page(server);
  late.say({ open: "notes" });
  await until(() => late.heard.length);
  expect(late.heard[0]!.rev).toBe(steady.heard.at(-1)!.rev);
  expect(steady.heard.slice(1).map((m) => m.fields)).toEqual(last);
  expect(last.map((n) => n.seen)).toEqual(Array.from({ length: 72 }, (_, i) => i));
  await server.stop(true);
});
