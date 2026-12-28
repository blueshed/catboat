// Compute (`catboat/compute`): each member's cells as the `cells` doc, formulas worked out inside the write that
// changes what they read, shared between members, read and written at the door, and sources run by the server.
import type { Database } from "bun:sqlite";
import { afterEach, expect, spyOn, test } from "bun:test";

import { compute, FUNCTIONS, lookup } from "catboat/compute";
import { FencedError } from "catboat/snapshot";

import { MAX_VALUE } from "../../../../src/features/compute/cells/cells.ts";
import { type Net } from "../../../../src/features/compute/sources/credentials/safe-fetch.ts";
import type { Timers } from "../../../../src/features/compute/sources/timers.ts";
import type { SqliteDocStore } from "../../../../src/store/store.ts";
import { until, untilMoved } from "../../../until.ts";
import { household, storeAt } from "../people/household.ts";
import { computing } from "./computing.ts";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

/** An app with compute on `db`: Alice is member 1 (link `alice`), Brenda member 2 (link `brenda`). */
function start(
  db: Database = storeAt(),
  options: { timers?: Timers; net?: Net; secret?: string; undo?: boolean; trail?: boolean } = {},
) {
  const { timers, net, ...rest } = options;
  const { s } = computing("", { db, root: "alice", compute: { timers, net }, ...rest });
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
async function write(s: ReturnType<typeof start>["s"], who: number | string, cell: Record<string, unknown>) {
  try {
    await s.write(who, cell as never);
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
async function cells(s: ReturnType<typeof start>["s"], who: number | string, doc = "cells") {
  return Object.fromEntries(
    (
      (await s.read(who, doc)) as { kind: string; key: string; fields: { json: string | null; error: string | null } }[]
    ).map(({ key, fields }) => [key, fields.error ?? (fields.json === null ? undefined : JSON.parse(fields.json))]),
  );
}

test("two members share a formula, and one's change reaches the other's in the same write", async () => {
  const { s } = start();
  expect(await add(s, 1, { name: "invites", json: JSON.stringify(["Dan", "Eve", "Fran"]), shared: [2] })).toBe("");
  expect(await add(s, 2, { name: "headcount", formula: "{/1/invites}.length", shared: [1] })).toBe("");
  expect(await cells(s, 2)).toEqual({ headcount: 3 });
  // a formula written as a function of what it reads, called with them, each named once
  await add(s, 2, { name: "rate", json: "1.5" });
  await add(s, 2, { name: "cost", formula: "((invites, rate) => invites.length * rate)({/1/invites}, {~/rate})" });
  expect((await cells(s, 2)).cost).toBe(4.5);
  await edit(s, 2, "cost", null);
  await edit(s, 2, "rate", null);
  // one write, and what reads it with it: Alice's cost reads Brenda's headcount, which reads Alice's invites
  await add(s, 1, { name: "cost", formula: "{/2/headcount} * 50" });
  await edit(s, 1, "invites", { json: JSON.stringify(["Dan", "Eve", "Fran", "Gus"]) });
  expect([(await cells(s, 2)).headcount, (await cells(s, 1)).cost]).toEqual([4, 200]);
  // what isn't shared isn't seen: not in `cells/1`, and a formula reads nothing there
  await add(s, 1, { name: "secret", json: '"the cake"' });
  await add(s, 2, { name: "peek", formula: "{/1/secret} ?? 'nothing'" });
  expect(Object.keys(await cells(s, 2, "cells/1"))).toEqual(["invites"]);
  expect((await cells(s, 2)).peek).toBe("nothing");
  // shared with them, another's formula isn't: only its value
  expect(((await s.read(1, "cells/2")) as { fields: object }[])[0]!.fields).not.toHaveProperty("formula");
});

test("cells and credentials are each doc's in name order, whatever order they were given in", async () => {
  const { s } = start();
  for (const name of ["zeta", "alpha", "mid"]) await add(s, 1, { name, json: "1", shared: ["*"] });
  expect(Object.keys(await cells(s, 1))).toEqual(["alpha", "mid", "zeta"]);
  expect(Object.keys(await cells(s, 2, "cells/1"))).toEqual(["alpha", "mid", "zeta"]);
  for (const name of ["zed", "abc"])
    await s.write(1, {
      doc: "credentials",
      kind: "a-credential",
      fields: { name, host: "api.example.com", header: "X-Key", value: "test-not-a-real-key" },
    });
  expect(((await s.read(1, "credentials")) as { key: string }[]).map((c) => c.key)).toEqual(["abc", "zed"]);
});

test("a page hears a cell change, and what reads it, as its doc's delta", async () => {
  const { s } = start();
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  stops.push(() => server.stop(true));
  await add(s, 1, { name: "guests", json: "3" });
  await add(s, 1, { name: "total", formula: "{~/guests} * 2" });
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
  await edit(s, 1, "guests", { json: "5" });
  await until(() => heard.length);
  expect(JSON.stringify(heard)).toContain('"json":"10"');
  ws.close();
});

test("a formula is said in words it can read; one that fails as it runs says why and keeps its last value", async () => {
  const { s } = start();
  expect(await add(s, 1, { name: "x", formula: "x = " })).toMatch(/^x: /);
  expect(await add(s, 1, { name: "env", formula: "process.env" })).toBe("");
  expect((await cells(s, 1)).env).toMatch(/process/);
  await add(s, 1, { name: "n", json: "2" });
  await add(s, 1, { name: "half", formula: "{~/n}.toFixed(1)" });
  await edit(s, 1, "n", { json: '"two"' });
  expect((await cells(s, 1)).half).toMatch(/toFixed/);
  expect(JSON.parse(((await s.read(1, "cells")) as any[]).find((t) => t.key === "half").fields.json)).toBe("2.0");
  // changed back to a value, a formula is a value again, its error gone
  await edit(s, 1, "half", { formula: null, json: "1" });
  expect((await cells(s, 1)).half).toBe(1);
  // one with no value yet is changed in place, as one with a value is
  await add(s, 1, { name: "later", formula: "{~/tomorrow}.length" });
  expect((await cells(s, 1)).later).toMatch(/length/);
  expect(await edit(s, 1, "later", { formula: "42" })).toBe("");
  expect((await cells(s, 1)).later).toBe(42);
});

test("a formula goes through a long list for each of many things; one that would run on fails, and keeps its last value", async () => {
  const { s } = start();
  const list = (n: number) => JSON.stringify(Array.from({ length: n }, (_, i) => i));
  await add(s, 1, { name: "results", json: list(1000) });
  await add(s, 1, {
    name: "table",
    formula: "((all) => all.map((p) => all.filter((r) => r === p).length).length)({~/results})",
  });
  expect((await cells(s, 1)).table).toBe(1000);
  expect(await edit(s, 1, "results", { json: list(3000) })).toBe("");
  expect((await cells(s, 1)).table).toBe("that formula does too much work");
  expect(JSON.parse(((await s.read(1, "cells")) as any[]).find((t) => t.key === "table").fields.json)).toBe(1000);
});

test("a formula reads a time a cron wrote as milliseconds, by time(), where the time says its zone", async () => {
  const { s } = start();
  await add(s, 1, { name: "now", json: JSON.stringify("2026-12-21T09:00:30.000Z") });
  await add(s, 1, { name: "due", json: JSON.stringify("2026-12-24") });
  await add(s, 1, { name: "days", formula: "Math.ceil((time({~/due}) - time({~/now})) / 86400000)" });
  expect((await cells(s, 1)).days).toBe(3);
  await add(s, 1, { name: "there", formula: "time('2026-12-21T10:00+01:00') === time('2026-12-21T09:00Z')" });
  expect((await cells(s, 1)).there).toBe(true);
  // a time with no zone is the server's own, which a formula never reads: it says what it reads
  await edit(s, 1, "now", { json: JSON.stringify("2026-12-21T09:00:30") });
  expect((await cells(s, 1)).days).toBe(
    'time reads an ISO time that says its zone, as 2026-12-21T09:00:00Z, or a day, not "2026-12-21T09:00:30"',
  );
  await edit(s, 1, "now", { json: "1766307630000" });
  expect((await cells(s, 1)).days).toMatch(/^time reads an ISO time .*, not 1766307630000$/);
  // a day the calendar hasn't is no time, read in the zone the time says; a leap day is one
  for (const [at, is] of [
    ["2026-02-31", false],
    ["2026-02-29T09:00Z", false],
    ["2028-02-29", true],
    ["2026-12-21T23:30-05:00", true],
    ["2026-12-21T00:30+01:00", true],
  ] as const) {
    await edit(s, 1, "now", { json: JSON.stringify(at) });
    expect(typeof (await cells(s, 1)).days === "number").toBe(is);
  }
  // the 21st at 00:30 an hour ahead of UTC is the 20th at 23:30 in UTC: a little over three days before the 24th
  expect((await cells(s, 1)).days).toBe(4);
});

test("a cell said as it is writes nothing; one moved is read where it is now, and not where it was", async () => {
  const { s, db } = start();
  await add(s, 1, { name: "n", json: "2", type: "application/json" });
  await add(s, 1, { name: "twice", formula: "({~/n} ?? 0) * 2" });
  const said = ((await s.read(1, "cells")) as { key: string; fields: object }[]).find((t) => t.key === "n")!.fields;
  const changes = db.query<{ n: number }, []>(`select total_changes() n`);
  const before = changes.get()!.n;
  expect(await edit(s, 1, "n", { ...said })).toBe("nothing changed");
  expect(changes.get()!.n).toBe(before);
  // moved by the app's own SQL, what read it where it was is worked out again in a commit of its own
  await (s.store as SqliteDocStore).mutate((on) =>
    on.run(`update catboat_cell set path = 'm' where member = 1 and path = 'n'`),
  );
  await until(async () => (await cells(s, 1)).twice === 0);
  expect((await cells(s, 1)).twice).toBe(0);
  // and what reads one changed there, with no write after it
  await add(s, 1, { name: "n", json: "2" });
  await (s.store as SqliteDocStore).mutate((on) =>
    on.run(`update catboat_cell set value = '5' where member = 1 and path = 'n'`),
  );
  await until(async () => (await cells(s, 1)).twice === 10);
  expect((await cells(s, 1)).twice).toBe(10);
});

test("a cell is named as a path of words; and is a member's own, written by them alone", async () => {
  const { s, db } = start();
  const refused = (fields: Record<string, unknown>) => add(s, 1, fields);
  expect(await refused({ name: "" })).toBe("a cell needs a name");
  expect(await refused({ name: " / " })).toBe("a cell needs a name");
  expect(await refused({ name: 5 })).toBe("a cell needs a name");
  for (const name of ["~/x", "a*", "a{b}", "a//b", "a/./b", "../b"])
    expect(await refused({ name, json: "1" })).toBe(
      "a name is a path of words, as price or cart/total: no ~, *, { or }, and no part empty or a dot",
    );
  expect(await refused({ name: "a", json: "{" })).toBe('json is the value as JSON text, as "3" or "\\"words\\""');
  expect(await refused({ name: "a", json: 3 })).toBe('json is the value as JSON text, as "3" or "\\"words\\""');
  expect(await refused({ name: "a", formula: 3 })).toBe("formula is words, as {~/guests} * 2");
  for (const shared of ["*", ["2"], [0], ["*", 1.5], [null]])
    expect(await refused({ name: "a", json: "1", shared })).toBe('shared is a list of members, or "*" for everyone');
  expect(await refused({ name: " cart/total/ ", json: "1" })).toBe("");
  expect(Object.keys(await cells(s, 1))).toEqual(["cart/total"]);
  expect(await refused({ name: "cart/total", json: "1" })).toBe("there is a cell called cart/total: change it");
  // changed only in one's own, by fields said as they are
  expect(await write(s, 1, { doc: "cells/2", kind: "a-cell", fields: { name: "a", shared: [] } })).toBe(
    "a cell is added to your own cells",
  );
  await add(s, 2, { name: "theirs", json: "1", shared: ["*"] });
  expect(await write(s, 1, { doc: "cells/2", kind: "a-cell", key: "theirs", fields: { json: "2" } })).toBe(
    "a cell is changed by its member, in their own cells",
  );
  expect(await write(s, 1, { doc: "cells/2", kind: "a-cell", key: "theirs", fields: null })).toBe(
    "a cell is removed by its member, from their own cells",
  );
  expect(await edit(s, 1, "cart/total", { json: 3 })).toBe('json is the value as JSON text, as "3" or "\\"words\\""');
  expect(await edit(s, 1, "cart/total", { formula: 3 })).toBe("formula is words, as {~/guests} * 2");
  expect(await edit(s, 1, "cart/total", { shared: "*" })).toBe('shared is a list of members, or "*" for everyone');
  expect(await edit(s, 1, "cart/total", { shared: ["2"] })).toBe('shared is a list of members, or "*" for everyone');
  expect(await edit(s, 1, "cart/total", { shared: ["*", 2] })).toBe("");
  expect(await edit(s, 1, "cart/total", null)).toBe("");
  // compute's own reader, and a member who is an agent, keep none
  await add(s, 1, { name: "mine", json: "1" });
  expect(await add(s, "compute/1", { name: "a", json: "1" })).toBe("compute is a member's");
  expect(await edit(s, "compute/1", "mine", { json: "2" })).toBe("compute is a member's");
  expect(await edit(s, "compute/1", "mine", null)).toBe("compute is a member's");
  db.run(`insert into member (id, name, inviter, agent) values (3, 'Bot', 1, 1)`);
  expect(await add(s, 3, { name: "a", json: "1" })).toBe("compute is a member's");
});

test("everyone's cell of a name is gathered by a pattern, by member, and kept up", async () => {
  const { s } = start();
  await add(s, 1, { name: "guests", json: "3", shared: ["*"] });
  await add(s, 2, { name: "guests", json: "4", shared: ["*"] });
  await add(s, 1, { name: "all", formula: "{/*/guests}" });
  expect((await cells(s, 1)).all).toEqual({ 1: 3, 2: 4 });
  await edit(s, 2, "guests", { json: "6" });
  expect((await cells(s, 1)).all).toEqual({ 1: 3, 2: 6 });
  await edit(s, 2, "guests", { shared: [] });
  expect((await cells(s, 1)).all).toEqual({ 1: 3 });
});

test("a path reads a cell, the cells below it, or into what a cell above it holds; beside it by ./ and ../", async () => {
  const { s, db } = start();
  await add(s, 1, { name: "cart/milk", json: "2" });
  await add(s, 1, { name: "cart/eggs", json: "3" });
  await add(s, 1, { name: "cart/deep/tea", json: "1" });
  await add(s, 1, { name: "cart/total", formula: "{./milk} + {./eggs}" });
  await add(s, 1, { name: "box", json: JSON.stringify({ a: { b: 7 } }) });
  await add(s, 1, { name: "sums/b", formula: "{../box/a/b} * 2" });
  await add(s, 2, { name: "hid", json: JSON.stringify({ a: 1 }) });
  expect((await cells(s, 1))["cart/total"]).toBe(5);
  expect((await cells(s, 1))["sums/b"]).toBe(14);
  expect(lookup(db, 1, "", "~/cart")).toEqual({ deep: { tea: 1 }, eggs: 3, milk: 2, total: 5 });
  expect(lookup(db, 1, "", "~/box/a/none")).toBeUndefined();
  expect(lookup(db, 1, "", "~/box/a/b/c")).toBeUndefined();
  expect(lookup(db, 1, "", "/2/hid/a")).toBeUndefined();
  expect(lookup(db, 1, "", "~/nowhere")).toBeUndefined();
  expect(lookup(db, 1, "x", "../y")).toBeUndefined();
  expect(lookup(db, 1, "x", "./")).toBeUndefined();
  // a cell above changed is heard below it, and one below by what reads above
  await edit(s, 1, "box", { json: JSON.stringify({ a: { b: 8 } }) });
  await add(s, 1, { name: "count", formula: "Object.keys({~/cart}).length" });
  await add(s, 1, { name: "cart/jam", json: "1" });
  expect([(await cells(s, 1))["sums/b"], (await cells(s, 1)).count]).toEqual([16, 5]);
});

test("formulas that read each other round about stop and say so; and one write may only do so much", async () => {
  const { s, db } = start();
  await add(s, 1, { name: "a", formula: "({~/b} ?? 0) + 1" });
  await add(s, 1, { name: "b", formula: "({~/a} ?? 0) + 1" });
  expect((await cells(s, 1)).b).toBe("it reads itself, round about");
  // one made to read another round about keeps the value it had, and says so; read no more, it is worked out again
  await add(s, 1, { name: "x", json: "0" });
  await add(s, 1, { name: "y", formula: "{~/x} + 1" });
  expect(await edit(s, 1, "x", { formula: "{~/y} + 1" })).toBe("");
  expect(db.query(`select path, value, error from catboat_cell where path in ('x', 'y') order by path`).all()).toEqual([
    { path: "x", value: "0", error: "it reads itself, round about" },
    { path: "y", value: "1", error: "it reads itself, round about" },
  ]);
  expect(await edit(s, 1, "x", { formula: "5" })).toBe("");
  expect([(await cells(s, 1)).x, (await cells(s, 1)).y]).toEqual([5, 6]);
  // a long chain that doesn't come round is worked out to its end, each once, in the order they read each other
  await add(s, 1, { name: "c/0", json: "2" });
  for (let i = 1; i <= 55; i++) await add(s, 1, { name: `c/${i}`, formula: `{~/c/${i - 1}}` });
  await add(s, 1, { name: "sum", formula: "Object.values({~/c}).reduce((a, b) => a + b, 0)" });
  expect((await cells(s, 1)).sum).toBe(112);
  expect(await edit(s, 1, "c/0", { json: "3" })).toBe("");
  expect((await cells(s, 1)).sum).toBe(168);
  // a name in any letters is read below and into as it is written
  await add(s, 1, { name: "🥛", json: JSON.stringify({ price: 2 }) });
  await add(s, 1, { name: "milk", formula: "{~/🥛/price}" });
  await edit(s, 1, "🥛", { json: JSON.stringify({ price: 3 }) });
  expect((await cells(s, 1)).milk).toBe(3);
  // ten thousand formulas on one cell are more than a write does: it is refused, and nothing changes
  await add(s, 1, { name: "base", json: "1" });
  db.run(`with recursive n(i) as (select 1 union all select i + 1 from n where i < 10001)
    insert into catboat_cell (member, path, formula) select 1, 'f/' || i, '{~/base} + 1' from n`);
  expect(await edit(s, 1, "base", { json: "2" })).toBe("that is more to work out than one write may do");
  expect((await cells(s, 1)).base).toBe(1);
});

test("what a member keeps is in the store, and there again after a restart", async () => {
  const db = storeAt();
  const first = start(db);
  await add(first.s, 1, { name: "invites", json: '["Dan","Eve"]' });
  await add(first.s, 1, { name: "count", formula: "{~/invites}.length" });
  const { s } = start(db);
  expect(await cells(s, 1)).toEqual({ count: 2, invites: ["Dan", "Eve"] });
});

test("an app's SQL that reads a table its migration makes has compute from its first start", async () => {
  const migrations = { stock: "create table stock (name text primary key); insert into stock values ('jam')" };
  // the view is made of what the table holds, so the SQL can't be had before the table
  const doc = (called?: string) => (db: Database) => {
    const { name } = db.query<{ name: string }, []>("select name from stock").get()!;
    return `create view doc_${called ?? name} (who, doc, kind, key, fields) as
      select who, '${called ?? name}', 'a-stock', '${name}', '{}' from asks`;
  };
  const db = storeAt();
  for (const _ of ["first", "second"]) {
    const { s } = computing(Object.assign(doc(), { migrations }), { db, root: "alice" });
    await add(s, 1, { name: "two", formula: "1 + 1" });
    expect((await cells(s, 1)).two).toBe(2);
    expect((await s.read(1, "jam")).map(({ key }) => key)).toEqual(["jam"]);
  }
  // one that has a doc of compute's name is refused as another is, and its migration is undone
  const refused = storeAt();
  expect(() => computing(Object.assign(doc("cells"), { migrations }), { db: refused })).toThrow(
    "the app has a doc of its own called cells",
  );
  expect(refused.query("select 1 from sqlite_master where name = 'stock'").get()).toBeNull();
  // and SQL that fails with nothing left to run says why
  expect(() => computing(doc())).toThrow("no such table: stock");
});

test("an app with a doc of its own that compute has too is refused before its store is changed, and starts once it's renamed", async () => {
  const db = storeAt();
  db.run(`create table note (id integer primary key, words text)`);
  const view = (name: string) =>
    `create view if not exists "doc_${name}" (who, doc, kind, key, fields) as select a.who, '${name}', 'a-note', n.id,
      json_object('words', n.words) from asks a, note n`;
  const made = () => db.query(`select name from sqlite_master where name glob 'catboat_*' order by name`).all();
  const before = made();
  expect(() => computing(view("cells"), { db: db, root: "alice" })).toThrow(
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
    expect(() => computing(said, { db: db, root: "alice" })).toThrow("called cells");
  expect(made()).toEqual(before);
  const spoken = `-- create view doc_cells as\n${view("notes")}; ${view("cells2")}; create view of_it as select 'create view doc_cells'`;
  const notes = storeAt();
  notes.run(`create table note (id, words)`);
  const other = computing(spoken, { db: notes, root: "alice" });
  stops.push(() => other.s.drain());
  expect(await other.s.read(1, "cells")).toEqual([]);
  // made by a migration, it clashes too, until another migration drops it
  const once = { notes: "create table note (id, words); " + view("cells") };
  expect(() => computing(once, { root: "alice" })).toThrow("called cells");
  const renamed = { ...once, renamed: "drop view doc_cells; " + view("sheet") };
  const sheet = computing(renamed, { root: "alice" });
  stops.push(() => sheet.s.drain());
  expect(await sheet.s.read(1, "cells")).toEqual([]);
  // as SQL run against the store, a function: credentials clashes too; needs only beside assemblies
  expect(() => computing(() => view("Credentials"), { db })).toThrow("called credentials");
  const { s } = computing(view("needs"), { db: db, root: "alice" });
  stops.push(() => s.drain());
  expect(await s.read(1, "needs")).toEqual([]);
  // with compute off, the app is as it was
  expect(await household(view("cells"), { db, root: "alice" }).s.read(1, "cells")).toEqual([]);
});

test("a member taken away takes their compute, and what was shared with them", async () => {
  const { s, db } = start();
  await add(s, 1, { name: "x", json: "1", shared: [2, "*"] });
  await add(s, 2, { name: "y", json: "1" });
  db.run(`insert into catboat_compute_credential (who, name, host, value) values (2, 'k', 'example.com', 'v')`);
  await s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
  expect(db.query(`select member, path, shared from catboat_cell`).all()).toEqual([
    { member: 1, path: "x", shared: '["*"]' },
  ]);
  expect(db.query(`select count(*) n from catboat_compute_credential`).get()).toEqual({ n: 0 });
});

test("where a source or a formula fails, what is worked out from it keeps its last value and says it isn't up to date, and where that began", async () => {
  const db = storeAt();
  const { timers, tick } = ticking();
  let answer: () => Response = () => Response.json({ wind: 12 });
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: () => Promise.resolve(answer()),
  };
  const { s } = start(db, { timers, net });
  const said = async (who: number, name: string, doc = "cells") => {
    const { json, error, trouble } = ((await s.read(who, doc)) as any[]).find((c) => c.key === name).fields;
    return [json, error, trouble];
  };
  const weather = { kind: "fetch", url: "https://a.example/", every: 60_000, into: "~/weather" };
  await add(s, 1, { name: "sources/w", json: JSON.stringify(weather) });
  await until(async () => (await cells(s, 1)).weather !== undefined);
  await add(s, 1, { name: "wind", formula: "{~/weather}.wind", shared: ["*"] });
  await add(s, 1, { name: "sail", formula: "{~/wind} < 15" });
  await add(s, 1, { name: "words", formula: "{~/wind}.toUpperCase()" });
  await add(s, 1, { name: "loud", formula: "({~/words} ?? '') + '!'" });
  await add(s, 2, { name: "theirs", formula: "{/1/wind} * 2" });
  await add(s, 2, { name: "all", formula: "{/*/wind}" });
  await add(s, 1, { name: "gust", formula: "{~/weather}.wind", shared: [2] });
  await add(s, 2, { name: "gusts", formula: "{/*/gust}" });
  expect([await said(1, "sail"), await said(2, "theirs")]).toEqual([
    ["true", null, null],
    ["24", null, null],
  ]);
  // a formula that fails says why itself; what reads it, that it did
  const [, why] = await said(1, "words");
  expect(await said(1, "loud")).toEqual(['"!"', null, `words: ${why}`]);
  answer = () => new Response("", { status: 500 });
  await untilMoved(
    () => tick(60_000),
    async () => (await said(1, "sail"))[2] !== null,
  );
  const began = "sources/w: a.example answered 500";
  expect([
    (await said(1, "sources/w"))[1],
    (await said(1, "weather"))[2],
    await said(1, "wind"),
    await said(1, "sail"),
  ]).toEqual(["a.example answered 500", began, ["12", null, began], ["true", null, began]]);
  // to another member it isn't up to date, and no more: where that began may be shared with no one
  expect([await said(2, "theirs"), await said(2, "all"), await said(2, "wind", "cells/1")]).toEqual([
    ["24", null, "/1/wind: it isn't up to date"],
    ['{"1":12}', null, "/1/wind: it isn't up to date"],
    ["12", null, "it isn't up to date"],
  ]);
  expect(await said(2, "gusts")).toEqual(['{"1":12}', null, "/1/gust: it isn't up to date"]);
  // answered again, with what it had: every one of them is up to date
  answer = () => Response.json({ wind: 12 });
  await untilMoved(
    () => tick(60_000),
    async () => (await said(1, "sail"))[2] === null,
  );
  expect([await said(1, "sail"), await said(2, "theirs"), (await said(2, "all"))[2]]).toEqual([
    ["true", null, null],
    ["24", null, null],
    null,
  ]);
  // a value of the member's own is up to date; and a source taken away takes what it said of its cell with it
  const failed = async (ms: number) => {
    await untilMoved(
      () => tick(ms),
      async () => (await said(1, "weather"))[2] !== null,
    );
    return (await said(1, "wind"))[2];
  };
  answer = () => new Response("", { status: 500 });
  expect(await failed(60_000)).toBe(began);
  await edit(s, 1, "weather", { json: '{"wind":3}' });
  expect([(await said(1, "weather"))[2], await said(1, "wind")]).toEqual([null, ["3", null, null]]);
  await edit(s, 1, "sources/w", { json: JSON.stringify({ ...weather, every: 120_000 }) });
  expect(await failed(0)).toBe(began);
  await edit(s, 1, "sources/w", null);
  expect([(await said(1, "weather"))[2], (await said(1, "wind"))[2]]).toEqual([null, null]);
});

test("a value is written as JSON text by json(), so what a post asks can hold a cell; nothing is nothing", async () => {
  const { s } = start();
  await add(s, 1, { name: "wind", json: '{"kn":12}' });
  await add(s, 1, { name: "ask", formula: '"Is it fair? " + json({~/wind})' });
  await add(s, 1, { name: "none", formula: "json({~/nowhere})" });
  expect(await cells(s, 1)).toMatchObject({ ask: 'Is it fair? {"kn":12}', none: undefined });
});

test("what a formula may call is listed for an agent, every one the language has and compute gives", async () => {
  const src = (file: string) => Bun.file(new URL(`../../../../src/${file}`, import.meta.url)).text();
  const language = await src("features/compute/cells/shinko/formula.ts");
  const said = language.split("What a formula can call is fixed:")[1]!.split("host     what the host")[0]!;
  const names = said.replace(/\([^)]*\)/g, "").match(/\b[a-zA-Z][A-Za-z0-9]+\b/g)!;
  const words = new Set(["lists", "text", "numbers", "also", "and", "to", "fail", "on", "purpose"]);
  const listed = new Set(
    (await src("features/compute/compute.md"))
      .split("What it may call is this")[1]!
      .split("\n\nA number that")[0]!
      .match(/\w+/g),
  );
  const calls = names.filter((n) => !words.has(n)).concat("PI", "E", Object.keys(FUNCTIONS));
  expect(calls.length).toBeGreaterThan(70);
  expect(calls.filter((n) => !listed.has(n))).toEqual([]);
});

test("one source more than run is refused as it is added; a cell says who it is shared with, by name", async () => {
  const { s } = start();
  for (let i = 0; i < 20; i++)
    expect(
      await add(s, 1, {
        name: `sources/m${i}`,
        json: JSON.stringify({ kind: "doc", doc: "members", into: `~/t${i}` }),
      }),
    ).toBe("");
  expect(await add(s, 1, { name: "sources/aaa", json: "{}" })).toBe(
    "at most 20 sources run, and you have 20: take one away first",
  );
  // one below a source's cell is no source, and Brenda's are her own
  expect([
    await add(s, 1, { name: "sources/m1/note", json: "1" }),
    await add(s, 2, { name: "sources/a", json: "{}" }),
  ]).toEqual(["", ""]);
  await add(s, 1, { name: "guests", json: "3", shared: [2] });
  const guests = ((await s.read(1, "cells")) as any[]).find((c) => c.key === "guests").fields;
  expect([guests.with, guests.shared]).toEqual(["Brenda", [2]]);
});

test("the trail keeps that a cell was written, what it is called and who it is shared with, never what it holds", async () => {
  const { s } = start(storeAt(), { trail: true });
  await add(s, 2, { name: "salary", json: "31000" });
  await add(s, 2, { name: "raise", formula: "{~/salary} * 1.1" });
  await edit(s, 2, "salary", { json: "32000", shared: [1] });
  const kept = JSON.stringify(await s.read(1, "trail"));
  for (const word of ["31000", "32000", "1.1"]) expect(kept).not.toContain(word);
  for (const word of ["salary", "raise"]) expect(kept).toContain(word);
});

test("a member's sources run from when the server starts, with no page open, and stop with it", async () => {
  const db = storeAt();
  await add(start(db).s, 1, {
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
  await until(async () => (await cells(s, 1)).morning);
  expect((await cells(s, 1)).morning).toBe("2026-12-21T09:00:00.000Z");
  expect(((await s.read(1, "cells")) as any[]).find((t) => t.key === "morning").fields.type).toBe("text/plain");
  // one said wrongly says why on its own cell; Brenda's start as she says hers, and go as she does
  await edit(s, 1, "sources/morning", { json: JSON.stringify({ kind: "clock", into: "~/morning" }) });
  await until(async () => (await cells(s, 1))["sources/morning"] === 'kind is "cron", "bag", "fetch", "doc" or "post"');
  await add(s, 2, { name: "sources/tick", json: JSON.stringify({ kind: "cron", every: 1000, into: "~/now" }) });
  await add(s, 2, {
    name: "sources/seen",
    json: JSON.stringify({ kind: "bag", from: "~/now", into: "~/seen", keep: 2 }),
  });
  await until(async () => (await cells(s, 2)).seen?.length);
  expect([(await cells(s, 2)).now, (await cells(s, 2)).seen]).toEqual([
    "2026-12-21T09:00:00.000Z",
    ["2026-12-21T09:00:00.000Z"],
  ]);
  for (const name of ["sources/tick", "sources/seen", "now", "seen"]) await edit(s, 2, name, null);
  await until(async () => !Object.keys(await cells(s, 2)).length);
  await s.drain();
  expect(await cells(s, 2)).toEqual({});
});

test("a formula the app's own SQL makes unreadable says why on it, and writes go on", async () => {
  const { s } = start();
  await add(s, 1, { name: "n", json: "1" });
  await add(s, 1, { name: "f", formula: "{~/n} + 1" });
  await (s.store as SqliteDocStore).mutate((on) =>
    on.run(`update catboat_cell set formula = '{~/n} +' where member = 1 and path = 'f'`),
  );
  await until(async () => typeof (await cells(s, 1)).f !== "number");
  expect((await cells(s, 1)).f).toBeString();
  // nothing is left marked to refuse the writes after it
  expect(await add(s, 1, { name: "m", json: "2" })).toBe("");
  expect(await edit(s, 1, "f", { formula: "{~/m} * 3" })).toBe("");
  expect((await cells(s, 1)).f).toBe(6);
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
  const { s, db } = start(storeAt(), { timers });
  db.run(`insert into catboat_cell (member, path, value, shared) values
    (1, 'sources/a', '{"kind":"cron","every":1000,"into":"~/a"}', '[]'),
    (1, 'sources/b', '{"kind":"cron","every":1000,"into":"~/b"}', '[]')`);
  stopping = () => void s.drain();
  await (s.store as SqliteDocStore).mutate((on) => on.run(`update catboat_cell set at = null where 0`));
  await until(() => reads >= 2);
  await Bun.sleep(30);
  expect([(await cells(s, 1)).a, (await cells(s, 1)).b]).toEqual([undefined, undefined]);
});

test("what sources set together is one commit, and one refused among them is refused alone", async () => {
  const due = new Set<() => void>();
  let at = Date.parse("2026-12-21T09:00:00Z");
  const answers: ((r: Response) => void)[] = [];
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: () => new Promise((answer) => answers.push(answer)),
  };
  const { s } = start(storeAt(), {
    net,
    timers: { now: () => new Date(at), after: (_, run) => (due.add(run), () => void due.delete(run)) },
  });
  for (const n of [1, 2, 3, 4, 5])
    await add(s, 1, { name: `sources/c${n}`, json: JSON.stringify({ kind: "cron", every: 1000, into: `~/c${n}` }) });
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
  await until(async () => (await cells(s, 1)).c5 === "2026-12-21T09:00:01.000Z");
  const now = await cells(s, 1);
  expect([1, 2, 3, 4, 5].map((n) => now[`c${n}`])).toEqual(Array(5).fill("2026-12-21T09:00:01.000Z"));
  expect(commits).toBe(1);
  // two answers at once: words a byte short of what an answer may be are more than a value may hold, as JSON
  for (const name of ["big", "small"])
    await add(s, 1, {
      name: `sources/${name}`,
      json: JSON.stringify({ kind: "fetch", url: `https://example.com/${name}`, every: 60_000, into: `~/${name}` }),
    });
  await until(() => answers.length >= 2);
  answers[0]!(new Response("x".repeat(MAX_VALUE - 1)));
  answers[1]!(new Response("y"));
  // what is refused is said in the commit after the one that refused it: until then `sources/big` reads as its entry
  const waits = async () => (await cells(s, 1)).small !== "y" || typeof (await cells(s, 1))["sources/big"] !== "string";
  await until(async () => !(await waits()));
  expect([(await cells(s, 1)).small, (await cells(s, 1)).big, (await cells(s, 1))["sources/big"]]).toEqual([
    "y",
    undefined,
    "a value is at most 5 MiB, as JSON",
  ]);
});

test("a bag keeps each value its from was written as, though the writes come together", async () => {
  const { s } = start();
  await add(s, 1, { name: "guests", json: "0" });
  await add(s, 1, { name: "twice", formula: "{~/guests} * 2" });
  await add(s, 1, {
    name: "sources/seen",
    json: JSON.stringify({ kind: "bag", from: "~/twice", into: "~/seen", keep: 5 }),
  });
  await until(async () => (await cells(s, 1)).seen);
  for (const n of [1, 2, 3]) await edit(s, 1, "guests", { json: String(n) });
  await until(async () => (await cells(s, 1)).seen.length >= 4);
  expect((await cells(s, 1)).seen).toEqual([0, 2, 4, 6]);
});

test("a bag and a doc source keep up with what changes many times very quickly, and one fed by what it sets stops", async () => {
  const { s } = start();
  const source = (id: string, said: object) => add(s, 1, { name: `sources/${id}`, json: JSON.stringify(said) });
  await add(s, 1, { name: "guests", json: "0" });
  await source("seen", { kind: "bag", from: "~/guests", into: "~/seen", keep: 500 });
  await source("who", { kind: "doc", doc: "members", into: "~/who" });
  await until(async () => (await cells(s, 1)).seen && (await cells(s, 1)).who);
  for (let n = 1; n <= 40; n++) {
    await edit(s, 1, "guests", { json: String(n) });
    await s.write(1, { doc: "members", kind: "a-member", key: 1, fields: { name: `Alice ${n}` } });
    await Bun.sleep(1);
  }
  await until(
    async () => (await cells(s, 1)).seen.length === 41 && JSON.stringify((await cells(s, 1)).who).includes("Alice 40"),
  );
  expect((await cells(s, 1)).seen).toEqual(Array.from({ length: 41 }, (_, n) => n));
  const why = async (id: string) =>
    ((await s.read(1, "cells")) as any[]).find((t) => t.key === `sources/${id}`).fields.error;
  expect([await why("seen"), await why("who")]).toEqual([null, null]);
  // round about, by a formula that reads what the bag keeps, while what else it reads changes too
  await add(s, 1, { name: "round", formula: "[{~/guests}, ({~/rounds} ?? []).length]" });
  await source("rounds", { kind: "bag", from: "~/round", into: "~/rounds", keep: 500 });
  for (let n = 1; n <= 20; n++) {
    await edit(s, 1, "guests", { json: String(-n) });
    await Bun.sleep(1);
  }
  await until(() => why("rounds"));
  expect(await why("rounds")).toBe("it feeds itself, round about, 10 times: it stops until it is changed");
  expect(await why("seen")).toBeNull();
});

test("what a source answers once it, or its member, is taken away sets nothing; and what it sets keeps the way it shows", async () => {
  const db = storeAt();
  const answers: ((answer: Response) => void)[] = [];
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: () => new Promise((answer) => answers.push(answer)),
  };
  const { s } = start(db, { net });
  const fetching = (into: string) => JSON.stringify({ kind: "fetch", url: "https://q.example/", every: 60_000, into });
  await add(s, 1, { name: "sources/late", json: fetching("~/late") });
  await add(s, 2, { name: "sources/late", json: fetching("~/late") });
  await until(() => answers.length >= 2);
  // taken away in the same turn as its answer comes, before compute hears that it is
  await edit(s, 1, "sources/late", null);
  await s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
  for (const answer of answers.splice(0)) answer(Response.json(23));
  await Bun.sleep(30);
  expect(db.query(`select member, path from catboat_cell where path = 'late'`).all()).toEqual([]);
  // the way a member chose a source's cell shows is kept as it sets it again, where it is the same type; and what is
  // more than a cell holds is said, and not kept
  await add(s, 1, { name: "sources/rate", json: fetching("~/rate") });
  await until(() => answers.length);
  answers.shift()!(Response.json({ eur: 1.1 }));
  await until(async () => (await cells(s, 1)).rate);
  await edit(s, 1, "rate", { type: "application/json; shows=money; currency=EUR" });
  const type = async () => ((await s.read(1, "cells")) as any[]).find((t) => t.key === "rate").fields.type;
  await edit(s, 1, "sources/rate", { json: fetching("~/rate").replace("q.example/", "q.example/2") });
  await until(() => answers.length);
  answers.shift()!(Response.json({ eur: 1.2 }));
  await until(async () => (await cells(s, 1)).rate.eur === 1.2);
  expect(await type()).toBe("application/json; shows=money; currency=EUR");
  await edit(s, 1, "sources/rate", { json: fetching("~/rate") });
  await until(() => answers.length);
  answers.shift()!(new Response("words"));
  await until(async () => (await cells(s, 1)).rate === "words");
  expect(await type()).toBe("text/plain");
  expect(await add(s, 1, { name: "big", json: JSON.stringify("x".repeat(MAX_VALUE + 1)) })).toBe(
    "a value is at most 5 MiB, as JSON",
  );
  await add(s, 1, { name: "half", json: JSON.stringify("x".repeat(0.6 * MAX_VALUE)) });
  await add(s, 1, {
    name: "sources/halves",
    json: JSON.stringify({ kind: "bag", from: "~/half", into: "~/halves", keep: 2 }),
  });
  await until(async () => (await cells(s, 1)).halves);
  await edit(s, 1, "half", { json: JSON.stringify("y".repeat(0.6 * MAX_VALUE)) });
  await until(async () => typeof (await cells(s, 1))["sources/halves"] === "string");
  expect((await cells(s, 1))["sources/halves"]).toBe("a value is at most 5 MiB, as JSON");
  expect((await cells(s, 1)).halves).toHaveLength(1);
});

test("a fetch started again waits on its own last set, and fetches at once where its cell was set since", async () => {
  const db = storeAt();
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
  await add(s, 1, { name: "sources/rate", json: hourly });
  await until(async () => (await cells(s, 1)).rate === 1);
  // started again with its cell as it set it: nothing is fetched until the hour is up
  s = await restart();
  await Bun.sleep(30);
  expect([asked, (await cells(s, 1)).rate]).toEqual([1, 1]);
  // set by hand since: started again, it fetches at once
  await edit(s, 1, "rate", { json: "5" });
  s = await restart();
  await until(async () => (await cells(s, 1)).rate === 2);
  expect(asked).toBe(2);
  // what it set is forgotten as its entry changes, or goes
  const set = () => db.query(`select source from catboat_source_set`).all();
  expect(set()).toEqual([{ source: "rate" }]);
  await edit(s, 1, "sources/rate", { json: JSON.stringify({ kind: "clock", into: "~/rate" }) });
  expect(set()).toEqual([]);
  await until(async () => typeof (await cells(s, 1))["sources/rate"] === "string");
  await edit(s, 1, "sources/rate", { json: hourly });
  await until(() => set().length);
  expect([asked, set()]).toEqual([3, [{ source: "rate" }]]);
  await edit(s, 1, "sources/rate", null);
  expect(set()).toEqual([]);
});

test("a credential for another host is said before anything is counted, and its post goes once that is right", async () => {
  const { s, db, out, begin } = posting();
  await begin(1, "wind?", "b.example");
  const why = "a goes only to https://b.example";
  await until(async () => (await cells(s, 1))["sources/p"] === why);
  expect([out.length, db.query(`select * from catboat_credential_posts`).all()]).toEqual([0, []]);
  await write(s, 1, {
    doc: "credentials",
    kind: "a-credential",
    key: "a",
    fields: { host: "a.example", value: "right" },
  });
  await until(() => out.length === 1);
});

test("why a post may not be sent goes as its entry is changed to one that may; written again as it was, it says it again", async () => {
  const { s, out, begin } = posting();
  await begin(1, "wind?");
  await write(s, 1, { doc: "credentials", kind: "a-credential", key: "a", fields: { posts: false } });
  await write(s, 1, {
    doc: "credentials",
    kind: "a-credential",
    fields: { name: "b", host: "a.example", header: "X-Key", value: "right", posts: true },
  });
  const held = "a may not post: say it may, in Credentials at your page";
  await until(async () => (await cells(s, 1))["sources/p"] === held);
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer" };
  await edit(s, 1, "sources/p", { json: JSON.stringify({ ...post, credential: "a" }) });
  await Bun.sleep(20);
  expect((await cells(s, 1))["sources/p"]).toBe(held);
  await edit(s, 1, "sources/p", { json: JSON.stringify({ ...post, credential: "b" }) });
  await until(() => out.length === 1);
  await Bun.sleep(20);
  expect((await cells(s, 1))["sources/p"]).toEqual({ ...post, credential: "b" });
});

test("a member's sources post with one credential at most a hundred times a day, however many sources there are", async () => {
  const db = storeAt();
  let answered = 0;
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: () => Promise.resolve(Response.json(++answered)),
  };
  let { s } = start(db, { net });
  await write(s, 1, {
    doc: "credentials",
    kind: "a-credential",
    fields: { name: "a", host: "a.example", header: "X-Key", value: "right", posts: true },
  });
  await add(s, 1, { name: "ask", json: '"wind?"' });
  const post = (into: string) =>
    JSON.stringify({ kind: "post", url: "https://a.example/", from: "~/ask", into, credential: "a" });
  await add(s, 1, { name: "sources/one", json: post("~/one") });
  await until(() => answered >= 1);
  for (const stop of stops.splice(0)) await stop();
  db.run(`update catboat_credential_posts set posts = 100`);
  // started again, and the source that posted taken away: the day's are spent
  s = start(db, { net }).s;
  await edit(s, 1, "sources/one", null);
  await add(s, 1, { name: "sources/two", json: post("~/two") });
  const spent = "your sources posted with a 100 times today, the most they may. Run it a day after the first";
  await until(async () => (await cells(s, 1))["sources/two"] === spent);
  expect([(await cells(s, 1))["sources/two"], answered]).toEqual([spent, 1]);
});

test("why another's shared formula couldn't be worked out isn't said, as it may say what a cell it reads holds", async () => {
  const { s } = start();
  await add(s, 1, { name: "born", json: '"not a time"' });
  await add(s, 1, { name: "age", formula: "time({~/born})", shared: ["*"] });
  const theirs = async (doc: string) => ((await s.read(2, doc)) as any[]).map((c) => c.fields.error);
  expect((await cells(s, 1)).age).toContain("not a time");
  expect([await theirs("cells/1"), await theirs("cells/*")]).toEqual([
    ["it couldn't be worked out"],
    ["it couldn't be worked out"],
  ]);
});

test("a value made a formula keeps no time; a member taken away takes what their sources posted", async () => {
  const { s, db } = start();
  await add(s, 2, { name: "two", json: "2" });
  expect((await s.read(2, "cells"))[0]!.fields).toHaveProperty("at");
  await edit(s, 2, "two", { formula: "1 + 1" });
  expect(((await s.read(2, "cells")) as any[])[0].fields.at).toBeNull();
  db.run(
    `insert into catboat_post (member, source, asks) values (2, 'p', 'a hash');
     insert into catboat_credential_posts values (2, 'a', '2026-12-21T00:00:00Z', 5)`,
  );
  await write(s, 1, { doc: "members", kind: "a-member", key: 2, fields: null });
  for (const table of ["catboat_post", "catboat_credential_posts"])
    expect(db.query(`select * from ${table}`).all()).toEqual([]);
});

test("a source taken away and added again while its post is out, a member's only one, sends nothing beside it", async () => {
  const { timers, tick } = ticking();
  const out: ((r: Response) => void)[] = [];
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: () => new Promise((ok) => void out.push(ok)),
  };
  const { s } = start(storeAt(), { timers, net });
  await write(s, 1, {
    doc: "credentials",
    kind: "a-credential",
    fields: { name: "a", host: "a.example", header: "X-Key", value: "right", posts: true },
  });
  await add(s, 1, { name: "ask", json: '"wind?"' });
  const post = JSON.stringify({
    kind: "post",
    url: "https://a.example/",
    from: "~/ask",
    into: "~/answer",
    credential: "a",
  });
  await add(s, 1, { name: "sources/p", json: post });
  await until(() => out.length);
  await edit(s, 1, "sources/p", null);
  await Bun.sleep(20);
  await add(s, 1, { name: "sources/p", json: post });
  for (let i = 0; i < 4; i++) {
    await Bun.sleep(5);
    tick(60_000);
  }
  expect(out.length).toBe(1);
  out[0]!(Response.json("south"));
  await until(async () => (tick(60_000), (await cells(s, 1)).answer === "south"));
  expect([(await cells(s, 1)).answer, out.length]).toEqual(["south", 1]);
});

