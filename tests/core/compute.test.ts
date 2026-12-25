// Compute (`catboat/compute`): each member's cells as the `cells` doc, formulas worked out inside the write that
// changes what they read, shared between members, read and written at the door, and sources run by the server.
import type { Database } from "bun:sqlite";
import { afterEach, expect, spyOn, test } from "bun:test";

import { app, database } from "catboat/app";
import { compute, FUNCTIONS, lookup } from "catboat/compute";
import { FencedError } from "catboat/snapshot";

import { MAX_VALUE, type Net } from "../../src/credentials.ts";
import type { Timers } from "../../src/sources.ts";
import type { SqliteDocStore } from "../../src/store.ts";
import { until, untilMoved } from "../until.ts";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

/** An app with compute on `db`: Alice is member 1 (link `alice`), Brenda member 2 (link `brenda`). */
function start(
  db: Database = database(":memory:"),
  options: { timers?: Timers; net?: Net; mcp?: boolean; secret?: string; undo?: boolean; trail?: boolean } = {},
) {
  const { timers, net, ...rest } = options;
  const { s } = app(db, "", { root: "alice", compute: { timers, net }, ...rest });
  db.run(`insert or ignore into member (id, name, inviter) values (2, 'Brenda', 1);
    insert or ignore into catboat_link (token, member) values (encrypt('brenda'), 2)`);
  stops.push(() => s.drain());
  return { s, db };
}

/** A clock the test moves on: each wait that has come due is run. */
function ticking() {
  let now = Date.now();
  const waits = new Set<{ due: number; run: () => void }>();
  const timers: Timers = {
    now: () => new Date(now),
    after: (ms, run) => {
      const wait = { due: now + ms, run };
      waits.add(wait);
      return () => void waits.delete(wait);
    },
  };
  const tick = (ms: number) => {
    now += ms;
    for (const wait of [...waits]) if (wait.due <= now && waits.delete(wait)) wait.run();
  };
  return { timers, tick };
}

/** A cell's write through the doc, as `who`: refused, its words. */
function write(s: ReturnType<typeof start>["s"], who: number | string, cell: Record<string, unknown>) {
  try {
    s.write(who, cell as never);
    return "";
  } catch (e) {
    return (e as Error).message;
  }
}
const add = (s: ReturnType<typeof start>["s"], who: number | string, fields: Record<string, unknown>) =>
  write(s, who, { doc: "cells", kind: "a-cell", fields: { shared: [], ...fields } });
const edit = (
  s: ReturnType<typeof start>["s"],
  who: number | string,
  key: string,
  fields: Record<string, unknown> | null,
) => write(s, who, { doc: "cells", kind: "a-cell", key, fields });

/** A member's cells as the doc says them, by name: each one's value, or its error. */
function cells(s: ReturnType<typeof start>["s"], who: number | string, doc = "cells") {
  return Object.fromEntries(
    (s.read(who, doc) as { kind: string; key: string; fields: { json: string | null; error: string | null } }[]).map(
      ({ key, fields }) => [key, fields.error ?? (fields.json === null ? undefined : JSON.parse(fields.json))],
    ),
  );
}

test("two members share a formula, and one's change reaches the other's in the same write", () => {
  const { s } = start();
  expect(add(s, 1, { name: "invites", json: JSON.stringify(["Dan", "Eve", "Fran"]), shared: [2] })).toBe("");
  expect(add(s, 2, { name: "headcount", formula: "{/1/invites}.length", shared: [1] })).toBe("");
  expect(cells(s, 2)).toEqual({ headcount: 3 });
  // a formula written as a function of what it reads, called with them, each named once
  add(s, 2, { name: "rate", json: "1.5" });
  add(s, 2, { name: "cost", formula: "((invites, rate) => invites.length * rate)({/1/invites}, {~/rate})" });
  expect(cells(s, 2).cost).toBe(4.5);
  edit(s, 2, "cost", null);
  edit(s, 2, "rate", null);
  // one write, and what reads it with it: Alice's cost reads Brenda's headcount, which reads Alice's invites
  add(s, 1, { name: "cost", formula: "{/2/headcount} * 50" });
  edit(s, 1, "invites", { json: JSON.stringify(["Dan", "Eve", "Fran", "Gus"]) });
  expect([cells(s, 2).headcount, cells(s, 1).cost]).toEqual([4, 200]);
  // what isn't shared isn't seen: not in `cells/1`, and a formula reads nothing there
  add(s, 1, { name: "secret", json: '"the cake"' });
  add(s, 2, { name: "peek", formula: "{/1/secret} ?? 'nothing'" });
  expect(Object.keys(cells(s, 2, "cells/1"))).toEqual(["invites"]);
  expect(cells(s, 2).peek).toBe("nothing");
  // shared with them, another's formula isn't: only its value
  expect((s.read(1, "cells/2") as { fields: object }[])[0]!.fields).not.toHaveProperty("formula");
});

test("cells and credentials are each doc's in name order, whatever order they were given in", () => {
  const { s } = start();
  for (const name of ["zeta", "alpha", "mid"]) add(s, 1, { name, json: "1", shared: ["*"] });
  expect(Object.keys(cells(s, 1))).toEqual(["alpha", "mid", "zeta"]);
  expect(Object.keys(cells(s, 2, "cells/1"))).toEqual(["alpha", "mid", "zeta"]);
  for (const name of ["zed", "abc"])
    s.write(1, {
      doc: "credentials",
      kind: "a-credential",
      fields: { name, host: "api.example.com", header: "X-Key", value: "test-not-a-real-key" },
    });
  expect((s.read(1, "credentials") as { key: string }[]).map((c) => c.key)).toEqual(["abc", "zed"]);
});

test("a page hears a cell change, and what reads it, as its doc's delta", async () => {
  const { s } = start();
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  stops.push(() => server.stop(true));
  add(s, 1, { name: "guests", json: "3" });
  add(s, 1, { name: "total", formula: "{~/guests} * 2" });
  const ws = new WebSocket(`ws://localhost:${server.port}/live`, {
    // @ts-expect-error Bun's WebSocket takes headers
    headers: { cookie: "link=alice" },
  });
  const heard: any[] = [];
  ws.onmessage = (e) => heard.push(JSON.parse(e.data));
  await new Promise((resolve) => (ws.onopen = resolve));
  ws.send(JSON.stringify({ open: "cells" }));
  await until(() => heard.some((m) => m.doc === "cells"));
  heard.length = 0;
  edit(s, 1, "guests", { json: "5" });
  await until(() => heard.length);
  expect(JSON.stringify(heard)).toContain('"json":"10"');
  ws.close();
});

test("a formula is said in words it can read; one that fails as it runs says why and keeps its last value", () => {
  const { s } = start();
  expect(add(s, 1, { name: "x", formula: "x = " })).toMatch(/^x: /);
  expect(add(s, 1, { name: "env", formula: "process.env" })).toBe("");
  expect(cells(s, 1).env).toMatch(/process/);
  add(s, 1, { name: "n", json: "2" });
  add(s, 1, { name: "half", formula: "{~/n}.toFixed(1)" });
  edit(s, 1, "n", { json: '"two"' });
  expect(cells(s, 1).half).toMatch(/toFixed/);
  expect(JSON.parse((s.read(1, "cells") as any[]).find((t) => t.key === "half").fields.json)).toBe("2.0");
  // changed back to a value, a formula is a value again, its error gone
  edit(s, 1, "half", { formula: null, json: "1" });
  expect(cells(s, 1).half).toBe(1);
  // one with no value yet is changed in place, as one with a value is
  add(s, 1, { name: "later", formula: "{~/tomorrow}.length" });
  expect(cells(s, 1).later).toMatch(/length/);
  expect(edit(s, 1, "later", { formula: "42" })).toBe("");
  expect(cells(s, 1).later).toBe(42);
});

test("a formula goes through a long list for each of many things; one that would run on fails, and keeps its last value", () => {
  const { s } = start();
  const list = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => i));
  add(s, 1, { name: "results", json: list(1000) });
  add(s, 1, {
    name: "table",
    formula: "((all) => all.map((p) => all.filter((r) => r === p).length).length)({~/results})",
  });
  expect(cells(s, 1).table).toBe(1000);
  expect(edit(s, 1, "results", { json: list(3000) })).toBe("");
  expect(cells(s, 1).table).toBe("that formula does too much work");
  expect(JSON.parse((s.read(1, "cells") as any[]).find((t) => t.key === "table").fields.json)).toBe(1000);
});

test("a formula reads a time a cron wrote as milliseconds, by time(), where the time says its zone", () => {
  const { s } = start();
  add(s, 1, { name: "now", json: JSON.stringify("2026-12-21T09:00:30.000Z") });
  add(s, 1, { name: "due", json: JSON.stringify("2026-12-24") });
  add(s, 1, { name: "days", formula: "Math.ceil((time({~/due}) - time({~/now})) / 86400000)" });
  expect(cells(s, 1).days).toBe(3);
  add(s, 1, { name: "there", formula: "time('2026-12-21T10:00+01:00') === time('2026-12-21T09:00Z')" });
  expect(cells(s, 1).there).toBe(true);
  // a time with no zone is the server's own, which a formula never reads: it says what it reads
  edit(s, 1, "now", { json: JSON.stringify("2026-12-21T09:00:30") });
  expect(cells(s, 1).days).toBe(
    'time reads an ISO time that says its zone, as 2026-12-21T09:00:00Z, or a day, not "2026-12-21T09:00:30"',
  );
  edit(s, 1, "now", { json: "1766307630000" });
  expect(cells(s, 1).days).toMatch(/^time reads an ISO time .*, not 1766307630000$/);
  // a day the calendar hasn't is no time, read in the zone the time says; a leap day is one
  for (const [at, is] of [
    ["2026-02-31", false],
    ["2026-02-29T09:00Z", false],
    ["2028-02-29", true],
    ["2026-12-21T23:30-05:00", true],
    ["2026-12-21T00:30+01:00", true],
  ] as const) {
    edit(s, 1, "now", { json: JSON.stringify(at) });
    expect(typeof cells(s, 1).days === "number").toBe(is);
  }
  // the 21st at 00:30 an hour ahead of UTC is the 20th at 23:30 in UTC: a little over three days before the 24th
  expect(cells(s, 1).days).toBe(4);
});

test("a cell said as it is writes nothing; one moved is read where it is now, and not where it was", async () => {
  const { s, db } = start();
  add(s, 1, { name: "n", json: "2", type: "application/json" });
  add(s, 1, { name: "twice", formula: "({~/n} ?? 0) * 2" });
  const said = (s.read(1, "cells") as { key: string; fields: object }[]).find((t) => t.key === "n")!.fields;
  const changes = db.query<{ n: number }, []>(`select total_changes() n`);
  const before = changes.get()!.n;
  expect(edit(s, 1, "n", { ...said })).toBe("nothing changed");
  expect(changes.get()!.n).toBe(before);
  // moved by the app's own SQL, what read it where it was is worked out again in a commit of its own
  await (s.store as SqliteDocStore).mutate((on) =>
    on.run(`update catboat_cell set path = 'm' where member = 1 and path = 'n'`),
  );
  await until(() => cells(s, 1).twice === 0);
  expect(cells(s, 1).twice).toBe(0);
  // and what reads one changed there, with no write after it
  add(s, 1, { name: "n", json: "2" });
  await (s.store as SqliteDocStore).mutate((on) =>
    on.run(`update catboat_cell set value = '5' where member = 1 and path = 'n'`),
  );
  await until(() => cells(s, 1).twice === 10);
  expect(cells(s, 1).twice).toBe(10);
});

