// Between a write being kept and its being told, on each kind of store: another telling may come first, and tell what the write
// changed. The write is still answered with it, and a page that replaced its own link goes on.
import { expect, test } from "bun:test";

import { SQL } from "bun";
import { catboat } from "catboat";

import { app, database, snapshotApp } from "../../../../src/app/app.ts";
import type { Catboat } from "../../../../src/runtime/loop.ts";
import type { Told } from "../../../../src/runtime/tell/compare.ts";
import type { LocalDocStore } from "../../../../src/store/store.ts";
import { loadPg, onPostgres, pgTest, POSTGRES_URL } from "../../../pg.ts";
import { until } from "../../../until.ts";
import { memoryObjects } from "../../store/snapshot/memory-objects.ts";

const { sql, fresh } = onPostgres();
const ROOT = "root-answered";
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

/** An app, what its code does to add a note by itself, and how it stops. */
type Running = { s: Catboat; byCode: () => unknown; stop: () => Promise<void> };

function onEach(name: string, walk: (on: Running) => Promise<void>) {
  test(`${name}, on SQLite`, async () => {
    const { s } = app(database(":memory:"), LITE, { root: ROOT });
    const store = s.store as LocalDocStore;
    await walk({ s, byCode: () => store.mutate((db) => void db.run(ADD)), stop: s.drain });
  });
  test(`${name}, on a snapshot`, async () => {
    const { s, store, stop } = await snapshotApp(memoryObjects().store, LITE, { root: ROOT, signals: false });
    await walk({ s, byCode: () => store.mutate((db) => void db.run(ADD)), stop });
  });
  pgTest(`${name}, on PostgreSQL`, async () => {
    const { postgresApp } = await loadPg();
    const { s, store, stop } = await postgresApp(sql, PG, { schema: fresh(), root: ROOT });
    await walk({ s, byCode: () => store.mutate((tx) => tx.unsafe(ADD)), stop });
  });
}

const add = (text: string) => ({ doc: "notes", kind: "a-note", fields: { text } });
const textsOf = (told: Told[]) => told.map(({ fields }) => fields?.text);

onEach("a write asked for as code's is told is answered with what it changed", async ({ s, byCode, stop }) => {
  await s.open(1, "notes");
  for (let i = 0; i < 20; i++) {
    void byCode();
    expect(textsOf(await s.write(1, add(`w${i}`)))).toContain(`w${i}`);
  }
  await stop();
});

onEach("and so it is with many tellings before its own, or another who opens the doc", async ({ s, byCode, stop }) => {
  await s.open(1, "notes");
  for (let i = 0; i < 20; i++) {
    const others = [...Array.from({ length: 5 }, () => s.changed()), s.open(1, "notes"), byCode()];
    expect(textsOf(await s.write(1, add(`w${i}`)))).toContain(`w${i}`);
    await Promise.all(others);
  }
  await stop();
});

onEach("a write asked for before the server stops is answered with what it changed", async ({ s, stop }) => {
  await s.open(1, "notes");
  const writing = ["one", "two", "three"].map((text) => s.write(1, add(text)));
  await stop();
  expect((await Promise.all(writing)).map(textsOf)).toEqual([["one"], ["two"], ["three"]]);
});

onEach(
  "a page that replaces its own link as others come and go goes on, and the link before opens nothing",
  async (on) => {
    const { s, stop } = on;
    const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
    const page = (link: string) => {
      const ws = new WebSocket(`ws://localhost:${server.port}/live`, {
        // @ts-expect-error Bun's WebSocket takes headers
        headers: { cookie: `link=${link}` },
      });
      const heard: Record<string, any>[] = [];
      ws.onmessage = (e) => heard.push(JSON.parse(e.data));
      ws.onclose = (e) => heard.push({ closed: e.code });
      return { ws, heard, opened: new Promise((resolve) => (ws.onopen = resolve)) };
    };
    const member = async (name: string) => (await s.read(1, "members")).find((t) => t.fields?.name === name)!;
    const linkOf = async (name: string) =>
      String((await member(name)).fields!.path)
        .split("/")
        .pop()!;
    await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
    await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Kit" } });
    const [sam, kits] = [await member("Sam"), await linkOf("Kit")];

    // as each message is heard there is more to tell, and each telling checks every page's link
    const tellings = () => void Array.from({ length: 20 }, () => s.changed());
    s.hear({ message: () => (tellings(), false), close() {} });
    const before = await linkOf("Sam");
    const { ws, heard, opened } = page(before);
    await opened;
    for (let mark = 1; mark <= 10; mark++) {
      ws.send(JSON.stringify({ doc: "members", kind: "a-member", key: sam.key, fields: { replace: 1 }, mark }));
      // another page comes, which says that somebody is here
      const other = page(kits);
      await until(() => heard.length);
      expect(heard.splice(0)).toEqual([{ doc: "members", done: mark }]);
      await other.opened;
      other.ws.close();
    }
    expect(await s.whoHas(before)).toBeNull();
    await server.stop(true);
    await stop();
  },
);

pgTest("a page that replaces a link kept in the app's own table goes on too, on PostgreSQL", async () => {
  const { openPostgresDocStore } = await loadPg();
  const schema = fresh();
  await sql.unsafe(`create schema ${schema}; set search_path to ${schema};
    create table person (id int primary key, token text not null); insert into person values (1, 'first');
    create view link (token, who, agent) as select token, id, 0 from person;
    create view doc_me (who, doc, kind, key, fields) as
      select id, 'me'::text, 'a-person'::text, id, jsonb_build_object('token', token) from person;
    create function renew() returns trigger language plpgsql as $$ begin
      update person set token = new.fields ->> 'token' where id = new.who; return new; end $$;
    create trigger renew instead of insert on doc_me for each row execute function renew(); reset search_path;`);
  // its own pool, as the statements of this one were prepared where `link` is another view
  const pool = new SQL(POSTGRES_URL!);
  const store = await openPostgresDocStore(pool, { schema });
  const s = catboat(store);
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  const ws = new WebSocket(`ws://localhost:${server.port}/live`, {
    // @ts-expect-error Bun's WebSocket takes headers
    headers: { cookie: "link=first" },
  });
  const heard: unknown[] = [];
  ws.onmessage = (e) => heard.push(JSON.parse(e.data));
  ws.onclose = (e) => heard.push({ closed: e.code });
  await new Promise((resolve) => (ws.onopen = resolve));
  for (const [i, token] of ["second", "third"].entries()) {
    ws.send(JSON.stringify({ doc: "me", kind: "a-person", fields: { token }, mark: i }));
    await until(() => heard.length > i);
  }
  expect(heard).toEqual([0, 1].map((mark) => ({ doc: "me", done: mark })));
  await server.stop(true);
  await s.drain();
  await pool.close();
});