const POST = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
/** Alice's and any member's posts to a.example, each answered when told; and a credential for it, given. */
function posting() {
  const { timers, tick } = ticking();
  const out: { body: string; answer: (r: Response) => void }[] = [];
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: (_url, init) => new Promise((answer) => void out.push({ body: String(init.body), answer })),
  };
  const { s, db } = start(storeAt(), { timers, net });
  const begin = async (who: number, ask: string, host = "a.example") => {
    await write(s, who, {
      doc: "credentials",
      kind: "a-credential",
      fields: { name: "a", host, header: "X-Key", value: "right", posts: true },
    });
    await add(s, who, { name: "ask", json: JSON.stringify(ask) });
    await add(s, who, { name: "sources/p", json: JSON.stringify(POST) });
  };
  /** The server stopped, and started again on the same store. */
  const again = async () => {
    for (const stop of stops.splice(0)) await stop();
    return start(db, { timers, net }).s;
  };
  return { s, db, tick, out, begin, again };
}

test("a member invited as another is taken away has none of what the other's post is answered, nor of their day", async () => {
  const t = posting();
  await t.begin(2, "Brenda's question");
  await until(() => t.out.length === 1);
  await t.s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
  await t.s.write(1, { doc: "members", kind: "a-member", fields: { name: "Cara" } });
  expect(t.db.query(`select id from member where name = 'Cara'`).get()).toEqual({ id: 3 });
  await t.begin(3, "Cara's question");
  t.out[0]!.answer(Response.json("Brenda's answer"));
  await until(() => t.out.length === 2);
  expect(t.out.map(({ body }) => body)).toEqual(['"Brenda\'s question"', '"Cara\'s question"']);
  t.out[1]!.answer(Response.json("Cara's answer"));
  await until(async () => (await cells(t.s, 3)).answer !== undefined);
  expect([
    (await cells(t.s, 3)).answer,
    t.db.query(`select member, posts from catboat_credential_posts`).all(),
  ]).toEqual(["Cara's answer", [{ member: 3, posts: 1 }]]);
});