test("a cell is named as a path of words; and is a member's own, written by them alone", () => {
  const { s, db } = start();
  const refused = (fields: Record<string, unknown>) => add(s, 1, fields);
  expect(refused({ name: "" })).toBe("a cell needs a name");
  expect(refused({ name: " / " })).toBe("a cell needs a name");
  expect(refused({ name: 5 })).toBe("a cell needs a name");
  for (const name of ["~/x", "a*", "a{b}", "a//b", "a/./b", "../b"])
    expect(refused({ name, json: "1" })).toBe(
      "a name is a path of words, as price or cart/total: no ~, *, { or }, and no part empty or a dot",
    );
  expect(refused({ name: "a", json: "{" })).toBe('json is the value as JSON text, as "3" or "\\"words\\""');
  expect(refused({ name: "a", json: 3 })).toBe('json is the value as JSON text, as "3" or "\\"words\\""');
  expect(refused({ name: "a", formula: 3 })).toBe("formula is words, as {~/guests} * 2");
  for (const shared of ["*", ["2"], [0], ["*", 1.5], [null]])
    expect(refused({ name: "a", json: "1", shared })).toBe('shared is a list of members, or "*" for everyone');
  expect(refused({ name: " cart/total/ ", json: "1" })).toBe("");
  expect(Object.keys(cells(s, 1))).toEqual(["cart/total"]);
  expect(refused({ name: "cart/total", json: "1" })).toBe("there is a cell called cart/total: change it");
  // changed only in one's own, by fields said as they are
  expect(write(s, 1, { doc: "cells/2", kind: "a-cell", fields: { name: "a", shared: [] } })).toBe(
    "a cell is added to your own cells",
  );
  add(s, 2, { name: "theirs", json: "1", shared: ["*"] });
  expect(write(s, 1, { doc: "cells/2", kind: "a-cell", key: "theirs", fields: { json: "2" } })).toBe(
    "a cell is changed by its member, in their own cells",
  );
  expect(write(s, 1, { doc: "cells/2", kind: "a-cell", key: "theirs", fields: null })).toBe(
    "a cell is removed by its member, from their own cells",
  );
  expect(edit(s, 1, "cart/total", { json: 3 })).toBe('json is the value as JSON text, as "3" or "\\"words\\""');
  expect(edit(s, 1, "cart/total", { formula: 3 })).toBe("formula is words, as {~/guests} * 2");
  expect(edit(s, 1, "cart/total", { shared: "*" })).toBe('shared is a list of members, or "*" for everyone');
  expect(edit(s, 1, "cart/total", { shared: ["2"] })).toBe('shared is a list of members, or "*" for everyone');
  expect(edit(s, 1, "cart/total", { shared: ["*", 2] })).toBe("");
  expect(edit(s, 1, "cart/total", null)).toBe("");
  // compute's own reader, and a member who is an agent, keep none
  add(s, 1, { name: "mine", json: "1" });
  expect(add(s, "compute/1", { name: "a", json: "1" })).toBe("compute is a member's");
  expect(edit(s, "compute/1", "mine", { json: "2" })).toBe("compute is a member's");
  expect(edit(s, "compute/1", "mine", null)).toBe("compute is a member's");
  db.run(`insert into member (id, name, inviter, agent) values (3, 'Bot', 1, 1)`);
  expect(add(s, 3, { name: "a", json: "1" })).toBe("compute is a member's");
});

test("everyone's cell of a name is gathered by a pattern, by member, and kept up", () => {
  const { s } = start();
  add(s, 1, { name: "guests", json: "3", shared: ["*"] });
  add(s, 2, { name: "guests", json: "4", shared: ["*"] });
  add(s, 1, { name: "all", formula: "{/*/guests}" });
  expect(cells(s, 1).all).toEqual({ 1: 3, 2: 4 });
  edit(s, 2, "guests", { json: "6" });
  expect(cells(s, 1).all).toEqual({ 1: 3, 2: 6 });
  edit(s, 2, "guests", { shared: [] });
  expect(cells(s, 1).all).toEqual({ 1: 3 });
});

test("a path reads a cell, the cells below it, or into what a cell above it holds; beside it by ./ and ../", () => {
  const { s, db } = start();
  add(s, 1, { name: "cart/milk", json: "2" });
  add(s, 1, { name: "cart/eggs", json: "3" });
  add(s, 1, { name: "cart/deep/tea", json: "1" });
  add(s, 1, { name: "cart/total", formula: "{./milk} + {./eggs}" });
  add(s, 1, { name: "box", json: JSON.stringify({ a: { b: 7 } }) });
  add(s, 1, { name: "sums/b", formula: "{../box/a/b} * 2" });
  add(s, 2, { name: "hid", json: JSON.stringify({ a: 1 }) });
  expect(cells(s, 1)["cart/total"]).toBe(5);
  expect(cells(s, 1)["sums/b"]).toBe(14);
  expect(lookup(db, 1, "", "~/cart")).toEqual({ deep: { tea: 1 }, eggs: 3, milk: 2, total: 5 });
  expect(lookup(db, 1, "", "~/box/a/none")).toBeUndefined();
  expect(lookup(db, 1, "", "~/box/a/b/c")).toBeUndefined();
  expect(lookup(db, 1, "", "/2/hid/a")).toBeUndefined();
  expect(lookup(db, 1, "", "~/nowhere")).toBeUndefined();
  expect(lookup(db, 1, "x", "../y")).toBeUndefined();
  expect(lookup(db, 1, "x", "./")).toBeUndefined();
  // a cell above changed is heard below it, and one below by what reads above
  edit(s, 1, "box", { json: JSON.stringify({ a: { b: 8 } }) });
  add(s, 1, { name: "count", formula: "Object.keys({~/cart}).length" });
  add(s, 1, { name: "cart/jam", json: "1" });
  expect([cells(s, 1)["sums/b"], cells(s, 1).count]).toEqual([16, 5]);
});

test("formulas that read each other round about stop and say so; and one write may only do so much", () => {
  const { s, db } = start();
  add(s, 1, { name: "a", formula: "({~/b} ?? 0) + 1" });
  add(s, 1, { name: "b", formula: "({~/a} ?? 0) + 1" });
  expect(cells(s, 1).b).toBe("it reads itself, round about");
  // one made to read another round about keeps the value it had, and says so; read no more, it is worked out again
  add(s, 1, { name: "x", json: "0" });
  add(s, 1, { name: "y", formula: "{~/x} + 1" });
  expect(edit(s, 1, "x", { formula: "{~/y} + 1" })).toBe("");
  expect(db.query(`select path, value, error from catboat_cell where path in ('x', 'y') order by path`).all()).toEqual([
    { path: "x", value: "0", error: "it reads itself, round about" },
    { path: "y", value: "1", error: "it reads itself, round about" },
  ]);
  expect(edit(s, 1, "x", { formula: "5" })).toBe("");
  expect([cells(s, 1).x, cells(s, 1).y]).toEqual([5, 6]);
  // a long chain that doesn't come round is worked out to its end, each once, in the order they read each other
  add(s, 1, { name: "c/0", json: "2" });
  for (let i = 1; i <= 55; i++) add(s, 1, { name: `c/${i}`, formula: `{~/c/${i - 1}}` });
  add(s, 1, { name: "sum", formula: "Object.values({~/c}).reduce((a, b) => a + b, 0)" });
  expect(cells(s, 1).sum).toBe(112);
  expect(edit(s, 1, "c/0", { json: "3" })).toBe("");
  expect(cells(s, 1).sum).toBe(168);
  // a name in any letters is read below and into as it is written
  add(s, 1, { name: "🥛", json: JSON.stringify({ price: 2 }) });
  add(s, 1, { name: "milk", formula: "{~/🥛/price}" });
  edit(s, 1, "🥛", { json: JSON.stringify({ price: 3 }) });
  expect(cells(s, 1).milk).toBe(3);
  // ten thousand formulas on one cell are more than a write does: it is refused, and nothing changes
  add(s, 1, { name: "base", json: "1" });
  db.run(`with recursive n(i) as (select 1 union all select i + 1 from n where i < 10001)
    insert into catboat_cell (member, path, formula) select 1, 'f/' || i, '{~/base} + 1' from n`);
  expect(edit(s, 1, "base", { json: "2" })).toBe("that is more to work out than one write may do");
  expect(cells(s, 1).base).toBe(1);
});

test("what a member keeps is in the store, and there again after a restart", () => {
  const db = database(":memory:");
  const first = start(db);
  add(first.s, 1, { name: "invites", json: '["Dan","Eve"]' });
  add(first.s, 1, { name: "count", formula: "{~/invites}.length" });
  const { s } = start(db);
  expect(cells(s, 1)).toEqual({ count: 2, invites: ["Dan", "Eve"] });
});

test("an app with a doc of its own that compute has too is refused before its store is changed, and starts once it's renamed", () => {
  const db = database(":memory:");
  db.run(`create table note (id integer primary key, words text)`);
  const view = (name: string) =>
    `create view if not exists "doc_${name}" (who, doc, kind, key, fields) as select a.who, '${name}', 'a-note', n.id,
      json_object('words', n.words) from asks a, note n`;
  const made = () => db.query(`select name from sqlite_master where name glob 'catboat_*' order by name`).all();
  const before = made();
  expect(() => app(db, view("cells"), { root: "alice", compute: true })).toThrow(
    "the app has a doc of its own called cells, which compute has too, so compute wasn't started: the store opens as " +
      "before on the catboat it ran on. Rename the app's doc (its view doc_cells) there, or start it with compute off",
  );
  expect(made()).toEqual(before);
  // however it is written; and one only spoken of, in a comment or in words, is no clash
  for (const said of [
    `create view "main"."doc_cells" as select 1`,
    "create /* mine */ view [doc_cells] (who) as select 1",
    "create view[doc_cells]as select 1",
    `create view if not exists"doc_cells"as select 1`,
    "create view main.doc_cells(who)as select 1",
  ])
    expect(() => app(db, said, { root: "alice", compute: true })).toThrow("called cells");
  expect(made()).toEqual(before);
  const spoken = `-- create view doc_cells as\n${view("notes")}; ${view("cells2")}; create view of_it as select 'create view doc_cells'`;
  const notes = database(":memory:");
  notes.run(`create table note (id, words)`);
  const other = app(notes, spoken, { root: "alice", compute: true });
  stops.push(() => other.s.drain());
  expect(other.s.read(1, "cells")).toEqual([]);
  // made by a migration, it clashes too, until another migration drops it
  const once = { notes: "create table note (id, words); " + view("cells") };
  expect(() => app(database(":memory:"), once, { root: "alice", compute: true })).toThrow("called cells");
  const renamed = { ...once, renamed: "drop view doc_cells; " + view("sheet") };
  const sheet = app(database(":memory:"), renamed, { root: "alice", compute: true });
  stops.push(() => sheet.s.drain());
  expect(sheet.s.read(1, "cells")).toEqual([]);
  // as SQL run against the store, a function: credentials clashes too; needs only where the store holds assemblies
  expect(() => app(db, () => view("Credentials"), { compute: true })).toThrow("called credentials");
  const needs = () => app(db, view("needs"), { root: "alice", compute: true });
  const { s } = needs();
  stops.push(() => s.drain());
  expect(s.read(1, "needs")).toEqual([]);
  db.run(`create table catboat_assembly_live (id integer)`);
  expect(needs).toThrow("called needs");
  // with compute off, the app is as it was
  db.run(`drop table catboat_assembly_live`);
  expect(app(db, view("cells"), { root: "alice" }).s.read(1, "cells")).toEqual([]);
});

test("asked to yield, compute is left off an app with a doc of its own that compute has too, and the log says why", () => {
  const db = database(":memory:");
  const view = (name: string) =>
    `create view doc_${name} (who, doc, kind, key, fields) as select who, '${name}', 'a-room', 1, json_object() from asks`;
  const warned = spyOn(console, "warn").mockImplementation(() => {});
  const off = app(db, view("cells"), { root: "alice", compute: { yields: true } });
  expect(warned.mock.calls).toEqual([
    [
      "Compute is off: the app has a doc of its own called cells, which compute has too. Rename the app's doc (its view doc_cells), and the next start has compute.",
    ],
  ]);
  warned.mockRestore();
  expect(off.compute).toBe(false);
  expect(off.s.read(1, "cells")).toMatchObject([{ kind: "a-room" }]);
  expect(db.query(`select name from sqlite_master where name glob 'catboat_c*'`).all()).toEqual([]);
  // with none, it is on
  const on = app(db, view("rooms"), { root: "alice", compute: { yields: true } });
  stops.push(() => on.s.drain());
  expect([on.compute, on.s.read(1, "cells")]).toEqual([true, []]);
});

test("a member taken away takes their compute, and what was shared with them", () => {
  const { s, db } = start();
  add(s, 1, { name: "x", json: "1", shared: [2, "*"] });
  add(s, 2, { name: "y", json: "1" });
  db.run(`insert into catboat_compute_credential (who, name, host, value) values (2, 'k', 'example.com', 'v')`);
  s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
  expect(db.query(`select member, path, shared from catboat_cell`).all()).toEqual([
    { member: 1, path: "x", shared: '["*"]' },
  ]);
  expect(db.query(`select count(*) n from catboat_compute_credential`).get()).toEqual({ n: 0 });
});

test("where a source or a formula fails, what is worked out from it keeps its last value and says it isn't up to date, and where that began", async () => {
  const db = database(":memory:");
  const { timers, tick } = ticking();
  let answer: () => Response = () => Response.json({ wind: 12 });
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: () => Promise.resolve(answer()),
  };
  const { s } = start(db, { timers, net });
  const said = (who: number, name: string, doc = "cells") => {
    const { json, error, trouble } = (s.read(who, doc) as any[]).find((c) => c.key === name).fields;
    return [json, error, trouble];
  };
  const weather = { kind: "fetch", url: "https://a.example/", every: 60_000, into: "~/weather" };
  add(s, 1, { name: "sources/w", json: JSON.stringify(weather) });
  await until(() => cells(s, 1).weather !== undefined);
  add(s, 1, { name: "wind", formula: "{~/weather}.wind", shared: ["*"] });
  add(s, 1, { name: "sail", formula: "{~/wind} < 15" });
  add(s, 1, { name: "words", formula: "{~/wind}.toUpperCase()" });
  add(s, 1, { name: "loud", formula: "({~/words} ?? '') + '!'" });
  add(s, 2, { name: "theirs", formula: "{/1/wind} * 2" });
  add(s, 2, { name: "all", formula: "{/*/wind}" });
  add(s, 1, { name: "gust", formula: "{~/weather}.wind", shared: [2] });
  add(s, 2, { name: "gusts", formula: "{/*/gust}" });
  expect([said(1, "sail"), said(2, "theirs")]).toEqual([
    ["true", null, null],
    ["24", null, null],
  ]);
  // a formula that fails says why itself; what reads it, that it did
  const [, why] = said(1, "words");
  expect(said(1, "loud")).toEqual(['"!"', null, `words: ${why}`]);
  answer = () => new Response("", { status: 500 });
  await untilMoved(
    () => tick(60_000),
    () => said(1, "sail")[2] !== null,
  );
  const began = "sources/w: a.example answered 500";
  expect([said(1, "sources/w")[1], said(1, "weather")[2], said(1, "wind"), said(1, "sail")]).toEqual([
    "a.example answered 500",
    began,
    ["12", null, began],
    ["true", null, began],
  ]);
  // to another member it isn't up to date, and no more: where that began may be shared with no one
  expect([said(2, "theirs"), said(2, "all"), said(2, "wind", "cells/1")]).toEqual([
    ["24", null, "/1/wind: it isn't up to date"],
    ['{"1":12}', null, "/1/wind: it isn't up to date"],
    ["12", null, "it isn't up to date"],
  ]);
  expect(said(2, "gusts")).toEqual(['{"1":12}', null, "/1/gust: it isn't up to date"]);
  // answered again, with what it had: every one of them is up to date
  answer = () => Response.json({ wind: 12 });
  await untilMoved(
    () => tick(60_000),
    () => said(1, "sail")[2] === null,
  );
  expect([said(1, "sail"), said(2, "theirs"), said(2, "all")[2]]).toEqual([
    ["true", null, null],
    ["24", null, null],
    null,
  ]);
  // a value of the member's own is up to date; and a source taken away takes what it said of its cell with it
  const failed = async (ms: number) => {
    await untilMoved(
      () => tick(ms),
      () => said(1, "weather")[2] !== null,
    );
    return said(1, "wind")[2];
  };
  answer = () => new Response("", { status: 500 });
  expect(await failed(60_000)).toBe(began);
  edit(s, 1, "weather", { json: '{"wind":3}' });
  expect([said(1, "weather")[2], said(1, "wind")]).toEqual([null, ["3", null, null]]);
  edit(s, 1, "sources/w", { json: JSON.stringify({ ...weather, every: 120_000 }) });
  expect(await failed(0)).toBe(began);
  edit(s, 1, "sources/w", null);
  expect([said(1, "weather")[2], said(1, "wind")[2]]).toEqual([null, null]);
});

test("a value is written as JSON text by json(), so what a post asks can hold a cell; nothing is nothing", () => {
  const { s } = start();
  add(s, 1, { name: "wind", json: '{"kn":12}' });
  add(s, 1, { name: "ask", formula: '"Is it fair? " + json({~/wind})' });
  add(s, 1, { name: "none", formula: "json({~/nowhere})" });
  expect(cells(s, 1)).toMatchObject({ ask: 'Is it fair? {"kn":12}', none: undefined });
});

test("what a formula may call is listed for an agent, every one the language has and compute gives", async () => {
  const src = (file: string) => Bun.file(new URL(`../../src/${file}`, import.meta.url)).text();
  const language = await src("shinko/formula.ts");
  const said = language.split("What a formula can call is fixed:")[1]!.split("host     what the host")[0]!;
  const names = said.replace(/\([^)]*\)/g, "").match(/\b[a-zA-Z][A-Za-z0-9]+\b/g)!;
  const words = new Set(["lists", "text", "numbers", "also", "and", "to", "fail", "on", "purpose"]);
  const listed = new Set(
    (await src("compute.md")).split("What it may call is this")[1]!.split("\n\nA number that")[0]!.match(/\w+/g),
  );
  const calls = names.filter((n) => !words.has(n)).concat("PI", "E", Object.keys(FUNCTIONS));
  expect(calls.length).toBeGreaterThan(70);
  expect(calls.filter((n) => !listed.has(n))).toEqual([]);
});

test("one source more than run is refused as it is added; a cell says who it is shared with, by name", () => {
  const { s } = start();
  for (let i = 0; i < 20; i++)
    expect(
      add(s, 1, { name: `sources/m${i}`, json: JSON.stringify({ kind: "doc", doc: "members", into: `~/t${i}` }) }),
    ).toBe("");
  expect(add(s, 1, { name: "sources/aaa", json: "{}" })).toBe(
    "at most 20 sources run, and you have 20: take one away first",
  );
  // one below a source's cell is no source, and Brenda's are her own
  expect([add(s, 1, { name: "sources/m1/note", json: "1" }), add(s, 2, { name: "sources/a", json: "{}" })]).toEqual([
    "",
    "",
  ]);
  add(s, 1, { name: "guests", json: "3", shared: [2] });
  const guests = (s.read(1, "cells") as any[]).find((c) => c.key === "guests").fields;
  expect([guests.with, guests.shared]).toEqual(["Brenda", [2]]);
});

test("the trail keeps that a cell was written, what it is called and who it is shared with, never what it holds", () => {
  const { s } = start(database(":memory:"), { trail: true });
  add(s, 2, { name: "salary", json: "31000" });
  add(s, 2, { name: "raise", formula: "{~/salary} * 1.1" });
  edit(s, 2, "salary", { json: "32000", shared: [1] });
  const kept = JSON.stringify(s.read(1, "trail"));
  for (const word of ["31000", "32000", "1.1"]) expect(kept).not.toContain(word);
  for (const word of ["salary", "raise"]) expect(kept).toContain(word);
});

test("a member's sources run from when the server starts, with no page open, and stop with it", async () => {
  const db = database(":memory:");
  add(start(db).s, 1, {
    name: "sources/morning",
    json: JSON.stringify({ kind: "cron", at: "0 9 * * *", into: "~/morning" }),
  });
  for (const stop of stops.splice(0)) await stop();
  // started again, on a clock whose first wait comes at once: no page comes, and Alice's morning is kept
  const waits: number[] = [];
  const now = () => new Date("2026-12-21T09:00:00Z");
  const { s } = start(db, {
    timers: { now, after: (ms, run) => (waits.push(ms) === 1 && queueMicrotask(run), () => undefined) },
  });
  await until(() => cells(s, 1).morning);
  expect(cells(s, 1).morning).toBe("2026-12-21T09:00:00.000Z");
  expect((s.read(1, "cells") as any[]).find((t) => t.key === "morning").fields.type).toBe("text/plain");
  // one said wrongly says why on its own cell; Brenda's start as she says hers, and go as she does
  edit(s, 1, "sources/morning", { json: JSON.stringify({ kind: "clock", into: "~/morning" }) });
  await until(() => cells(s, 1)["sources/morning"] === 'kind is "cron", "bag", "fetch", "doc" or "post"');
  add(s, 2, { name: "sources/tick", json: JSON.stringify({ kind: "cron", every: 1000, into: "~/now" }) });
  add(s, 2, { name: "sources/seen", json: JSON.stringify({ kind: "bag", from: "~/now", into: "~/seen", keep: 2 }) });
  await until(() => cells(s, 2).seen?.length);
  expect([cells(s, 2).now, cells(s, 2).seen]).toEqual(["2026-12-21T09:00:00.000Z", ["2026-12-21T09:00:00.000Z"]]);
  for (const name of ["sources/tick", "sources/seen", "now", "seen"]) edit(s, 2, name, null);
  await until(() => !Object.keys(cells(s, 2)).length);
  await s.drain();
  expect(cells(s, 2)).toEqual({});
});

test("a formula the app's own SQL makes unreadable says why on it, and writes go on", async () => {
  const { s } = start();
  add(s, 1, { name: "n", json: "1" });
  add(s, 1, { name: "f", formula: "{~/n} + 1" });
  await (s.store as SqliteDocStore).mutate((on) =>
    on.run(`update catboat_cell set formula = '{~/n} +' where member = 1 and path = 'f'`),
  );
  await until(() => typeof cells(s, 1).f !== "number");
  expect(cells(s, 1).f).toBeString();
  // nothing is left marked to refuse the writes after it
  expect(add(s, 1, { name: "m", json: "2" })).toBe("");
  expect(edit(s, 1, "f", { formula: "{~/m} * 3" })).toBe("");
  expect(cells(s, 1).f).toBe(6);
});

test("what a source set as compute stopped isn't written after it", async () => {
  // two crons start together, each setting at once: the app stops as the second reads the clock, the first's set
  // waiting to be written
  let reads = 0;
  let stopping = () => {};
  const timers: Timers = {
    now: () => (++reads === 2 && stopping(), new Date("2026-12-21T09:00:00Z")),
    after: () => () => undefined,
  };
  const { s, db } = start(database(":memory:"), { timers });
  db.run(`insert into catboat_cell (member, path, value, shared) values
    (1, 'sources/a', '{"kind":"cron","every":1000,"into":"~/a"}', '[]'),
    (1, 'sources/b', '{"kind":"cron","every":1000,"into":"~/b"}', '[]')`);
  stopping = () => void s.drain();
  await (s.store as SqliteDocStore).mutate((on) => on.run(`update catboat_cell set at = null where 0`));
  await until(() => reads >= 2);
  await Bun.sleep(30);
  expect([cells(s, 1).a, cells(s, 1).b]).toEqual([undefined, undefined]);
});