test("a post the store can't record isn't sent, and says why, and isn't tried again and again", async () => {
  const { s, out, begin } = posting();
  s.db.run(
    `create temp trigger full before insert on catboat_credential_posts begin select raise(abort, 'the disk is full'); end`,
  );
  let commits = 0;
  s.store.watch(() => void commits++);
  await begin(1, "wind?");
  await until(async () => (await cells(s, 1))["sources/p"] === "the disk is full");
  await Bun.sleep(50);
  const were = commits;
  await Bun.sleep(100);
  expect([out.length, commits]).toEqual([0, were]);
});

test("a service that wouldn't take a post is said once, in one commit; its credential mended, it is its member's to run", async () => {
  const { s, db, out, begin } = posting();
  await begin(1, "wind?");
  await until(() => out.length === 1);
  db.run(`create temp table said (why);
    create temp trigger saying after update of error on main.catboat_cell when new.path = 'sources/p'
      begin insert into said values (new.error); end`);
  out[0]!.answer(new Response("", { status: 401 }));
  await until(
    async () => (await cells(s, 1))["sources/p"] !== undefined && db.query(`select 1 from said`).get() != null,
  );
  await Bun.sleep(20);
  const refused = "a.example answered 401: it refused the credential";
  expect(db.query(`select why from said`).all()).toEqual([{ why: refused }]);
  await write(s, 1, { doc: "credentials", kind: "a-credential", key: "a", fields: { value: "mended" } });
  await Bun.sleep(20);
  expect([out.length, (await cells(s, 1))["sources/p"]]).toEqual([1, refused]);
  await edit(s, 1, "sources/p", { run: true });
  await until(() => out.length === 2);
});