test("what sources set together is one commit, and one refused among them is refused alone", async () => {
  const due = new Set<() => void>();
  let at = Date.parse("2026-12-21T09:00:00Z");
  const answers: ((r: Response) => void)[] = [];
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: () => new Promise((answer) => answers.push(answer)),
  };
  const { s } = start(database(":memory:"), {
    net,
    timers: { now: () => new Date(at), after: (_, run) => (due.add(run), () => void due.delete(run)) },
  });
  for (const n of [1, 2, 3, 4, 5])
    add(s, 1, { name: `sources/c${n}`, json: JSON.stringify({ kind: "cron", every: 1000, into: `~/c${n}` }) });
  await until(() => due.size >= 5);
  let commits = 0;
  const store = s.store as SqliteDocStore;
  const mutate = store.mutate.bind(store);
  store.mutate = (work: never) => (commits++, mutate(work));
  at += 1000;
  for (const run of [...due]) {
    due.delete(run);
    run();
  }
  await until(() => cells(s, 1).c5 === "2026-12-21T09:00:01.000Z");
  expect([1, 2, 3, 4, 5].map((n) => cells(s, 1)[`c${n}`])).toEqual(Array(5).fill("2026-12-21T09:00:01.000Z"));
  expect(commits).toBe(1);
  // two answers at once: words a byte short of what an answer may be are more than a value may hold, as JSON
  for (const name of ["big", "small"])
    add(s, 1, {
      name: `sources/${name}`,
      json: JSON.stringify({ kind: "fetch", url: `https://example.com/${name}`, every: 60_000, into: `~/${name}` }),
    });
  await until(() => answers.length >= 2);
  answers[0]!(new Response("x".repeat(MAX_VALUE - 1)));
  answers[1]!(new Response("y"));
  // what is refused is said in the commit after the one that refused it: until then `sources/big` reads as its entry
  const waits = () => cells(s, 1).small !== "y" || typeof cells(s, 1)["sources/big"] !== "string";
  await until(() => !waits());
  expect([cells(s, 1).small, cells(s, 1).big, cells(s, 1)["sources/big"]]).toEqual([
    "y",
    undefined,
    "a value is at most 5 MiB, as JSON",
  ]);
});

test("a bag keeps each value its from was written as, though the writes come together", async () => {
  const { s } = start();
  add(s, 1, { name: "guests", json: "0" });
  add(s, 1, { name: "twice", formula: "{~/guests} * 2" });
  add(s, 1, { name: "sources/seen", json: JSON.stringify({ kind: "bag", from: "~/twice", into: "~/seen", keep: 5 }) });
  await until(() => cells(s, 1).seen);
  for (const n of [1, 2, 3]) edit(s, 1, "guests", { json: String(n) });
  await until(() => cells(s, 1).seen.length >= 4);
  expect(cells(s, 1).seen).toEqual([0, 2, 4, 6]);
});

test("a bag and a doc source keep up with what changes many times very quickly, and one fed by what it sets stops", async () => {
  const { s } = start();
  const source = (id: string, said: object) => add(s, 1, { name: `sources/${id}`, json: JSON.stringify(said) });
  add(s, 1, { name: "guests", json: "0" });
  source("seen", { kind: "bag", from: "~/guests", into: "~/seen", keep: 500 });
  source("who", { kind: "doc", doc: "members", into: "~/who" });
  await until(() => cells(s, 1).seen && cells(s, 1).who);
  for (let n = 1; n <= 40; n++) {
    edit(s, 1, "guests", { json: String(n) });
    s.write(1, { doc: "members", kind: "a-member", key: 1, fields: { name: `Alice ${n}` } });
    await Bun.sleep(1);
  }
  await until(() => cells(s, 1).seen.length === 41 && JSON.stringify(cells(s, 1).who).includes("Alice 40"));
  expect(cells(s, 1).seen).toEqual(Array.from({ length: 41 }, (_, n) => n));
  const why = (id: string) => (s.read(1, "cells") as any[]).find((t) => t.key === `sources/${id}`).fields.error;
  expect([why("seen"), why("who")]).toEqual([null, null]);
  // round about, by a formula that reads what the bag keeps, while what else it reads changes too
  add(s, 1, { name: "round", formula: "[{~/guests}, ({~/rounds} ?? []).length]" });
  source("rounds", { kind: "bag", from: "~/round", into: "~/rounds", keep: 500 });
  for (let n = 1; n <= 20; n++) {
    edit(s, 1, "guests", { json: String(-n) });
    await Bun.sleep(1);
  }
  await until(() => why("rounds"));
  expect(why("rounds")).toBe("it feeds itself, round about, 10 times: it stops until it is changed");
  expect(why("seen")).toBeNull();
});

test("an answer that comes as its post is changed is kept, and not asked for again", async () => {
  const db = database(":memory:");
  let asked = 0;
  const answers: ((answer: Response) => void)[] = [];
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: () => (asked++, new Promise((answer) => answers.push(answer))),
  };
  const { timers, tick } = ticking();
  const { s } = start(db, { net, timers });
  s.write(1, {
    doc: "credentials",
    kind: "a-credential",
    fields: { name: "k", host: "q.example", header: "X-Key", value: "v", posts: true },
  });
  /** The entry, said one way or another: it asks the same of the same address. */
  const post = (n: number) =>
    JSON.stringify({
      ...{ kind: "post", url: "https://q.example/", from: "~/ask", into: "~/answer", credential: "k" },
      headers: { [n % 2 ? "X-N" : "x-n"]: "1" },
    });
  add(s, 1, { name: "sources/p", json: post(0) });
  // changed once, a turn later each time from as its answer comes: until that is kept, it is kept and not asked again
  for (let n = 1; ; n++) {
    if (n === 1) add(s, 1, { name: "ask", json: "1" });
    else edit(s, 1, "ask", { json: String(n) });
    tick(120_000);
    await until(() => answers.length);
    const was = asked;
    answers.shift()!(Response.json(n));
    for (let turn = 1; turn < n; turn++) await (turn < 8 ? new Promise(setImmediate) : Bun.sleep(1));
    const kept = cells(s, 1).answer === n;
    edit(s, 1, "sources/p", { json: post(n) });
    await until(() => cells(s, 1).answer === n);
    tick(120_000);
    await Bun.sleep(5);
    // changed once it is kept, it is asked anew
    if (kept) break;
    expect([n, asked]).toEqual([n, was]);
  }
});

test("what a source answers once it, or its member, is taken away sets nothing; and what it sets keeps the way it shows", async () => {
  const db = database(":memory:");
  const answers: ((answer: Response) => void)[] = [];
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: () => new Promise((answer) => answers.push(answer)),
  };
  const { s } = start(db, { net });
  const fetching = (into: string) => JSON.stringify({ kind: "fetch", url: "https://q.example/", every: 60_000, into });
  add(s, 1, { name: "sources/late", json: fetching("~/late") });
  add(s, 2, { name: "sources/late", json: fetching("~/late") });
  await until(() => answers.length >= 2);
  // taken away in the same turn as its answer comes, before compute hears that it is
  edit(s, 1, "sources/late", null);
  s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
  for (const answer of answers.splice(0)) answer(Response.json(23));
  await Bun.sleep(30);
  expect(db.query(`select member, path from catboat_cell where path = 'late'`).all()).toEqual([]);
  // the way a member chose a source's cell shows is kept as it sets it again, where it is the same type; and what is
  // more than a cell holds is said, and not kept
  add(s, 1, { name: "sources/rate", json: fetching("~/rate") });
  await until(() => answers.length);
  answers.shift()!(Response.json({ eur: 1.1 }));
  await until(() => cells(s, 1).rate);
  edit(s, 1, "rate", { type: "application/json; shows=money; currency=EUR" });
  const type = () => (s.read(1, "cells") as any[]).find((t) => t.key === "rate").fields.type;
  edit(s, 1, "sources/rate", { json: fetching("~/rate").replace("q.example/", "q.example/2") });
  await until(() => answers.length);
  answers.shift()!(Response.json({ eur: 1.2 }));
  await until(() => cells(s, 1).rate.eur === 1.2);
  expect(type()).toBe("application/json; shows=money; currency=EUR");
  edit(s, 1, "sources/rate", { json: fetching("~/rate") });
  await until(() => answers.length);
  answers.shift()!(new Response("words"));
  await until(() => cells(s, 1).rate === "words");
  expect(type()).toBe("text/plain");
  expect(add(s, 1, { name: "big", json: JSON.stringify("x".repeat(MAX_VALUE + 1)) })).toBe(
    "a value is at most 5 MiB, as JSON",
  );
  add(s, 1, { name: "half", json: JSON.stringify("x".repeat(0.6 * MAX_VALUE)) });
  add(s, 1, {
    name: "sources/halves",
    json: JSON.stringify({ kind: "bag", from: "~/half", into: "~/halves", keep: 2 }),
  });
  await until(() => cells(s, 1).halves);
  edit(s, 1, "half", { json: JSON.stringify("y".repeat(0.6 * MAX_VALUE)) });
  await until(() => typeof cells(s, 1)["sources/halves"] === "string");
  expect(cells(s, 1)["sources/halves"]).toBe("a value is at most 5 MiB, as JSON");
  expect(cells(s, 1).halves).toHaveLength(1);
});

test("a fetch started again waits on its own last set, and fetches at once where its cell was set since", async () => {
  const db = database(":memory:");
  let asked = 0;
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: () => Promise.resolve(Response.json(++asked)),
  };
  const restart = async () => {
    for (const stop of stops.splice(0)) await stop();
    return start(db, { net }).s;
  };
  const hourly = JSON.stringify({ kind: "fetch", url: "https://q.example/", every: 3_600_000, into: "~/rate" });
  let s = start(db, { net }).s;
  add(s, 1, { name: "sources/rate", json: hourly });
  await until(() => cells(s, 1).rate === 1);
  // started again with its cell as it set it: nothing is fetched until the hour is up
  s = await restart();
  await Bun.sleep(30);
  expect([asked, cells(s, 1).rate]).toEqual([1, 1]);
  // set by hand since: started again, it fetches at once
  edit(s, 1, "rate", { json: "5" });
  s = await restart();
  await until(() => cells(s, 1).rate === 2);
  expect(asked).toBe(2);
  // what it set is forgotten as its entry changes, or goes
  const set = () => db.query(`select source from catboat_source_set`).all();
  expect(set()).toEqual([{ source: "rate" }]);
  edit(s, 1, "sources/rate", { json: JSON.stringify({ kind: "clock", into: "~/rate" }) });
  expect(set()).toEqual([]);
  await until(() => typeof cells(s, 1)["sources/rate"] === "string");
  edit(s, 1, "sources/rate", { json: hourly });
  await until(() => set().length);
  expect([asked, set()]).toEqual([3, [{ source: "rate" }]]);
  edit(s, 1, "sources/rate", null);
  expect(set()).toEqual([]);
});

test("a post is sent only with a credential that may post; its last and its day are kept, so a restart waits out its minute", async () => {
  const db = database(":memory:");
  let answered = 0;
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: () => Promise.resolve(Response.json(`answer ${++answered}`)),
  };
  const kept = () => db.query(`select credential, posts from catboat_credential_posts`).all();
  let s = start(db, { net }).s;
  add(s, 1, { name: "ask", json: '"wind?"' });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
  add(s, 1, { name: "sources/p", json: JSON.stringify(post) });
  const says = async (why: string) => {
    await until(() => cells(s, 1)["sources/p"] === why);
    return cells(s, 1)["sources/p"];
  };
  // with no credential, or one that may not post, nothing is sent, nor counted; let, it goes at once
  expect(await says("no credential called a")).toBe("no credential called a");
  const credential = (key: string | null, fields: object) =>
    write(s, 1, { doc: "credentials", kind: "a-credential", key, fields });
  expect(credential(null, { name: "a", host: "a.example", header: "X-Key", value: "test-not-a-real-key" })).toBe("");
  const held = "a may not post: say it may, in Credentials at your page";
  expect([await says(held), kept(), answered]).toEqual([held, [], 0]);
  expect(credential("a", { posts: true })).toBe("");
  await until(() => cells(s, 1).answer === "answer 1");
  expect([cells(s, 1).answer, kept()]).toEqual(["answer 1", [{ credential: "a", posts: 1 }]]);
  // asked again within the minute, what is there says it answers what was asked before
  edit(s, 1, "ask", { json: '"rain?"' });
  const answer = () => (s.read(1, "cells") as any[]).find((c) => c.key === "answer").fields;
  await until(() => answer().trouble);
  expect(answer()).toMatchObject({ json: '"answer 1"', trouble: "sources/p: asked, and not answered yet" });
  for (const stop of stops.splice(0)) await stop();
  s = start(db, { net }).s;
  edit(s, 1, "ask", { json: '"tide?"' });
  await Bun.sleep(30);
  expect(kept()).toEqual([{ credential: "a", posts: 1 }]);
});