test("a post run again while it is out, its from changed since, says its answer is to what was asked before", async () => {
  const { s, out, begin } = posting();
  await begin(1, "wind?");
  await until(() => out.length === 1);
  await edit(s, 1, "ask", { json: '"rain?"' });
  await edit(s, 1, "sources/p", { run: true });
  await Bun.sleep(20);
  out[0]!.answer(Response.json("south"));
  const answer = async () => ((await s.read(1, "cells")) as any[]).find((c) => c.key === "answer")?.fields;
  await until(async () => (await answer())?.json === '"south"' && (await answer()).trouble);
  expect(await answer()).toMatchObject({ json: '"south"', trouble: "sources/p: asked, and not answered yet" });
  await until(() => out.length === 2);
  out[1]!.answer(Response.json("dry"));
  await until(async () => (await cells(s, 1)).answer === "dry" && (await answer()).trouble === null);
});

test("a source taken away as it was about to say why it can't run leaves none of that on the cell it fed", async () => {
  const { s } = start();
  await add(s, 1, { name: "ask", json: "1" });
  await add(s, 1, { name: "answer", json: "1" });
  const trouble = async () =>
    ((await s.read(1, "cells")) as any[]).find((c) => c.key === "answer").fields.trouble as string | null;
  for (let soon = 0; soon < 8; soon++) {
    await add(s, 1, { name: "sources/p", json: JSON.stringify(POST) });
    for (let n = 0; n < soon; n++) await Promise.resolve();
    await edit(s, 1, "sources/p", null);
    await Bun.sleep(5);
    expect([soon, await trouble()]).toEqual([soon, null]);
  }
  await add(s, 1, { name: "sources/p", json: JSON.stringify(POST) });
  await until(async () => (await trouble()) === "sources/p: no credential called a");
});

test("sources past the most a member runs that feed one cell say so once, not in turn for ever", async () => {
  const { s, db } = start();
  await add(s, 1, { name: "shared", json: "1" });
  // the doc refuses a twenty-first: these are the app's own SQL's
  for (let i = 10; i < 32; i++)
    db.run(`insert into catboat_cell (member, path, value) values (1, ?, ?)`, [
      `sources/s${i}`,
      JSON.stringify({ kind: "bag", from: "~/none", into: i < 30 ? `~/c${i}` : "~/shared", keep: 1 }),
    ]);
  await edit(s, 1, "shared", { json: "2" });
  await until(async () => {
    const now = await cells(s, 1);
    return [30, 31].every((n) => typeof now[`sources/s${n}`] === "string");
  });
  let commits = 0;
  s.store.watch(() => void commits++);
  await Bun.sleep(50);
  expect([commits, (await cells(s, 1))["sources/s30"], (await cells(s, 1))["sources/s31"]]).toEqual([
    0,
    "at most 20 sources run",
    "~/shared is fed by another source",
  ]);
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
  const { s } = start(storeAt(), { net });
  const url = "https://finnhub.io/api/v1/quote";
  const credential = (key: string | null, fields: object) =>
    write(s, 1, { doc: "credentials", kind: "a-credential", key, fields });
  expect(
    await credential(null, {
      name: "finnhub",
      host: "finnhub.io",
      header: "X-Wrong",
      value: "test-not-a-real-key",
      check: url,
    }),
  ).toBe("");
  await until(() => held.length);
  // mended and checked again at the same address while the first is out
  expect(await credential("finnhub", { host: "finnhub.io", header: "X-Finnhub-Token", check: url })).toBe("");
  held.shift()!.answer(new Response("", { status: 401 }));
  await until(() => held.length);
  const checked = async () => ((await s.read(1, "credentials"))[0]!.fields as { checked: unknown }).checked;
  // the first's 401 isn't the mended one's: it is asked again, with the header it has now
  expect(await checked()).toBeNull();
  expect(held.map((h) => h.header)).toEqual(["X-Finnhub-Token"]);
  held.shift()!.answer(new Response("", { status: 200 }));
  await until(checked);
  expect(await checked()).toEqual({ said: "finnhub.io answered 200" });
});