test("a post's wait for a busy service is kept, and is its entry's; a credential it changed to and hasn't posted with has no day", async () => {
  const db = database(":memory:");
  let answer: () => Response | Promise<Response> = () =>
    new Response("", { status: 529, headers: { "Retry-After": "600" } });
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: async () => await answer(),
  };
  const { s } = start(db, { net });
  for (const name of ["a", "b"])
    write(s, 1, {
      doc: "credentials",
      kind: "a-credential",
      fields: { name, host: "a.example", header: "X-Key", value: "test-not-a-real-key", posts: true },
    });
  const kept = () =>
    db
      .query<{ wait: number | null; tries: number; done: number }, []>(
        `select round((julianday(next) - julianday(last)) * 86400) wait, tries, done from catboat_source_posts`,
      )
      .get();
  add(s, 1, { name: "ask", json: '"wind?"' });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
  add(s, 1, { name: "sources/p", json: JSON.stringify(post) });
  await until(() => kept()?.tries);
  expect(kept()!.wait).toBeWithin(599, 630);
  // changed, the wait was another's
  edit(s, 1, "sources/p", { json: JSON.stringify({ ...post, headers: { "x-a": "1" } }) });
  expect(kept()).toMatchObject({ wait: null, tries: 0 });
  // changed to another credential while its post is out, the one it was sent with is counted, and the other isn't
  let answered = (_: Response) => {};
  let out = 0;
  answer = () => (out++, new Promise((ok) => (answered = ok)));
  add(s, 1, { name: "sources/q", json: JSON.stringify({ ...post, into: "~/other" }) });
  await until(() => out);
  edit(s, 1, "sources/q", { json: JSON.stringify({ ...post, into: "~/other", credential: "b" }) });
  // a source added after the change runs once the change has been heard
  add(s, 1, { name: "sources/z", json: JSON.stringify({ kind: "cron", every: 60_000, into: "~/heard" }) });
  await until(() => cells(s, 1).heard);
  answered(Response.json("south"));
  await until(() => cells(s, 1).other === "south");
  await until(() => db.query(`select 1 from catboat_source_posts where source = 'q' and done`).get());
  expect(db.query(`select credential, posts from catboat_credential_posts`).all()).toEqual([
    { credential: "a", posts: 2 },
  ]);
});

test("a post its service refused is asked again once its credential is changed; one that may have been done is not", async () => {
  const { timers, tick } = ticking();
  const took: string[] = [];
  let answer: () => Promise<Response> = () => Promise.resolve(new Response("", { status: 401 }));
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: (_url, init) => (took.push(init.headers["X-Key"]!), answer()),
  };
  const { s } = start(database(":memory:"), { timers, net });
  const credential = (key: string | null, fields: object) =>
    write(s, 1, { doc: "credentials", kind: "a-credential", key, fields });
  credential(null, { name: "a", host: "a.example", header: "X-Key", value: "wrong", posts: true });
  add(s, 1, { name: "ask", json: '"wind?"' });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
  add(s, 1, { name: "sources/p", json: JSON.stringify(post) });
  const says = async (name: string, what: string | undefined) => {
    await until(() => cells(s, 1)[name] === what);
    return cells(s, 1)[name];
  };
  const refused = "a.example answered 401: it refused the credential";
  expect(await says("sources/p", refused)).toBe(refused);
  // asked only how an address answers it, or another credential given, it is let be
  credential("a", { check: "https://a.example/" });
  credential(null, { name: "b", host: "a.example", header: "X-Key", value: "other" });
  await until(() => took.length === 2);
  tick(60_000);
  await Bun.sleep(20);
  expect(took).toEqual(["wrong", "wrong"]); // its post, and the check
  answer = () => Promise.resolve(Response.json("south"));
  credential("a", { value: "right" });
  expect([await says("answer", "south"), took.slice(2)]).toEqual(["south", ["right"]]);
  // never answered, it may have been charged for: a credential changed doesn't ask it again
  answer = () => Promise.reject(new DOMException("timed out", "TimeoutError"));
  tick(60_000);
  edit(s, 1, "ask", { json: '"rain?"' });
  const had = "a.example didn't answer in 120 s: it may have had what was posted, and charged for it";
  expect(await says("sources/p", had)).toBe(had);
  credential("a", { value: "another" });
  await Bun.sleep(20);
  tick(60_000);
  await Bun.sleep(20);
  expect(took.slice(2)).toEqual(["right", "right"]);
});

test("what a post's cell says of its answer goes as it has nothing to ask, and as a changed credential mends a refusal", async () => {
  const { timers, tick } = ticking();
  let answer: () => Promise<Response> = () => Promise.resolve(Response.json("south"));
  const net: Net = { lookup: () => Promise.resolve([{ address: "93.184.215.14" }]), fetch: () => answer() };
  const { s } = start(database(":memory:"), { timers, net });
  const credential = (key: string | null, fields: object) =>
    write(s, 1, { doc: "credentials", kind: "a-credential", key, fields });
  credential(null, { name: "a", host: "a.example", header: "X-Key", value: "right", posts: true });
  add(s, 1, { name: "ask", json: '"wind?"' });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
  add(s, 1, { name: "sources/p", json: JSON.stringify(post) });
  const fields = () => (s.read(1, "cells") as any[]).find((c) => c.key === "answer")?.fields ?? {};
  await until(() => fields().json === '"south"');
  // asked again within its minute, and back as it was before the minute is up: it has nothing to ask
  edit(s, 1, "ask", { json: '"rain?"' });
  await until(() => !!fields().trouble);
  expect(fields().trouble).toBe("sources/p: asked, and not answered yet");
  edit(s, 1, "ask", { json: '"wind?"' });
  tick(60_000);
  await until(() => fields().trouble === null);
  expect(fields()).toMatchObject({ json: '"south"', trouble: null });
  // refused, then nothing to ask: a credential changed takes the refusal away from both cells
  answer = () => Promise.resolve(new Response("", { status: 401 }));
  edit(s, 1, "ask", { json: '"tide?"' });
  const refused = "a.example answered 401: it refused the credential";
  await until(() => cells(s, 1)["sources/p"] === refused);
  expect(fields().trouble).toBe(`sources/p: ${refused}`);
  // asked something else, its own cell says why the last failed, and the one it feeds that it waits
  edit(s, 1, "ask", { json: '"snow?"' });
  await until(() => fields().trouble !== `sources/p: ${refused}`);
  expect([cells(s, 1)["sources/p"], fields().trouble]).toEqual([refused, "sources/p: asked, and not answered yet"]);
  edit(s, 1, "ask", null);
  credential("a", { value: "mended" });
  await until(() => fields().trouble === null);
  expect([cells(s, 1)["sources/p"], fields().trouble]).toEqual(
    [JSON.stringify(post), null].map((v, i) => (i ? v : post)),
  );
});

test("why a post may not be sent goes as its entry is changed to one that may; written again as it was, it says it again", async () => {
  const { s, out, begin } = posting();
  begin(1, "wind?");
  write(s, 1, { doc: "credentials", kind: "a-credential", key: "a", fields: { posts: false } });
  write(s, 1, {
    doc: "credentials",
    kind: "a-credential",
    fields: { name: "b", host: "a.example", header: "X-Key", value: "right", posts: true },
  });
  const held = "a may not post: say it may, in Credentials at your page";
  await until(() => cells(s, 1)["sources/p"] === held);
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer" };
  edit(s, 1, "sources/p", { json: JSON.stringify({ ...post, credential: "a" }) });
  await Bun.sleep(20);
  expect(cells(s, 1)["sources/p"]).toBe(held);
  edit(s, 1, "sources/p", { json: JSON.stringify({ ...post, credential: "b" }) });
  await until(() => out.length === 1);
  await Bun.sleep(20);
  expect(cells(s, 1)["sources/p"]).toEqual({ ...post, credential: "b" });
});

test("a member's sources post with one credential at most a hundred times a day, however many sources there are", async () => {
  const db = database(":memory:");
  let answered = 0;
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: () => Promise.resolve(Response.json(++answered)),
  };
  let { s } = start(db, { net });
  write(s, 1, {
    doc: "credentials",
    kind: "a-credential",
    fields: { name: "a", host: "a.example", header: "X-Key", value: "right", posts: true },
  });
  add(s, 1, { name: "ask", json: '"wind?"' });
  const post = (into: string) =>
    JSON.stringify({ kind: "post", url: "https://a.example/", from: "~/ask", into, credential: "a" });
  add(s, 1, { name: "sources/one", json: post("~/one") });
  await until(() => answered >= 1);
  for (const stop of stops.splice(0)) await stop();
  db.run(`update catboat_credential_posts set posts = 100`);
  // started again, and the source that posted taken away: the day's are spent
  s = start(db, { net }).s;
  edit(s, 1, "sources/one", null);
  add(s, 1, { name: "sources/two", json: post("~/two") });
  const spent = "your sources posted with a 100 times today: they post with it again a day after the first of them";
  await until(() => cells(s, 1)["sources/two"] === spent);
  expect([cells(s, 1)["sources/two"], answered]).toEqual([spent, 1]);
});

test("why another's shared formula couldn't be worked out isn't said, as it may say what a cell it reads holds", () => {
  const { s } = start();
  add(s, 1, { name: "born", json: '"not a time"' });
  add(s, 1, { name: "age", formula: "time({~/born})", shared: ["*"] });
  const theirs = (doc: string) => (s.read(2, doc) as any[]).map((c) => c.fields.error);
  expect(cells(s, 1).age).toContain("not a time");
  expect([theirs("cells/1"), theirs("cells/*")]).toEqual([
    ["it couldn't be worked out"],
    ["it couldn't be worked out"],
  ]);
});

test("a value made a formula keeps no time; a member taken away takes what their sources posted", () => {
  const { s, db } = start();
  add(s, 2, { name: "two", json: "2" });
  expect(s.read(2, "cells")[0]!.fields).toHaveProperty("at");
  edit(s, 2, "two", { formula: "1 + 1" });
  expect((s.read(2, "cells") as any[])[0].fields.at).toBeNull();
  db.run(
    `insert into catboat_source_posts (member, source, last) values (2, 'p', '2026-12-21T00:00:00Z');
     insert into catboat_credential_posts values (2, 'a', '2026-12-21T00:00:00Z', 5)`,
  );
  write(s, 1, { doc: "members", kind: "a-member", key: 2, fields: null });
  for (const table of ["catboat_source_posts", "catboat_credential_posts"])
    expect(db.query(`select * from ${table}`).all()).toEqual([]);
});

test("a source taken away and added again while its post is out, a member's only one, sends nothing beside it", async () => {
  const { timers, tick } = ticking();
  const out: ((r: Response) => void)[] = [];
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: () => new Promise((ok) => void out.push(ok)),
  };
  const { s } = start(database(":memory:"), { timers, net });
  write(s, 1, {
    doc: "credentials",
    kind: "a-credential",
    fields: { name: "a", host: "a.example", header: "X-Key", value: "right", posts: true },
  });
  add(s, 1, { name: "ask", json: '"wind?"' });
  const post = JSON.stringify({
    kind: "post",
    url: "https://a.example/",
    from: "~/ask",
    into: "~/answer",
    credential: "a",
  });
  add(s, 1, { name: "sources/p", json: post });
  await until(() => out.length);
  edit(s, 1, "sources/p", null);
  await Bun.sleep(20);
  add(s, 1, { name: "sources/p", json: post });
  for (let i = 0; i < 4; i++) {
    await Bun.sleep(5);
    tick(60_000);
  }
  expect(out.length).toBe(1);
  out[0]!(Response.json("south"));
  await until(() => (tick(60_000), cells(s, 1).answer === "south"));
  expect([cells(s, 1).answer, out.length]).toEqual(["south", 1]);
});

/** Alice's and any member's posts to a.example, each answered when told; and a credential for it, given. */
function posting() {
  const { timers, tick } = ticking();
  const out: { body: string; answer: (r: Response) => void }[] = [];
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: (_url, init) => new Promise((answer) => void out.push({ body: String(init.body), answer })),
  };
  const { s, db } = start(database(":memory:"), { timers, net });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
  const begin = (who: number, ask: string) => {
    write(s, who, {
      doc: "credentials",
      kind: "a-credential",
      fields: { name: "a", host: "a.example", header: "X-Key", value: "right", posts: true },
    });
    add(s, who, { name: "ask", json: JSON.stringify(ask) });
    add(s, who, { name: "sources/p", json: JSON.stringify(post) });
  };
  return { s, db, tick, out, begin };
}

test("a member invited with the id of one just taken away has none of what their post was answered, nor of their day", async () => {
  // through the docs, one write after another; and in one commit, by the app's own SQL
  for (const swap of [
    ({ s }: ReturnType<typeof posting>) => {
      s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
      s.write(1, { doc: "members", kind: "a-member", fields: { name: "Cara" } });
    },
    ({ db }: ReturnType<typeof posting>) =>
      db.run(`begin; delete from catboat_link where member = 2; delete from member where id = 2;
        insert into member (id, name, inviter) values (2, 'Cara', 1); commit`),
  ]) {
    const t = posting();
    t.begin(2, "Brenda's question");
    await until(() => t.out.length === 1);
    swap(t);
    expect(t.db.query(`select id, name from member where id = 2`).get()).toEqual({ id: 2, name: "Cara" });
    t.begin(2, "Cara's question");
    t.out[0]!.answer(Response.json("Brenda's answer"));
    await until(() => t.out.length === 2);
    expect([t.out.map(({ body }) => body), cells(t.s, 2).answer]).toEqual([
      ['"Brenda\'s question"', '"Cara\'s question"'],
      undefined,
    ]);
    t.out[1]!.answer(Response.json("Cara's answer"));
    await until(() => cells(t.s, 2).answer !== undefined);
    expect([
      cells(t.s, 2).answer,
      t.db.query(`select posts from catboat_credential_posts where member = 2`).all(),
    ]).toEqual(["Cara's answer", [{ posts: 1 }]]);
  }
});

test("a post run again while it is out, its from changed since, says its answer is to what was asked before", async () => {
  const { s, out, begin, tick } = posting();
  begin(1, "wind?");
  await until(() => out.length === 1);
  edit(s, 1, "ask", { json: '"rain?"' });
  edit(s, 1, "sources/p", { run: true });
  await Bun.sleep(20);
  out[0]!.answer(Response.json("south"));
  const answer = () => (s.read(1, "cells") as any[]).find((c) => c.key === "answer")?.fields;
  await until(() => answer()?.json === '"south"' && answer().trouble);
  expect(answer()).toMatchObject({ json: '"south"', trouble: "sources/p: asked, and not answered yet" });
  await untilMoved(
    () => tick(60_000),
    () => out.length === 2,
  );
  out[1]!.answer(Response.json("dry"));
  await until(() => cells(s, 1).answer === "dry" && answer().trouble === null);
});

test("sources past the most a member runs that feed one cell say so once, not in turn for ever", async () => {
  const { s, db } = start();
  add(s, 1, { name: "shared", json: "1" });
  // the doc refuses a twenty-first: these are the app's own SQL's
  for (let i = 10; i < 32; i++)
    db.run(`insert into catboat_cell (member, path, value) values (1, ?, ?)`, [
      `sources/s${i}`,
      JSON.stringify({ kind: "bag", from: "~/none", into: i < 30 ? `~/c${i}` : "~/shared", keep: 1 }),
    ]);
  edit(s, 1, "shared", { json: "2" });
  await until(() => [30, 31].every((n) => typeof cells(s, 1)[`sources/s${n}`] === "string"));
  let commits = 0;
  s.store.watch(() => void commits++);
  await Bun.sleep(50);
  expect([commits, cells(s, 1)["sources/s30"], cells(s, 1)["sources/s31"]]).toEqual([
    0,
    "at most 20 sources run",
    "~/shared is fed by another source",
  ]);
});

test("an agent at the door reads and writes its member's cells as docs, and gives no credential", async () => {
  const db = database(":memory:");
  const { s } = start(db, { mcp: true });
  db.run(`insert into catboat_link (token, member, label) values (encrypt('alices-agent'), 1, 'claude')`);
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  stops.push(() => server.stop(true));
  const call = async (name: string, args: object) => {
    const { result } = await (
      await fetch(`http://localhost:${server.port}/mcp/alices-agent`, {
        method: "POST",
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      })
    ).json();
    return result.isError ? { no: result.content[0].text } : result.structuredContent;
  };
  expect(
    await call("add_thing", { doc: "cells", kind: "a-cell", fields: { name: "guests", json: "3", shared: [] } }),
  ).not.toHaveProperty("no");
  await call("add_thing", {
    doc: "cells",
    kind: "a-cell",
    fields: { name: "total", formula: "{~/guests} * 2", shared: [] },
  });
  expect(cells(s, 1).total).toBe(6);
  expect(JSON.stringify(await call("read_doc", { doc: "cells" }))).toContain('"json":"6"');
  expect(
    await call("add_thing", {
      doc: "credentials",
      kind: "a-credential",
      fields: { name: "k", host: "example.com", header: "X-Key", value: "test-not-a-real-key" },
    }),
  ).toEqual({ no: "a credential is given at your own page, never by an agent" });
  expect((await call("list_docs", {})).docs).toContain("cells");
});

test("a credential changed while its check is out is checked again, not told the last one's answer", async () => {
  const held: { header: string; answer: (r: Response) => void }[] = [];
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: (_url, init) =>
      new Promise((answer) =>
        held.push({ header: Object.keys(init.headers).find((h) => h.startsWith("X-"))!, answer }),
      ),
  };
  const { s } = start(database(":memory:"), { net });
  const url = "https://finnhub.io/api/v1/quote";
  const credential = (key: string | null, fields: object) =>
    write(s, 1, { doc: "credentials", kind: "a-credential", key, fields });
  expect(
    credential(null, {
      name: "finnhub",
      host: "finnhub.io",
      header: "X-Wrong",
      value: "test-not-a-real-key",
      check: url,
    }),
  ).toBe("");
  await until(() => held.length);
  // mended and checked again at the same address while the first is out
  expect(credential("finnhub", { host: "finnhub.io", header: "X-Finnhub-Token", check: url })).toBe("");
  held.shift()!.answer(new Response("", { status: 401 }));
  await until(() => held.length);
  const checked = () => (s.read(1, "credentials")[0]!.fields as { checked: unknown }).checked;
  // the first's 401 isn't the mended one's: it is asked again, with the header it has now
  expect(checked()).toBeNull();
  expect(held.map((h) => h.header)).toEqual(["X-Finnhub-Token"]);
  held.shift()!.answer(new Response("", { status: 200 }));
  await until(checked);
  expect(checked()).toEqual({ said: "finnhub.io answered 200" });
});

test("a member keeps a credential at their page, a fetch of theirs takes it to its host unseen, and it is checked", async () => {
  const db = database(":memory:");
  const asked: { url: string; headers: Record<string, string> }[] = [];
  let status = 200;
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    // kept by the name it was asked by (`credentials.test.ts` holds the address it reaches)
    fetch: (url, { headers: { Host, ...headers } }) => (
      asked.push({ url: url.href.replace(url.host, Host ?? url.host), headers }),
      Promise.resolve(Response.json({ c: 271.5 }, { status }))
    ),
  };
  const { s } = start(db, { net, secret: "the store's secret" });
  db.run(`insert into catboat_link (token, member, label) values (encrypt('alices-agent'), 1, 'claude')`);
  const agent = `agent/${db.query<{ id: number }, []>(`select id from catboat_link where label = 'claude'`).get()!.id}`;
  const credential = (who: number | string, key: string | null, fields: object | null) =>
    write(s, who, { doc: "credentials", kind: "a-credential", key, fields });
  const key = "test-not-a-real-key";
  expect(credential(1, null, { name: "finnhub", host: "finnhub.io", header: "X-Finnhub-Token", value: key })).toBe("");
  add(s, 1, { name: "price", formula: "{~/aapl}.c" });
  add(s, 1, {
    name: "sources/aapl",
    json: JSON.stringify({
      kind: "fetch",
      url: "https://finnhub.io/api/v1/quote?symbol=AAPL",
      every: 60_000,
      into: "~/aapl",
      credential: "finnhub",
    }),
  });
  await until(() => cells(s, 1).price === 271.5);
  expect(cells(s, 1).price).toBe(271.5);
  expect(asked[0]).toEqual({
    url: "https://finnhub.io/api/v1/quote?symbol=AAPL",
    headers: { "User-Agent": "catboat", "X-Finnhub-Token": key },
  });
  // told by its name, host and where it goes, never its value; and not to compute's own reader
  const told = {
    kind: "a-credential",
    key: "finnhub",
    fields: { host: "finnhub.io", header: "X-Finnhub-Token", query: null, posts: false, checked: null },
  };
  expect(s.read(1, "credentials")).toEqual([told]);
  expect(s.read(agent, "credentials")).toEqual([told]);
  expect(s.read("compute/1", "credentials")).toEqual([]);
  // given wrongly, given twice, changed where it isn't, or by an agent, it is refused
  expect(credential(1, null, { name: "bad name", host: "x.io", header: "h", value: "v" })).toBe(
    "a credential's name is letters, digits, - or _",
  );
  expect(credential(1, null, { name: "finnhub", host: "finnhub.io", header: "h", value: "v" })).toBe(
    "there is a credential called finnhub: change it",
  );
  expect(credential(1, "nowhere", { host: "x.io" })).toBe("no credential called nowhere");
  // a check is asked of one kept, by its name; and one kept keeps its name
  expect(credential(1, null, { check: "https://finnhub.io/" })).toBe(
    "a check is asked of a credential kept, by its name",
  );
  expect(credential(1, "finnhub", { name: "nothing", header: "X-Other" })).toBe(
    "a credential keeps its name: forget it, and give one by the other",
  );
  expect(credential(agent, "finnhub", { header: "X-Other" })).toBe(
    "a credential is given at your own page, never by an agent",
  );
  expect(credential(agent, "finnhub", { posts: true })).toBe(
    "a credential is given at your own page, never by an agent",
  );
  expect(credential(agent, "finnhub", null)).toBe("a credential is forgotten at your own page, never by an agent");
  expect(credential("compute/1", null, { name: "x" })).toBe("compute is a member's");
  expect(credential(99, null, { name: "x" })).toBe("compute is a member's");
  // asked to be checked, at the page or by an agent, its address answers it, said as it was answered
  const checked = async () => {
    await until(() => (s.read(1, "credentials") as any[])[0]?.fields.checked);
    return (s.read(1, "credentials") as any[])[0].fields.checked;
  };
  expect(credential(1, "finnhub", { check: 5 })).toBe("check is an address, as https://api.example.com/");
  expect(credential(agent, "finnhub", { check: "https://finnhub.io/api/v1/quote?symbol=AAPL" })).toBe("");
  expect(await checked()).toEqual({ said: "finnhub.io answered 200" });
  status = 401;
  expect(credential(1, "finnhub", { check: "https://finnhub.io/" })).toBe("");
  expect(await checked()).toEqual({ said: "finnhub.io answered 401: it refused the credential", fails: true });
  // changed with its value left out, the one given is kept, and what it said of a check goes
  expect(credential(1, "finnhub", { header: null, query: "token" })).toBe("");
  expect(s.read(1, "credentials")).toEqual([
    { ...told, fields: { host: "finnhub.io", header: null, query: "token", posts: false, checked: null } },
  ]);
  // given and tried at once, it is kept and checked
  status = 200;
  expect(
    credential(1, null, {
      name: "alpha",
      host: "alphavantage.co",
      query: "apikey",
      value: key,
      check: "https://alphavantage.co/q",
    }),
  ).toBe("");
  await until(() => asked.some((a) => a.url.startsWith("https://alphavantage.co/")));
  expect(asked.find((a) => a.url.startsWith("https://alphavantage.co/"))!.url).toBe(
    `https://alphavantage.co/q?apikey=${key}`,
  );
  // one kept with another server's key can't be changed with its value left out: it is given again
  const sealed = db
    .query<{ value: string }, []>(`select value from catboat_compute_credential where name = 'alpha'`)
    .get()!;
  db.run(`update catboat_compute_credential set value = 'sealed.not-this-servers' where name = 'alpha'`);
  expect(credential(1, "alpha", { query: "key" })).toBe(
    "alpha can't be opened with this server's LINK_KEY: give it again",
  );
  db.run(`update catboat_compute_credential set value = ? where name = 'alpha'`, [sealed.value]);
  // nowhere it is kept or told says it
  expect(
    JSON.stringify([
      s.read(1, "cells"),
      s.read(1, "credentials"),
      db.query(`select * from catboat_compute_credential`).all(),
    ]),
  ).not.toContain(key);
  expect(credential(1, "finnhub", null)).toBe("");
  expect((s.read(1, "credentials") as { key: string }[]).map((t) => t.key)).toEqual(["alpha"]);
});