test("a member keeps a credential at their page, a fetch of theirs takes it to its host unseen, and it is checked", async () => {
  const db = storeAt();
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
  expect(
    await credential(1, null, { name: "finnhub", host: "finnhub.io", header: "X-Finnhub-Token", value: key }),
  ).toBe("");
  await add(s, 1, { name: "price", formula: "{~/aapl}.c" });
  await add(s, 1, {
    name: "sources/aapl",
    json: JSON.stringify({
      kind: "fetch",
      url: "https://finnhub.io/api/v1/quote?symbol=AAPL",
      every: 60_000,
      into: "~/aapl",
      credential: "finnhub",
    }),
  });
  await until(async () => (await cells(s, 1)).price === 271.5);
  expect((await cells(s, 1)).price).toBe(271.5);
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
  expect(await s.read(1, "credentials")).toEqual([told]);
  expect(await s.read(agent, "credentials")).toEqual([told]);
  expect(await s.read("compute/1", "credentials")).toEqual([]);
  // given wrongly, given twice, changed where it isn't, or by an agent, it is refused
  expect(await credential(1, null, { name: "bad name", host: "x.io", header: "h", value: "v" })).toBe(
    "a credential's name is letters, digits, - or _",
  );
  expect(await credential(1, null, { name: "finnhub", host: "finnhub.io", header: "h", value: "v" })).toBe(
    "there is a credential called finnhub: change it",
  );
  expect(await credential(1, "nowhere", { host: "x.io" })).toBe("no credential called nowhere");
  // a check is asked of one kept, by its name; and one kept keeps its name
  expect(await credential(1, null, { check: "https://finnhub.io/" })).toBe(
    "a check is asked of a credential kept, by its name",
  );
  expect(await credential(1, "finnhub", { name: "nothing", header: "X-Other" })).toBe(
    "a credential keeps its name: forget it, and give one by the other",
  );
  expect(await credential(agent, "finnhub", { header: "X-Other" })).toBe(
    "a credential is given at your own page, never by an agent",
  );
  expect(await credential(agent, "finnhub", { posts: true })).toBe(
    "a credential is given at your own page, never by an agent",
  );
  expect(await credential(agent, "finnhub", null)).toBe(
    "a credential is forgotten at your own page, never by an agent",
  );
  expect(await credential("compute/1", null, { name: "x" })).toBe("compute is a member's");
  expect(await credential(99, null, { name: "x" })).toBe("compute is a member's");
  // asked to be checked, at the page or by an agent, its address answers it, said as it was answered
  const checked = async () => {
    await until(async () => ((await s.read(1, "credentials")) as any[])[0]?.fields.checked);
    return ((await s.read(1, "credentials")) as any[])[0].fields.checked;
  };
  expect(await credential(1, "finnhub", { check: 5 })).toBe("check is an address, as https://api.example.com/");
  expect(await credential(agent, "finnhub", { check: "https://finnhub.io/api/v1/quote?symbol=AAPL" })).toBe("");
  expect(await checked()).toEqual({ said: "finnhub.io answered 200" });
  status = 401;
  expect(await credential(1, "finnhub", { check: "https://finnhub.io/" })).toBe("");
  expect(await checked()).toEqual({ said: "finnhub.io answered 401: it refused the credential", fails: true });
  // changed with its value left out, the one given is kept, and what it said of a check goes
  expect(await credential(1, "finnhub", { header: null, query: "token" })).toBe("");
  expect(await s.read(1, "credentials")).toEqual([
    { ...told, fields: { host: "finnhub.io", header: null, query: "token", posts: false, checked: null } },
  ]);
  // given and tried at once, it is kept and checked
  status = 200;
  expect(
    await credential(1, null, {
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
  expect(await credential(1, "alpha", { query: "key" })).toBe(
    "alpha can't be opened with this server's LINK_KEY: give it again",
  );
  db.run(`update catboat_compute_credential set value = ? where name = 'alpha'`, [sealed.value]);
  // nowhere it is kept or told says it
  expect(
    JSON.stringify([
      await s.read(1, "cells"),
      await s.read(1, "credentials"),
      db.query(`select * from catboat_compute_credential`).all(),
    ]),
  ).not.toContain(key);
  expect(await credential(1, "finnhub", null)).toBe("");
  expect(((await s.read(1, "credentials")) as { key: string }[]).map((t) => t.key)).toEqual(["alpha"]);
});

test("a credential's value is said nowhere again: not in undo, nor the trail; and no patch or agent moves it", async () => {
  const db = storeAt();
  const { s } = start(db, { secret: "the store's secret", undo: true, trail: true });
  db.run(`insert into catboat_link (token, member, label) values (encrypt('alices-agent'), 1, 'claude')`);
  const agent = `agent/${db.query<{ id: number }, []>(`select id from catboat_link where label = 'claude'`).get()!.id}`;
  const key = "test-not-a-real-key";
  const credential = (who: number | string, at: string | null, said: object) =>
    write(s, who, { doc: "credentials", kind: "a-credential", key: at, ...said });
  expect(
    await credential(1, null, { fields: { name: "finnhub", host: "finnhub.io", header: "X-Token", value: key } }),
  ).toBe("");
  // a patch would pass by what a write's fields are checked for: it is refused, at the page and at the door
  const away = [
    { op: "replace", path: "/host", value: "elsewhere.example" },
    { op: "add", path: "/check", value: "https://elsewhere.example/" },
  ];
  for (const who of [1, agent])
    expect(await credential(who, "finnhub", { patch: away })).toBe(
      "a credential is changed by its fields, not by a patch",
    );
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
  expect(await credential(1, "finnhub", { fields: { header: "X-Other" } })).toBe("");
  expect(await credential(1, "finnhub", { fields: null })).toBe("");
  // given, changed and forgotten, nothing kept says its value: not what undoes it, nor the trail its auditors read
  const kept = db.query<{ name: string }, []>(`select name from sqlite_master where type = 'table'`).all();
  for (const { name } of kept) expect(JSON.stringify(db.query(`select * from "${name}"`).all())).not.toContain(key);
  expect(JSON.stringify(await s.read(1, "trail"))).toContain("finnhub");
});

test("everyone's cells at a path are read once a write, each reader given what is shared with them, the write's own new values included", async () => {
  const { s, db } = start();
  db.run(`insert or ignore into member (id, name, inviter) values (3, 'Cara', 1)`);
  // Alice's is everyone's, Brenda's Cara's alone, Cara's her own
  await add(s, 1, { name: "n", json: "1", shared: ["*"] });
  await add(s, 2, { name: "n", json: "2", shared: [3] });
  await add(s, 3, { name: "n", json: "3" });
  for (const who of [1, 2, 3]) {
    await add(s, who, { name: "seen", formula: "Object.keys({/*/n}).join()" });
    await add(s, who, { name: "double", formula: "{~/n} * 2", shared: ["*"] });
    await add(s, who, { name: "doubles", formula: "Object.values({/*/double}).reduce((a, d) => a + d, 0)" });
  }
  expect(await Promise.all([1, 2, 3].map(async (who) => (await cells(s, who)).seen))).toEqual(["1", "1,2", "1,2,3"]);
  // one write: Alice's double is worked out again in it, and every doubles reads it as it is now
  await edit(s, 1, "n", { json: "5" });
  expect(await Promise.all([1, 2, 3].map(async (who) => (await cells(s, who)).doubles))).toEqual([20, 20, 20]);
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

test("a wildcard reads each member's path as one member's is read: a cell, the cells below it, or into one above it", async () => {
  const { s, db } = start();
  db.run(`insert or ignore into member (id, name, inviter) values (3, 'Cara', 1)`);
  // Alice keeps her cart as cells below it, Brenda as one cell; Cara's is hers alone
  await add(s, 1, { name: "cart/apples", json: "2", shared: ["*"] });
  await add(s, 1, { name: "cart/pears", json: "1", shared: [2] });
  await add(s, 2, { name: "cart", json: JSON.stringify({ apples: 5, pears: 0 }), shared: ["*"] });
  await add(s, 3, { name: "cart", json: JSON.stringify({ apples: 9 }) });
  for (const who of [1, 2, 3]) {
    await add(s, who, { name: "carts", formula: "{/*/cart}" });
    await add(s, who, { name: "apples", formula: "{/*/cart/apples}" });
  }
  // as {/1/cart} and {/2/cart/apples} read for each: what is shared with them, and their own
  expect(await Promise.all([1, 2, 3].map(async (who) => (await cells(s, who)).carts))).toEqual([
    { 1: { apples: 2, pears: 1 }, 2: { apples: 5, pears: 0 } },
    { 1: { apples: 2, pears: 1 }, 2: { apples: 5, pears: 0 } },
    { 1: { apples: 2 }, 2: { apples: 5, pears: 0 }, 3: { apples: 9 } },
  ]);
  expect((await cells(s, 2)).carts[1]).toEqual(lookup(db, 2, "", "/1/cart"));
  expect(await Promise.all([1, 2, 3].map(async (who) => (await cells(s, who)).apples))).toEqual([
    { 1: 2, 2: 5 },
    { 1: 2, 2: 5 },
    { 1: 2, 2: 5, 3: 9 },
  ]);
  // a cell below, or the one above, changed: each wildcard reading it is worked out again in the write
  await edit(s, 1, "cart/apples", { json: "4" });
  await edit(s, 2, "cart", { json: JSON.stringify({ apples: 6 }) });
  expect((await cells(s, 3)).carts).toEqual({ 1: { apples: 4 }, 2: { apples: 6 }, 3: { apples: 9 } });
  expect((await cells(s, 3)).apples).toEqual({ 1: 4, 2: 6, 3: 9 });
});

test("the cells below a path are read as an object of the reader's own, whatever they are called", async () => {
  const { s, db } = start();
  db.run(`insert or ignore into member (id, name, inviter) values (3, 'Cara', 1)`);
  // Alice's cart is everyone's, and one cell below it Cara's alone: read in one write, neither is given the other's
  await add(s, 1, { name: "shop/cart", json: '{"eggs":1}', shared: ["*"] });
  await add(s, 1, { name: "shop/cart/gift", json: '"for Cara"', shared: [3] });
  for (const who of [2, 3]) await add(s, who, { name: "seen", formula: "{/*/shop}" });
  await edit(s, 1, "shop/cart", { json: '{"eggs":2}' });
  expect(await Promise.all([2, 3].map(async (who) => (await cells(s, who)).seen))).toEqual([
    { 1: { cart: { eggs: 2 } } },
    { 1: { cart: { eggs: 2, gift: "for Cara" } } },
  ]);
  // a list stays one, though a cell is kept below it
  await add(s, 1, { name: "shelf/prices", json: "[1,2]" });
  await add(s, 1, { name: "shelf/prices/of", json: '"eggs"' });
  await add(s, 1, { name: "dear", formula: "{~/shelf}.prices.map((p) => p * 2)" });
  expect((await cells(s, 1)).dear).toEqual([2, 4]);
  // a name is a name: it reaches nothing of the server's
  await add(s, 1, { name: "a/__proto__/reached", json: "1" });
  await add(s, 1, { name: "b", formula: "Object.keys({~/a})" });
  expect([(await cells(s, 1)).b, ({} as any).reached]).toEqual([["__proto__"], undefined]);
});

test("a member's cells are undone and redone as they were, and another's cell of the same name spends none of it", async () => {
  const { s } = start(storeAt(), { undo: true });
  const step = (who: number, which: "undo" | "redo") =>
    write(s, who, { doc: "undo", kind: "the-undo", fields: { step: which } });
  const fields = async (who: number, key: string) =>
    ((await s.read(who, "cells")) as { key: string; fields: Record<string, unknown> }[]).find((c) => c.key === key)
      ?.fields;
  // each has guests of their own; Alice changes hers, and Brenda removing hers leaves Alice's undo as it was
  await add(s, 1, { name: "guests", json: "3", shared: ["*"] });
  await add(s, 2, { name: "guests", json: "1" });
  await edit(s, 1, "guests", { json: "5" });
  await edit(s, 2, "guests", null);
  expect(await step(1, "undo")).toBe("");
  expect((await cells(s, 1)).guests).toBe(3);
  // redone, and undone and redone again: the time a value is set isn't what is undone, and is no reason to refuse
  expect([await step(1, "redo"), (await cells(s, 1)).guests]).toEqual(["", 5]);
  expect([await step(1, "undo"), await step(1, "redo"), (await cells(s, 1)).guests]).toEqual(["", "", 5]);
  // a formula and a value removed come back as they were, worked out again, and go again on redo
  await add(s, 1, {
    name: "total",
    formula: "Object.values({/*/guests}).reduce((a, n) => a + n, 0)",
    type: "text/plain",
  });
  const total = await fields(1, "total");
  expect(await edit(s, 1, "total", null)).toBe("");
  expect(await edit(s, 1, "guests", null)).toBe("");
  expect([await step(1, "undo"), await step(1, "undo")]).toEqual(["", ""]);
  expect(await cells(s, 1)).toEqual({ guests: 5, total: 5 });
  expect(await fields(1, "total")).toEqual({ ...total, at: null });
  expect(await fields(1, "guests")).toMatchObject({ json: "5", shared: ["*"] });
  expect([await step(1, "redo"), await step(1, "redo"), await cells(s, 1)]).toEqual(["", "", {}]);
  expect([await step(1, "undo"), (await cells(s, 1)).guests]).toEqual(["", 5]);
  // a value made a formula, as the panel says it (the formula alone): undone, it is the value it was; redone, the formula
  await add(s, 1, { name: "seats", json: "42" });
  expect(await edit(s, 1, "seats", { formula: "1 + 1" })).toBe("");
  expect((await cells(s, 1)).seats).toBe(2);
  expect([await step(1, "undo"), (await cells(s, 1)).seats, (await fields(1, "seats"))?.formula]).toEqual([
    "",
    42,
    null,
  ]);
  expect([await step(1, "redo"), (await cells(s, 1)).seats, (await fields(1, "seats"))?.formula]).toEqual([
    "",
    2,
    "1 + 1",
  ]);
  // and a formula made a value comes back a formula
  expect(await edit(s, 1, "seats", { formula: null, json: "7" })).toBe("");
  expect([await step(1, "undo"), (await cells(s, 1)).seats, (await fields(1, "seats"))?.formula]).toEqual([
    "",
    2,
    "1 + 1",
  ]);
  // what a formula gives changes with what it reads, by no one's change to it: the value it was made is still redone, and
  // the formula a value was made still undone
  expect(await edit(s, 1, "seats", { formula: "{/2/guests} + 1" })).toBe("");
  await add(s, 2, { name: "guests", json: "1", shared: ["*"] });
  expect([(await cells(s, 1)).seats, await step(1, "undo"), (await fields(1, "seats"))?.formula]).toEqual([
    2,
    "",
    "1 + 1",
  ]);
  expect(await edit(s, 1, "seats", { formula: "{/2/guests} + 1" })).toBe("");
  expect(await edit(s, 1, "seats", { formula: null, json: "99" })).toBe("");
  expect([await step(1, "undo"), (await cells(s, 1)).seats]).toEqual(["", 2]);
  await edit(s, 2, "guests", { json: "10" });
  expect([(await cells(s, 1)).seats, await step(1, "redo"), (await cells(s, 1)).seats]).toEqual([11, "", 99]);
});

test("a doc source reads the doc as an agent of its member may, and again when a write changes it", async () => {
  const db = storeAt();
  const { s } = start(db);
  db.run(`insert or ignore into member (id, name, inviter) values (3, 'Cara', 2);
    insert or ignore into catboat_link (token, member) values (encrypt('caras-own'), 3)`);
  const source = JSON.stringify({ kind: "doc", doc: "members", into: "~/members" });
  await add(s, 1, { name: "sources/members", json: source });
  await add(s, 2, { name: "sources/members", json: source });
  await add(s, 2, {
    name: "sources/nothing",
    json: JSON.stringify({ kind: "doc", doc: "nowhere", into: "~/nothing" }),
  });
  const names = async (who: number) =>
    ((await cells(s, who)).members as { kind: string; fields: { name: string } }[])
      .filter((t) => t.kind === "a-member")
      .map((t) => t.fields.name);
  await until(
    async () =>
      (await cells(s, 1)).members &&
      (await cells(s, 2)).members &&
      (await cells(s, 2))["sources/nothing"] === "no doc called nowhere",
  );
  expect(await names(1)).toEqual(["Root", "Brenda", "Cara"]);
  // read as an agent of its member reads it: Brenda's page shows her Cara's link, and her cell (which her agent and
  // anyone she shares it with read) holds no link at all
  for (const who of [1, 2])
    expect(JSON.stringify((await cells(s, who)).members)).not.toMatch(/caras-own|alice|brenda"/);
  expect(JSON.stringify(await s.read(2, "members"))).toContain("caras-own");
  // a write through the doc is heard, and the cell reads it
  await s.write(1, { doc: "members", kind: "a-member", key: 1, fields: { name: "Alice" } });
  await until(async () => (await names(2))[0] === "Alice");
  expect(await names(2)).toEqual(["Alice", "Brenda", "Cara"]);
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
  await add(s, 1, { name: "sources/notes", json: JSON.stringify({ kind: "doc", doc: "notes", into: "~/notes" }) });
  await until(async () => (await cells(s, 1)).notes);
  expect((await cells(s, 1)).notes).toHaveLength(1);
  // writes to what it doesn't read: each heard, none reads it again
  for (const n of [1, 2, 3]) await add(s, 1, { name: `n${n}`, json: String(n) });
  await Bun.sleep(30);
  expect(reads).toEqual(["compute/1"]);
  // one to what it reads: read again, and set
  await (s.store as SqliteDocStore).mutate((on) => on.run(`insert into note (text) values ('eggs')`));
  await until(async () => (await cells(s, 1)).notes.length >= 2);
  expect([reads.length, (await cells(s, 1)).notes.length]).toEqual([2, 2]);
});

test("a doc source reads a table made since the server started as itself, and one made again in another's place", async () => {
  const { s, db } = start();
  const reads: string[] = [];
  const read = s.read.bind(s);
  s.read = (who: string | number, doc: string) => (doc === "notes" && reads.push(String(who)), read(who, doc));
  // a doc source runs before the table it will read is made
  await add(s, 1, {
    name: "sources/members",
    json: JSON.stringify({ kind: "doc", doc: "members", into: "~/members" }),
  });
  await until(async () => (await cells(s, 1)).members);
  const notes = (table: string) =>
    db.run(`drop view if exists doc_notes; create view doc_notes (who, doc, kind, key, fields) as
      select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from asks a, ${table} n`);
  db.run(`create table note (id integer primary key, text text); insert into note (text) values ('milk')`);
  notes("note");
  await add(s, 1, { name: "sources/notes", json: JSON.stringify({ kind: "doc", doc: "notes", into: "~/notes" }) });
  await until(async () => (await cells(s, 1)).notes);
  // what it doesn't read is heard, and its doc isn't read again
  for (const n of [1, 2, 3]) await add(s, 1, { name: `n${n}`, json: String(n) });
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
  const said = async () => (await cells(s, 1)).notes.map((n: { fields: { text: string } }) => n.fields.text);
  await until(async () => (await said())[0] === "eggs");
  expect(await said()).toEqual(["eggs"]);
  await (s.store as SqliteDocStore).mutate((on) => on.run(`update jotting set text = 'bread'`));
  await until(async () => (await said())[0] === "bread");
  expect(await said()).toEqual(["bread"]);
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
  const { s, db } = start(storeAt(), {
    timers: { now: () => new Date(), after: () => () => undefined },
    net: never,
  });
  await add(s, 1, {
    name: "sources/f",
    json: JSON.stringify({ kind: "fetch", url: "https://q.example/f", every: 60_000, into: "~/f" }),
  });
  await add(s, 1, { name: "sources/tick", json: JSON.stringify({ kind: "cron", every: 1000, into: "~/tick" }) });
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
  expect((await cells(s, 1)).f).toBeUndefined();
});

test("a formula reading an answer never yet had carries its source's trouble, and clears it when the source moves or goes", async () => {
  const { timers } = ticking();
  const answers: ((r: Response) => void)[] = [];
  const net: Net = {
    lookup: async () => [{ address: "93.184.216.34", family: 4 }],
    fetch: () => new Promise((ok) => answers.push(ok)),
  };
  const { s } = start(storeAt(), { timers, net });
  const troubleOf = async (key: string) =>
    ((await s.read(1, "cells")).find((c) => c.key === key)?.fields as { trouble?: string | null } | undefined)
      ?.trouble ?? null;
  await s.write(1, {
    doc: "credentials",
    kind: "a-credential",
    fields: { name: "k", host: "a.example", header: "X-Key", value: "test-not-a-real-key", posts: true },
  });
  await add(s, 1, { name: "ask", json: '"hi"' });
  await add(s, 1, { name: "f", formula: '{~/answer} ?? "ok"' });
  await add(s, 1, { name: "f_sub", formula: '{~/answer/text} ?? "ok"' });
  await add(s, 1, { name: "f_up", formula: '{~/parent} ?? "ok"' });
  // healthy source that hasn't failed or posted yet adds no trouble; duplicate source is ignored
  await add(s, 1, {
    name: "sources/a-bad",
    json: JSON.stringify({ kind: "fetch", url: "not-a-url", every: 60_000, into: "~/answer" }),
  });
  await add(s, 1, {
    name: "sources/b-bag",
    json: JSON.stringify({ kind: "bag", from: "~/missing", into: "~/answer", keep: 2 }),
  });
  await add(s, 1, {
    name: "sources/c-dup",
    json: JSON.stringify({ kind: "bag", from: "~/missing", into: "~/answer", keep: 3 }),
  });
  expect([(await cells(s, 1)).f, await troubleOf("f")]).toEqual(["ok", null]);
  await edit(s, 1, "sources/b-bag", null);
  await edit(s, 1, "sources/c-dup", null);
  // post in flight before `answer` exists surfaces pending trouble on `f` and on a child-path reader `f_sub`
  const post = { kind: "post", url: "https://a.example/ask", from: "~/ask", into: "~/answer", credential: "k" };
  await add(s, 1, { name: "sources/p", json: JSON.stringify(post) });
  await until(() => answers.length === 1, "posted");
  expect([(await cells(s, 1)).f, await troubleOf("f"), await troubleOf("f_sub")]).toEqual([
    "ok",
    "sources/p: asked, and not answered yet",
    "sources/p: asked, and not answered yet",
  ]);
  // a source failing on a child path surfaces trouble to a formula reading the parent path too
  await add(s, 1, {
    name: "sources/q",
    json: JSON.stringify({
      kind: "post",
      url: "https://a.example/q",
      from: "~/ask",
      into: "~/parent/child",
      credential: "k",
    }),
  });
  await until(() => answers.length === 2, "posted q");
  expect(await troubleOf("f_up")).toBe("sources/q: asked, and not answered yet");
  await edit(s, 1, "sources/q", null);
  // changing a post to a cron while its post row still exists doesn't report pending post trouble on the cron's cell
  await add(s, 1, { name: "f_when", formula: '{~/when} ?? "wait"' });
  await edit(s, 1, "sources/p", { json: JSON.stringify({ kind: "cron", at: "0 9 1 1 *", into: "~/when" }) });
  expect(await troubleOf("f_when")).toBeNull();
  // let the earlier in-flight requests finish so `sources/p` can send again once restored
  answers[0]!(new Response('"late"', { status: 200 }));
  answers[1]!(new Response('"late"', { status: 200 }));
  // restoring the post and failing on first try surfaces the source's error on `f` and `f_sub`
  await edit(s, 1, "sources/p", { json: JSON.stringify(post) });
  await edit(s, 1, "ask", { json: '"hi2"' });
  await until(() => answers.length === 3, "posted again");
  answers[2]!(new Response("bad", { status: 500 }));
  await until(async () => (await troubleOf("f"))?.includes("500"), "failed");
  expect([await troubleOf("f"), await troubleOf("f_sub")]).toEqual([
    "sources/p: a.example answered 500",
    "sources/p: a.example answered 500",
  ]);
  // moving the source to another `into` clears `f`'s trouble
  await edit(s, 1, "sources/p", { json: JSON.stringify({ ...post, into: "~/other" }) });
  expect(await troubleOf("f")).toBeNull();
  // moving it back, asking a new question so it posts again, failing, then deleting the source clears `f`'s trouble too
  await edit(s, 1, "sources/p", { json: JSON.stringify(post) });
  await edit(s, 1, "ask", { json: '"hi3"' });
  await until(() => answers.length === 4, "posted third time");
  answers[3]!(new Response("bad", { status: 502 }));
  await until(async () => (await troubleOf("f"))?.includes("502"), "failed again");
  await edit(s, 1, "sources/p", null);
  expect(await troubleOf("f")).toBeNull();
  // a source with \u0000 or a lone surrogate can still be edited, removed, and its member taken away
  await add(s, 2, {
    name: "sources/odd",
    json: '{"kind":"fetch","url":"https://a.example/\\u0000","every":60000,"into":"~/x"}',
  });
  await edit(s, 2, "sources/odd", {
    json: '{"kind":"fetch","url":"https://a.example/\\ud800","every":60000,"into":"~/x"}',
  });
  await edit(s, 2, "sources/odd", null);
  await add(s, 2, {
    name: "sources/odd",
    json: '{"kind":"fetch","url":"https://a.example/\\u0000","every":60000,"into":"~/x"}',
  });
  await s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
  expect((await s.read(1, "members")).some((m) => m.key === 2)).toBe(false);
});