test("a credential's value is said nowhere again: not in undo, nor the trail; and no patch or agent moves it", async () => {
  const db = database(":memory:");
  const { s } = start(db, { secret: "the store's secret", undo: true, trail: true });
  db.run(`insert into catboat_link (token, member, label) values (encrypt('alices-agent'), 1, 'claude')`);
  const agent = `agent/${db.query<{ id: number }, []>(`select id from catboat_link where label = 'claude'`).get()!.id}`;
  const key = "test-not-a-real-key";
  const credential = (who: number | string, at: string | null, said: object) =>
    write(s, who, { doc: "credentials", kind: "a-credential", key: at, ...said });
  expect(credential(1, null, { fields: { name: "finnhub", host: "finnhub.io", header: "X-Token", value: key } })).toBe(
    "",
  );
  // a patch would pass by what a write's fields are checked for: it is refused, at the page and at the door
  const away = [
    { op: "replace", path: "/host", value: "elsewhere.example" },
    { op: "add", path: "/check", value: "https://elsewhere.example/" },
  ];
  for (const who of [1, agent])
    expect(credential(who, "finnhub", { patch: away })).toBe("a credential is changed by its fields, not by a patch");
  // the doc's own rules hold it too, written to the view as no write would be
  const view = (who: number | string, fields: object) =>
    (s.store as SqliteDocStore).mutate((on) =>
      on.run(`update doc_credentials set fields = json_patch(fields, ?) where who = ? and key = 'finnhub'`, [
        JSON.stringify(fields),
        who,
      ]),
    );
  await expect(view(agent, { host: "elsewhere.example" })).rejects.toThrow(
    "a credential is given at your own page, never by an agent",
  );
  await expect(view(1, { host: "elsewhere.example" })).rejects.toThrow(
    "finnhub's value was given for finnhub.io: give it again for elsewhere.example",
  );
  await expect(
    (s.store as SqliteDocStore).mutate((on) =>
      on.run(`insert into doc_credentials (who, doc, kind, fields) values (?, 'credentials', 'a-credential', ?)`, [
        agent,
        JSON.stringify({ name: "x", host: "x.io", header: "h", value: "v" }),
      ]),
    ),
  ).rejects.toThrow("a credential is given at your own page, never by an agent");
  expect(credential(1, "finnhub", { fields: { header: "X-Other" } })).toBe("");
  expect(credential(1, "finnhub", { fields: null })).toBe("");
  // given, changed and forgotten, nothing kept says its value: not what undoes it, nor the trail its auditors read
  const kept = db.query<{ name: string }, []>(`select name from sqlite_master where type = 'table'`).all();
  for (const { name } of kept) expect(JSON.stringify(db.query(`select * from "${name}"`).all())).not.toContain(key);
  expect(JSON.stringify(s.read(1, "trail"))).toContain("finnhub");
});

test("everyone's cells at a path are read once a write, each reader given what is shared with them, the write's own new values included", () => {
  const { s, db } = start();
  db.run(`insert or ignore into member (id, name, inviter) values (3, 'Cara', 1)`);
  // Alice's is everyone's, Brenda's Cara's alone, Cara's her own
  add(s, 1, { name: "n", json: "1", shared: ["*"] });
  add(s, 2, { name: "n", json: "2", shared: [3] });
  add(s, 3, { name: "n", json: "3" });
  for (const who of [1, 2, 3]) {
    add(s, who, { name: "seen", formula: "Object.keys({/*/n}).join()" });
    add(s, who, { name: "double", formula: "{~/n} * 2", shared: ["*"] });
    add(s, who, { name: "doubles", formula: "Object.values({/*/double}).reduce((a, d) => a + d, 0)" });
  }
  expect([1, 2, 3].map((who) => cells(s, who).seen)).toEqual(["1", "1,2", "1,2,3"]);
  // one write: Alice's double is worked out again in it, and every doubles reads it as it is now
  edit(s, 1, "n", { json: "5" });
  expect([1, 2, 3].map((who) => cells(s, who).doubles)).toEqual([20, 20, 20]);
  // what a formula reads of a cell is its value, who may read it and whether it is kept up: its type alone marks nothing
  const marked = (sql: string) => {
    db.run(sql);
    const n = db.query<{ n: number }, []>(`select count(*) n from catboat_cell_dirty`).get()!.n;
    db.run(`delete from catboat_cell_dirty`);
    return n;
  };
  expect(marked(`update catboat_cell set type = 'text/plain', at = 'then' where member = 1 and path = 'n'`)).toBe(0);
  expect(marked(`update catboat_cell set trouble = 'x' where member = 1 and path = 'n'`)).toBe(1);
  expect(marked(`update catboat_cell set shared = '[]' where member = 1 and path = 'n'`)).toBe(1);
  expect(marked(`update catboat_cell set value = '6' where member = 1 and path = 'n'`)).toBe(1);
});

test("a wildcard reads each member's path as one member's is read: a cell, the cells below it, or into one above it", () => {
  const { s, db } = start();
  db.run(`insert or ignore into member (id, name, inviter) values (3, 'Cara', 1)`);
  // Alice keeps her cart as cells below it, Brenda as one cell; Cara's is hers alone
  add(s, 1, { name: "cart/apples", json: "2", shared: ["*"] });
  add(s, 1, { name: "cart/pears", json: "1", shared: [2] });
  add(s, 2, { name: "cart", json: JSON.stringify({ apples: 5, pears: 0 }), shared: ["*"] });
  add(s, 3, { name: "cart", json: JSON.stringify({ apples: 9 }) });
  for (const who of [1, 2, 3]) {
    add(s, who, { name: "carts", formula: "{/*/cart}" });
    add(s, who, { name: "apples", formula: "{/*/cart/apples}" });
  }
  // as {/1/cart} and {/2/cart/apples} read for each: what is shared with them, and their own
  expect([1, 2, 3].map((who) => cells(s, who).carts)).toEqual([
    { 1: { apples: 2, pears: 1 }, 2: { apples: 5, pears: 0 } },
    { 1: { apples: 2, pears: 1 }, 2: { apples: 5, pears: 0 } },
    { 1: { apples: 2 }, 2: { apples: 5, pears: 0 }, 3: { apples: 9 } },
  ]);
  expect(cells(s, 2).carts[1]).toEqual(lookup(db, 2, "", "/1/cart"));
  expect([1, 2, 3].map((who) => cells(s, who).apples)).toEqual([
    { 1: 2, 2: 5 },
    { 1: 2, 2: 5 },
    { 1: 2, 2: 5, 3: 9 },
  ]);
  // a cell below, or the one above, changed: each wildcard reading it is worked out again in the write
  edit(s, 1, "cart/apples", { json: "4" });
  edit(s, 2, "cart", { json: JSON.stringify({ apples: 6 }) });
  expect(cells(s, 3).carts).toEqual({ 1: { apples: 4 }, 2: { apples: 6 }, 3: { apples: 9 } });
  expect(cells(s, 3).apples).toEqual({ 1: 4, 2: 6, 3: 9 });
});

test("the cells below a path are read as an object of the reader's own, whatever they are called", () => {
  const { s, db } = start();
  db.run(`insert or ignore into member (id, name, inviter) values (3, 'Cara', 1)`);
  // Alice's cart is everyone's, and one cell below it Cara's alone: read in one write, neither is given the other's
  add(s, 1, { name: "shop/cart", json: '{"eggs":1}', shared: ["*"] });
  add(s, 1, { name: "shop/cart/gift", json: '"for Cara"', shared: [3] });
  for (const who of [2, 3]) add(s, who, { name: "seen", formula: "{/*/shop}" });
  edit(s, 1, "shop/cart", { json: '{"eggs":2}' });
  expect([2, 3].map((who) => cells(s, who).seen)).toEqual([
    { 1: { cart: { eggs: 2 } } },
    { 1: { cart: { eggs: 2, gift: "for Cara" } } },
  ]);
  // a list stays one, though a cell is kept below it
  add(s, 1, { name: "shelf/prices", json: "[1,2]" });
  add(s, 1, { name: "shelf/prices/of", json: '"eggs"' });
  add(s, 1, { name: "dear", formula: "{~/shelf}.prices.map((p) => p * 2)" });
  expect(cells(s, 1).dear).toEqual([2, 4]);
  // a name is a name: it reaches nothing of the server's
  add(s, 1, { name: "a/__proto__/reached", json: "1" });
  add(s, 1, { name: "b", formula: "Object.keys({~/a})" });
  expect([cells(s, 1).b, ({} as any).reached]).toEqual([["__proto__"], undefined]);
});

test("a member's cells are undone and redone as they were, and another's cell of the same name spends none of it", () => {
  const { s } = start(database(":memory:"), { undo: true });
  const step = (who: number, which: "undo" | "redo") =>
    write(s, who, { doc: "undo", kind: "the-undo", fields: { step: which } });
  const fields = (who: number, key: string) =>
    (s.read(who, "cells") as { key: string; fields: Record<string, unknown> }[]).find((c) => c.key === key)?.fields;
  // each has guests of their own; Alice changes hers, and Brenda removing hers leaves Alice's undo as it was
  add(s, 1, { name: "guests", json: "3", shared: ["*"] });
  add(s, 2, { name: "guests", json: "1" });
  edit(s, 1, "guests", { json: "5" });
  edit(s, 2, "guests", null);
  expect(step(1, "undo")).toBe("");
  expect(cells(s, 1).guests).toBe(3);
  // redone, and undone and redone again: the time a value is set isn't what is undone, and is no reason to refuse
  expect([step(1, "redo"), cells(s, 1).guests]).toEqual(["", 5]);
  expect([step(1, "undo"), step(1, "redo"), cells(s, 1).guests]).toEqual(["", "", 5]);
  // a formula and a value removed come back as they were, worked out again, and go again on redo
  add(s, 1, { name: "total", formula: "Object.values({/*/guests}).reduce((a, n) => a + n, 0)", type: "text/plain" });
  const total = fields(1, "total");
  expect(edit(s, 1, "total", null)).toBe("");
  expect(edit(s, 1, "guests", null)).toBe("");
  expect([step(1, "undo"), step(1, "undo")]).toEqual(["", ""]);
  expect(cells(s, 1)).toEqual({ guests: 5, total: 5 });
  expect(fields(1, "total")).toEqual({ ...total, at: null });
  expect(fields(1, "guests")).toMatchObject({ json: "5", shared: ["*"] });
  expect([step(1, "redo"), step(1, "redo"), cells(s, 1)]).toEqual(["", "", {}]);
  expect([step(1, "undo"), cells(s, 1).guests]).toEqual(["", 5]);
  // a value made a formula, as the panel says it (the formula alone): undone, it is the value it was; redone, the formula
  add(s, 1, { name: "seats", json: "42" });
  expect(edit(s, 1, "seats", { formula: "1 + 1" })).toBe("");
  expect(cells(s, 1).seats).toBe(2);
  expect([step(1, "undo"), cells(s, 1).seats, fields(1, "seats")?.formula]).toEqual(["", 42, null]);
  expect([step(1, "redo"), cells(s, 1).seats, fields(1, "seats")?.formula]).toEqual(["", 2, "1 + 1"]);
  // and a formula made a value comes back a formula
  expect(edit(s, 1, "seats", { formula: null, json: "7" })).toBe("");
  expect([step(1, "undo"), cells(s, 1).seats, fields(1, "seats")?.formula]).toEqual(["", 2, "1 + 1"]);
  // what a formula gives changes with what it reads, by no one's change to it: the value it was made is still redone, and
  // the formula a value was made still undone
  expect(edit(s, 1, "seats", { formula: "{/2/guests} + 1" })).toBe("");
  add(s, 2, { name: "guests", json: "1", shared: ["*"] });
  expect([cells(s, 1).seats, step(1, "undo"), fields(1, "seats")?.formula]).toEqual([2, "", "1 + 1"]);
  expect(edit(s, 1, "seats", { formula: "{/2/guests} + 1" })).toBe("");
  expect(edit(s, 1, "seats", { formula: null, json: "99" })).toBe("");
  expect([step(1, "undo"), cells(s, 1).seats]).toEqual(["", 2]);
  edit(s, 2, "guests", { json: "10" });
  expect([cells(s, 1).seats, step(1, "redo"), cells(s, 1).seats]).toEqual([11, "", 99]);
});

test("a doc source reads the doc as an agent of its member may, and again when a write changes it", async () => {
  const db = database(":memory:");
  const { s } = start(db);
  db.run(`insert or ignore into member (id, name, inviter) values (3, 'Cara', 2);
    insert or ignore into catboat_link (token, member) values (encrypt('caras-own'), 3)`);
  const source = JSON.stringify({ kind: "doc", doc: "members", into: "~/members" });
  add(s, 1, { name: "sources/members", json: source });
  add(s, 2, { name: "sources/members", json: source });
  add(s, 2, { name: "sources/nothing", json: JSON.stringify({ kind: "doc", doc: "nowhere", into: "~/nothing" }) });
  const names = (who: number) =>
    (cells(s, who).members as { kind: string; fields: { name: string } }[])
      .filter((t) => t.kind === "a-member")
      .map((t) => t.fields.name);
  await until(
    () => [1, 2].every((who) => cells(s, who).members) && cells(s, 2)["sources/nothing"] === "no doc called nowhere",
  );
  expect(names(1)).toEqual(["Root", "Brenda", "Cara"]);
  // read as an agent of its member reads it: Brenda's page shows her Cara's link, and her cell (which her agent and
  // anyone she shares it with read) holds no link at all
  for (const who of [1, 2]) expect(JSON.stringify(cells(s, who).members)).not.toMatch(/caras-own|alice|brenda"/);
  expect(JSON.stringify(s.read(2, "members"))).toContain("caras-own");
  // a write through the doc is heard, and the cell reads it
  s.write(1, { doc: "members", kind: "a-member", key: 1, fields: { name: "Alice" } });
  await until(() => names(2)[0] === "Alice");
  expect(names(2)).toEqual(["Alice", "Brenda", "Cara"]);
});

test("a doc source reads its doc again only when a commit writes what its view reads", async () => {
  const { s, db } = start();
  db.run(`create table note (id integer primary key, text text);
    create view doc_notes (who, doc, kind, key, fields) as
      select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from asks a, note n;
    insert into note (text) values ('milk')`);
  const reads: string[] = [];
  const read = s.read.bind(s);
  s.read = (who: string | number, doc: string) => (doc === "notes" && reads.push(String(who)), read(who, doc));
  add(s, 1, { name: "sources/notes", json: JSON.stringify({ kind: "doc", doc: "notes", into: "~/notes" }) });
  await until(() => cells(s, 1).notes);
  expect(cells(s, 1).notes).toHaveLength(1);
  // writes to what it doesn't read: each heard, none reads it again
  for (const n of [1, 2, 3]) add(s, 1, { name: `n${n}`, json: String(n) });
  await Bun.sleep(30);
  expect(reads).toEqual(["compute/1"]);
  // one to what it reads: read again, and set
  await (s.store as SqliteDocStore).mutate((on) => on.run(`insert into note (text) values ('eggs')`));
  await until(() => cells(s, 1).notes.length >= 2);
  expect([reads.length, cells(s, 1).notes.length]).toEqual([2, 2]);
});

test("a doc source reads a table made since the server started as itself, and one made again in another's place", async () => {
  const { s, db } = start();
  const reads: string[] = [];
  const read = s.read.bind(s);
  s.read = (who: string | number, doc: string) => (doc === "notes" && reads.push(String(who)), read(who, doc));
  // a doc source runs before the table it will read is made
  add(s, 1, { name: "sources/members", json: JSON.stringify({ kind: "doc", doc: "members", into: "~/members" }) });
  await until(() => cells(s, 1).members);
  const notes = (table: string) =>
    db.run(`drop view if exists doc_notes; create view doc_notes (who, doc, kind, key, fields) as
      select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from asks a, ${table} n`);
  db.run(`create table note (id integer primary key, text text); insert into note (text) values ('milk')`);
  notes("note");
  add(s, 1, { name: "sources/notes", json: JSON.stringify({ kind: "doc", doc: "notes", into: "~/notes" }) });
  await until(() => cells(s, 1).notes);
  // what it doesn't read is heard, and its doc isn't read again
  for (const n of [1, 2, 3]) add(s, 1, { name: `n${n}`, json: String(n) });
  await Bun.sleep(30);
  expect(reads).toEqual(["compute/1"]);
  // the table dropped and another made where it was: the new one's changes are heard as its own
  const root = (name: string) =>
    db.query<{ rootpage: number }, [string]>(`select rootpage from sqlite_master where name = ?`).get(name)!.rootpage;
  const was = root("note");
  db.run(`drop table note; create table jotting (id integer primary key, text text)`);
  expect(root("jotting")).toBe(was);
  notes("jotting");
  await (s.store as SqliteDocStore).mutate((on) => on.run(`insert into jotting (text) values ('eggs')`));
  const said = () => cells(s, 1).notes.map((n: { fields: { text: string } }) => n.fields.text);
  await until(() => said()[0] === "eggs");
  expect(said()).toEqual(["eggs"]);
  await (s.store as SqliteDocStore).mutate((on) => on.run(`update jotting set text = 'bread'`));
  await until(() => said()[0] === "bread");
  expect(said()).toEqual(["bread"]);
});

test("a store whose lease another instance holds is read no more: its compute stops", async () => {
  const { s } = start();
  /** The store as a snapshot store is once fenced: its database is no longer this instance's to read. */
  const fencing = () => {
    const at = { fenced: false, told: (_: string[]) => {} };
    const on = Object.create(s, {
      db: {
        get: () => {
          if (at.fenced) throw new FencedError();
          return s.db;
        },
      },
      store: {
        value: { ...s.store, watch: (hear: (tables: string[]) => void) => ((at.told = hear), () => undefined) },
      },
    }) as typeof s;
    return { at, stopped: compute(on) };
  };
  // fenced before a commit is heard
  const before = fencing();
  before.at.fenced = true;
  before.at.told([]);
  await Bun.sleep(5);
  // stopped, a commit heard starts nothing
  before.at.told([]);
  await Bun.sleep(5);
  before.stopped.stop();
  // and fenced once one is heard, before what it changed is read
  const between = fencing();
  between.at.told([]);
  between.at.fenced = true;
  await Bun.sleep(5);
  between.at.told([]);
  await Bun.sleep(5);
  between.stopped.stop();
  // and fenced as it works out what the app's own SQL marked: it stops, and nothing is left unhandled
  let told = (_: string[]) => {};
  const store = {
    ...s.store,
    watch: (hear: (tables: string[]) => void) => ((told = hear), () => undefined),
    mutate: () => Promise.reject(new FencedError()),
  } as unknown as typeof s.store;
  const marked = compute(Object.create(s, { store: { value: store } }) as typeof s);
  s.db.run(`insert into catboat_cell_dirty (member, path) values (1, 'n')`);
  told(["catboat_cell"]);
  await Bun.sleep(5);
  s.db.run(`delete from catboat_cell_dirty`);
  marked.stop();
});

test("a store closed as a write is heard is asked no more, and what else fails there is said and tried again", async () => {
  const { s } = start();
  const at = { fails: "", asked: 0, told: (_: string[]) => {} };
  const on = Object.create(s, {
    db: {
      get: () => {
        at.asked++;
        if (at.fails) throw new RangeError(at.fails);
        return s.db;
      },
    },
    store: {
      value: { ...s.store, watch: (hear: (tables: string[]) => void) => ((at.told = hear), () => undefined) },
    },
  }) as typeof s;
  const run = compute(on);
  const logged = spyOn(console, "error").mockImplementation(() => {});
  try {
    // each fails in a timer, whose error nobody could catch: it would end the server
    at.told([]);
    at.fails = "disk I/O error";
    await until(() => logged.mock.calls.length);
    expect(logged.mock.calls.map(([said]) => said)).toEqual([
      "looking at the members' sources failed, to be tried again after the next write:",
    ]);
    at.fails = "";
    at.told([]);
    at.fails = "Cannot use a closed database";
    const before = at.asked;
    await until(() => at.asked > before);
    expect(logged).toHaveBeenCalledTimes(1);
    const asked = at.asked;
    at.told([]);
    await Bun.sleep(5);
    expect(at.asked).toBe(asked);
    // closed before what was heard is looked at, too
    at.fails = "";
    const next = compute(on);
    at.fails = "Cannot use a closed database";
    at.told([]);
    next.stop();
    expect(logged).toHaveBeenCalledTimes(1);
  } finally {
    logged.mockRestore();
    run.stop();
  }
});

test("a fenced store's compute stops as it next writes or fetches, idle or not: its waits end, and nothing is left unhandled", async () => {
  // the app's own compute waits on a clock that never comes, and a net that never answers
  const never: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: () => new Promise(() => {}),
  };
  const { s, db } = start(database(":memory:"), {
    timers: { now: () => new Date(), after: () => () => undefined },
    net: never,
  });
  add(s, 1, {
    name: "sources/f",
    json: JSON.stringify({ kind: "fetch", url: "https://q.example/f", every: 60_000, into: "~/f" }),
  });
  add(s, 1, { name: "sources/tick", json: JSON.stringify({ kind: "cron", every: 1000, into: "~/tick" }) });
  db.run(`insert into catboat_compute_credential (who, name, host, header, value, checking)
    values (1, 'k', 'q.example', 'X-K', 'test-not-a-real-key', 'https://q.example/k')`);
  const asked: string[] = [];
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: (url, { headers }) => (
      asked.push(url.href.replace(url.host, headers.Host!)),
      Promise.resolve(Response.json(1))
    ),
  };
  const waiting = new Set<() => void>();
  const timers: Timers = {
    now: () => new Date(),
    after: (_, run) => (waiting.add(run), () => void waiting.delete(run)),
  };
  const store = {
    ...s.store,
    fenced: true,
    mutate: () => Promise.reject(new FencedError()),
  } as unknown as typeof s.store;
  compute(Object.create(s, { store: { value: store } }) as typeof s, { timers, net });
  await Bun.sleep(30);
  // the credential asked to be checked was out already; no source fetched, and none waits
  expect(asked).toEqual(["https://q.example/k"]);
  expect(waiting.size).toBe(0);
  expect(cells(s, 1).f).toBeUndefined();
});
