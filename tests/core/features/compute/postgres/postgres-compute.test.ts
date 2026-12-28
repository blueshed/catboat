// Compute on PostgreSQL answers as on SQLite: one walk of members, their agents, formulas, credentials and sources, on
// each store, held to the same answers. Without `POSTGRES_URL` it runs on SQLite alone.
import { Database } from "bun:sqlite";
import { afterAll, afterEach, expect, spyOn, test } from "bun:test";
import { randomBytes } from "node:crypto";

import { SQL } from "bun";

import { app, database } from "../../../../../src/app/app.ts";
import { CELL_NAME, MAX_VALUE } from "../../../../../src/features/compute/cells/cells.ts";
import { type Net } from "../../../../../src/features/compute/sources/credentials/safe-fetch.ts";
import type { Timers } from "../../../../../src/features/compute/sources/timers.ts";
import type { UndoOptions } from "../../../../../src/features/history/undo/undo.ts";
import type { Catboat } from "../../../../../src/runtime/loop.ts";
import { sealer } from "../../../../../src/store/sqlite/who/seal.ts";
import type { SqliteDocStore } from "../../../../../src/store/store.ts";
import { until, untilMoved } from "../../../../until.ts";

const POSTGRES_URL = process.env.POSTGRES_URL;
const pgTest = POSTGRES_URL ? test : test.skip;
const sql = POSTGRES_URL ? new SQL(POSTGRES_URL) : (undefined as unknown as SQL);
const loadPg = () => import("../../../../../src/app/postgres/postgres.ts");

const schemas: string[] = [];
const fresh = () => {
  const schema = `cb_compute_${randomBytes(6).toString("hex")}`;
  schemas.push(schema);
  return schema;
};
const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});
afterAll(async () => {
  if (!POSTGRES_URL) return;
  for (const schema of schemas) await sql.unsafe(`drop schema if exists "${schema}" cascade`);
  await sql.close();
});

type Options = {
  sql?: { tables: string; lite: string; pg: string };
  timers?: Timers;
  net?: Net;
  secret?: string;
  undo?: true | UndoOptions;
  trail?: boolean;
};
type Cell = Record<"json" | "error" | "trouble" | "formula" | "type" | "at" | "with" | "by", string | null> & {
  shared: unknown;
  member: number;
};

type Thing = { kind: string; key: string; fields: Cell };
// an interface, as a type would name itself
// eslint-disable-next-line @typescript-eslint/no-empty-object-type
interface Walk extends ReturnType<typeof walker> {}

/** What a walk does and asks of a store: Alice is member 1, Brenda 2. */
const walker = (
  s: Catboat,
  /** The store's own SQL, as an app's would be: heard, though no write did it. */
  run: (text: string) => Promise<unknown>,
  rows: (text: string) => Promise<Record<string, unknown>[]>,
  again: (options?: Options) => Promise<Walk>,
) => {
  const write = async (who: number | string, cell: Record<string, unknown>): Promise<string> => {
    try {
      await s.write(who, cell as never);
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };
  const things = async (who: number | string, doc = "cells"): Promise<Thing[]> =>
    (await s.read(who, doc)) as unknown as Thing[];
  return {
    s,
    run,
    rows,
    /** The server stopped, and started again on the same store. */
    again,
    write,
    things,
    add: (who: number | string, fields: Record<string, unknown>) =>
      write(who, { doc: "cells", kind: "a-cell", fields: { shared: [], ...fields } }),
    edit: (who: number | string, key: string, fields: Record<string, unknown> | null) =>
      write(who, { doc: "cells", kind: "a-cell", key, fields }),
    credential: (who: number | string, key: string | null, said: object | null) =>
      write(who, { doc: "credentials", kind: "a-credential", key, fields: said }),
    /** A member's cells by name: each one's value, or its error. */
    cells: async (who: number | string, doc = "cells"): Promise<any> =>
      Object.fromEntries(
        (await things(who, doc)).map(({ key, fields }) => [
          key,
          fields.error ?? (fields.json === null ? undefined : JSON.parse(fields.json)),
        ]),
      ),
    cell: async (who: number | string, name: string, doc = "cells"): Promise<Cell | undefined> =>
      (await things(who, doc)).find((t) => t.key === name)?.fields,
  };
};

const BRENDA = `insert into member (name, inviter) values ('Brenda', 1)`;

async function lite(options: Options, db = database(":memory:"), first = true): Promise<Walk> {
  const { sql: own, timers, net, ...rest } = options;
  if (first && own) db.run(own.tables);
  const { s } = app(db, own?.lite ?? "", { root: "alice", compute: { timers, net }, ...rest });
  if (first) db.run(BRENDA);
  stops.push(() => s.drain());
  return walker(
    s,
    (text) => (s.store as SqliteDocStore).mutate((on) => void on.run(text)),
    async (text) => db.query<Record<string, unknown>, []>(text).all(),
    async (more) => {
      for (const stop of stops.splice(0)) await stop();
      // a connection is told one secret: another needs another, on the same store
      const next = more?.secret ? Database.deserialize(db.serialize()) : db;
      return lite({ ...options, ...more }, next, false);
    },
  );
}

async function postgres(options: Options, schema = fresh(), first = true): Promise<Walk> {
  const { postgresApp } = await loadPg();
  const { sql: own, timers, net, ...rest } = options;
  const { s, store, stop } = await postgresApp(sql, own?.pg ?? "", {
    schema,
    root: "alice",
    compute: { timers, net },
    ...rest,
  });
  const { reading } = await import("../../../../../src/store/postgres/transaction.ts");
  const { seal } = sealer(rest.secret ?? "");
  if (first) await store.mutate((tx) => tx.unsafe(BRENDA));
  stops.push(stop);
  return walker(
    s,
    // a link is sealed by the server, which alone has the key
    (text) => store.mutate((tx) => tx.unsafe(text.replace(/encrypt\('([^']*)'\)/, (_, link) => `'${seal(link)}'`))),
    (text) => reading(sql, schema)(async (tx) => [...((await tx.unsafe(text)) as Record<string, unknown>[])]),
    async (more) => {
      for (const end of stops.splice(0)) await end();
      return postgres({ ...options, ...more }, schema, false);
    },
  );
}

/** One walk, on SQLite and, where there is one, on PostgreSQL. */
function onBoth(name: string, walk: (start: (options?: Options) => Promise<Walk>) => Promise<void>) {
  test(`${name}, on SQLite`, () => walk((options = {}) => lite(options)));
  pgTest(`${name}, on PostgreSQL`, () => walk((options = {}) => postgres(options)));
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
const at = () => Promise.resolve([{ address: "93.184.215.14" }]);

onBoth("two members share a formula, and one's change reaches the other's in the same write", async (start) => {
  const { add, edit, cells, things } = await start();
  expect(await add(1, { name: "guests", json: "3", shared: ["*"] })).toBe("");
  expect(await add(2, { name: "seats", formula: "{/1/guests} * 2", shared: [1] })).toBe("");
  expect(await add(1, { name: "double", formula: "{/2/seats} * 2" })).toBe("");
  expect((await cells(1)).double).toBe(12);
  expect(await edit(1, "guests", { json: "5" })).toBe("");
  expect([(await cells(2)).seats, (await cells(1)).double]).toEqual([10, 20]);
  // what is shared is read as another's, and everyone's at once
  expect(await cells(2, "cells/1")).toEqual({ guests: 5 });
  expect((await things(1, "cells/*")).map((t) => [t.key, t.fields.member, t.fields.by, t.fields.json])).toEqual([
    ["/2/seats", 2, "Brenda", "10"],
  ]);
  // shared no more, what read it says so
  expect(await edit(1, "guests", { shared: [] })).toBe("");
  expect(await cells(2, "cells/1")).toEqual({});
  expect((await cells(2)).seats).not.toBe(10);
});

onBoth("everyone's cell of a name is gathered, and a path reads below a cell or into one", async (start) => {
  const { add, edit, cells } = await start();
  await add(1, { name: "guests", json: "3", shared: ["*"] });
  await add(2, { name: "guests", json: "4", shared: ["*"] });
  await add(1, { name: "all", formula: "{/*/guests}" });
  expect((await cells(1)).all).toEqual({ 1: 3, 2: 4 });
  await edit(2, "guests", { json: "6" });
  expect((await cells(1)).all).toEqual({ 1: 3, 2: 6 });
  await edit(2, "guests", { shared: [] });
  expect((await cells(1)).all).toEqual({ 1: 3 });
  await add(1, { name: "cart/milk", json: "2" });
  await add(1, { name: "cart/eggs", json: "3" });
  await add(1, { name: "cart/total", formula: "{./milk} + {./eggs}" });
  await add(1, { name: "box", json: JSON.stringify({ a: { b: 7 } }) });
  await add(1, { name: "sums/b", formula: "{../box/a/b} * 2" });
  await add(1, { name: "count", formula: "Object.keys({~/cart}).length" });
  await add(1, { name: "cart/jam", json: "1" });
  await edit(1, "box", { json: JSON.stringify({ a: { b: 8 } }) });
  const now = await cells(1);
  expect([now["cart/total"], now["sums/b"], now.count]).toEqual([5, 16, 4]);
});

onBoth("a cell is added, changed and taken away as its rules say, and refused in the same words", async (start) => {
  const { add, edit, cells, cell, write, run, rows } = await start();
  await run(`insert into catboat_link (token, member, label) values (encrypt('alices-agent'), 1, 'claude')`);
  const agent = `agent/${(await rows(`select id from catboat_link where label = 'claude'`))[0]!.id as number}`;
  const refusals = [
    await add(1, { json: "3" }),
    await add(1, { name: "a/../b", json: "3" }),
    await add(1, { name: "a*", json: "3" }),
    await add(1, { name: "a", json: "{" }),
    await add(1, { name: "a", json: 3 }),
    await add(1, { name: "a", formula: 3 }),
    await add(1, { name: "a", formula: "1 +" }),
    await add(1, { name: "a", json: "1", shared: "all" }),
    await add(1, { name: "a", json: "1", shared: ["1"] }),
    await add(1, { name: "a", json: "1", shared: null }),
    await add(1, { name: "a", json: JSON.stringify("x".repeat(MAX_VALUE + 1)) }),
    await add("compute/1", { name: "a", json: "1" }),
    await write(1, { doc: "cells/2", kind: "a-cell", fields: { name: "a", json: "1", shared: [] } }),
  ];
  expect(refusals).toEqual([
    "a cell needs a name",
    "a name is a path of words, as price or cart/total: no ~, *, { or }, and no part empty or a dot",
    "a name is a path of words, as price or cart/total: no ~, *, { or }, and no part empty or a dot",
    `json is the value as JSON text, as "3" or "\\"words\\""`,
    `json is the value as JSON text, as "3" or "\\"words\\""`,
    "formula is words, as {~/guests} * 2",
    expect.stringMatching(/^a: /),
    `shared is a list of members, or "*" for everyone`,
    `shared is a list of members, or "*" for everyone`,
    `shared is a list of members, or "*" for everyone`,
    "a value is at most 5 MiB, as JSON",
    "compute is a member's",
    "a cell is added to your own cells",
  ]);
  expect(await cells(1)).toEqual({});
  // its JSON is kept in the order it was written
  expect(await add(1, { name: "/kept/", json: '{ "b": "a  b",\n "a": [1, 2] }', shared: [2] })).toBe("");
  expect(await add(1, { name: "kept", json: "1" })).toBe("there is a cell called kept: change it");
  expect(await cell(1, "kept")).toMatchObject({ json: '{"b":"a  b","a":[1,2]}', shared: [2], with: "Brenda" });
  expect((await cell(1, "kept"))!.at).toBeString();
  // another's is read, and not theirs to write
  expect(await write(2, { doc: "cells/1", kind: "a-cell", key: "kept", fields: { json: "1" } })).toBe(
    "a cell is changed by its member, in their own cells",
  );
  expect(await write(2, { doc: "cells/1", kind: "a-cell", key: "kept", fields: null })).toBe(
    "a cell is removed by its member, from their own cells",
  );
  // a value made a formula keeps no time, and one that is not there is not made
  expect(await edit(1, "kept", { formula: "1 + 1" })).toBe("");
  expect(await cell(1, "kept")).toMatchObject({ json: "2", formula: "1 + 1", at: null });
  expect(await edit(1, "kept", { run: true })).toBe("run is asked of a source, a cell under sources/, and true");
  expect(await edit(1, "nowhere", { json: "1" })).not.toBe("");
  // an agent of theirs writes them as they do
  expect(await add(agent, { name: "by-agent", formula: "{~/kept} * 2" })).toBe("");
  expect((await cells(1))["by-agent"]).toBe(4);
  expect(await edit(1, "kept", null)).toBe("");
  expect(Object.keys(await cells(1))).toEqual(["by-agent"]);
});

onBoth("formulas that read each other round about say so, and one write may only do so much", async (start) => {
  const { add, edit, cells, rows, run } = await start();
  await add(1, { name: "x", json: "0" });
  await add(1, { name: "y", formula: "{~/x} + 1" });
  expect(await edit(1, "x", { formula: "{~/y} + 1" })).toBe("");
  expect(await rows(`select path, value, error from catboat_cell where path in ('x', 'y') order by path`)).toEqual([
    { path: "x", value: "0", error: "it reads itself, round about" },
    { path: "y", value: "1", error: "it reads itself, round about" },
  ]);
  expect(await edit(1, "x", { formula: "5" })).toBe("");
  expect([(await cells(1)).x, (await cells(1)).y]).toEqual([5, 6]);
  await add(1, { name: "🥛", json: JSON.stringify({ price: 2 }) });
  await add(1, { name: "milk", formula: "{~/🥛/price}" });
  await edit(1, "🥛", { json: JSON.stringify({ price: 3 }) });
  expect((await cells(1)).milk).toBe(3);
  // ten thousand formulas on one cell are more than a write does: it is refused, and nothing changes
  await add(1, { name: "base", json: "1" });
  await run(`insert into catboat_cell (member, path, formula)
    with recursive n(i) as (select 1 union all select i + 1 from n where i < 10001) select 1, 'f/' || i, '{~/base} + 1' from n`);
  await until(async () => (await edit(1, "base", { json: "2" })) === "that is more to work out than one write may do");
  expect((await cells(1)).base).toBe(1);
});

onBoth("a formula the app's own SQL changes is worked out, and one it breaks says why", async (start) => {
  const { add, edit, cells, run } = await start();
  await add(1, { name: "n", json: "1" });
  await add(1, { name: "f", formula: "{~/n} + 1" });
  await run(`update catboat_cell set value = '4' where member = 1 and path = 'n'`);
  await until(async () => (await cells(1)).f === 5);
  await run(`update catboat_cell set formula = '{~/n} +' where member = 1 and path = 'f'`);
  await until(async () => typeof (await cells(1)).f === "string");
  // nothing is left marked to refuse the writes after it
  expect(await add(1, { name: "m", json: "2" })).toBe("");
  expect(await edit(1, "f", { formula: "{~/m} * 3" })).toBe("");
  expect((await cells(1)).f).toBe(6);
});

onBoth("cells are there after a restart, and worked out again as they were", async (start) => {
  const first = await start();
  await first.add(1, { name: "guests", json: "3", shared: ["*"] });
  await first.add(2, { name: "seats", formula: "{/1/guests} * 2" });
  const { edit, cells } = await first.again();
  expect((await cells(2)).seats).toBe(6);
  expect(await edit(1, "guests", { json: "4" })).toBe("");
  expect((await cells(2)).seats).toBe(8);
});

onBoth("a member taken away takes their compute, and what was shared with them", async (start) => {
  const { add, rows, run, write } = await start();
  await add(1, { name: "x", json: "1", shared: [2, "*"] });
  await add(2, { name: "y", json: "1" });
  await run(`insert into catboat_compute_credential (who, name, host, value) values ('2', 'k', 'example.com', 'v')`);
  await run(`insert into catboat_post (member, source, asks) values (2, 'p', 'a hash')`);
  await run(`insert into catboat_credential_posts values (2, 'a', '2026-12-21T00:00:00Z', 5)`);
  expect(await write(1, { doc: "members", kind: "a-member", key: 2, fields: null })).toBe("");
  const [left] = await rows(`select member, path, shared from catboat_cell`);
  expect([left!.path, typeof left!.shared === "string" ? JSON.parse(left!.shared) : left!.shared]).toEqual([
    "x",
    ["*"],
  ]);
  for (const table of ["compute_credential", "post", "credential_posts"])
    expect(await rows(`select * from catboat_${table}`)).toEqual([]);
});

onBoth("why another's shared formula couldn't be worked out isn't said", async (start) => {
  const { add, cells, things } = await start();
  await add(1, { name: "born", json: '"not a time"' });
  await add(1, { name: "age", formula: "time({~/born})", shared: ["*"] });
  expect((await cells(1)).age).toContain("not a time");
  for (const doc of ["cells/1", "cells/*"])
    expect((await things(2, doc)).map((c) => c.fields.error)).toEqual(["it couldn't be worked out"]);
});

onBoth("where a source fails, what is worked out from it says it isn't up to date", async (start) => {
  const { timers, tick } = ticking();
  let answer: () => Response = () => Response.json({ wind: 12 });
  const { add, edit, cell, cells } = await start({
    timers,
    net: { lookup: at, fetch: () => Promise.resolve(answer()) },
  });
  const said = async (who: number, name: string, doc = "cells") => {
    const { json, error, trouble } = (await cell(who, name, doc))!;
    return [json, error, trouble];
  };
  const weather = { kind: "fetch", url: "https://a.example/", every: 60_000, into: "~/weather" };
  await add(1, { name: "sources/w", json: JSON.stringify(weather) });
  await until(async () => (await cells(1)).weather !== undefined);
  await add(1, { name: "wind", formula: "{~/weather}.wind", shared: ["*"] });
  await add(1, { name: "sail", formula: "{~/wind} < 15" });
  await add(2, { name: "theirs", formula: "{/1/wind} * 2" });
  answer = () => new Response("", { status: 500 });
  await untilMoved(
    () => tick(60_000),
    async () => (await said(1, "sail"))[2] !== null,
  );
  const began = "sources/w: a.example answered 500";
  expect([(await said(1, "sources/w"))[1], await said(1, "wind"), await said(1, "sail")]).toEqual([
    "a.example answered 500",
    ["12", null, began],
    ["true", null, began],
  ]);
  expect([await said(2, "theirs"), await said(2, "wind", "cells/1")]).toEqual([
    ["24", null, "/1/wind: it isn't up to date"],
    ["12", null, "it isn't up to date"],
  ]);
  answer = () => Response.json({ wind: 12 });
  await untilMoved(
    () => tick(60_000),
    async () => (await said(1, "sail"))[2] === null,
  );
  expect(await said(2, "theirs")).toEqual(["24", null, null]);
  // a source taken away takes what it said of its cell with it
  answer = () => new Response("", { status: 500 });
  await untilMoved(
    () => tick(60_000),
    async () => (await said(1, "sail"))[2] !== null,
  );
  expect(await edit(1, "sources/w", null)).toBe("");
  expect([(await said(1, "weather"))[2], (await said(1, "wind"))[2]]).toEqual([null, null]);
});

onBoth("a member's sources run from when the server starts, and stop with it", async (start) => {
  const { timers, tick } = ticking();
  const first = await start({ timers });
  await first.add(1, { name: "sources/tick", json: JSON.stringify({ kind: "cron", every: 1000, into: "~/now" }) });
  await first.add(1, { name: "sources/bad", json: JSON.stringify({ kind: "clock", into: "~/x" }) });
  await until(async () => (await first.cells(1)).now);
  await until(async () => (await first.cells(1))["sources/bad"] === 'kind is "cron", "bag", "fetch", "doc" or "post"');
  const { cells } = await first.again();
  const was = (await cells(1)).now;
  await untilMoved(
    () => tick(1000),
    async () => (await cells(1)).now !== was,
  );
  for (const stop of stops.splice(0)) await stop();
});

onBoth("a bag keeps what its from was, and a twentieth source is the last", async (start) => {
  const { add, edit, cells } = await start();
  await add(1, { name: "guests", json: "0" });
  await add(1, {
    name: "sources/seen",
    json: JSON.stringify({ kind: "bag", from: "~/guests", into: "~/seen", keep: 5 }),
  });
  await until(async () => (await cells(1)).seen);
  for (const n of [1, 2]) {
    await edit(1, "guests", { json: String(n) });
    await until(async () => (await cells(1)).seen.at(-1) === n);
  }
  expect((await cells(1)).seen).toEqual([0, 1, 2]);
  for (let i = 1; i < 20; i++) expect(await add(1, { name: `sources/m${i}`, json: "{}" })).toBe("");
  expect(await add(1, { name: "sources/aaa", json: "{}" })).toBe(
    "at most 20 sources run, and you have 20: take one away first",
  );
  expect(await add(1, { name: "sources/m1/note", json: "1" })).toBe("");
});

onBoth("a doc source reads the doc as an agent of its member may, again when what it reads changes", async (start) => {
  const { s, add, cells, write, run } = await start({
    sql: {
      tables: `create table note (id integer primary key, text text)`,
      lite: `create view doc_notes (who, doc, kind, key, fields) as
          select a.who, 'notes', 'a-note', n.id, json_object('text', n.text) from asks a, note n;`,
      pg: `create table if not exists note (id integer generated by default as identity primary key, text text);
        create view doc_notes (who, doc, kind, key, fields) as
          select a.who, 'notes'::text, 'a-note'::text, n.id, jsonb_build_object('text', n.text) from asks a cross join note n;`,
    },
  });
  await run(`insert into note (text) values ('milk')`);
  const reads: string[] = [];
  for (const way of ["read"] as const) {
    const was = s[way].bind(s) as (who: string | number, doc: string) => never;
    s[way] = (who: string | number, doc: string) => (
      doc === "notes" && String(who).startsWith("compute/") && reads.push(String(who)),
      was(who, doc)
    );
  }
  await add(1, { name: "sources/notes", json: JSON.stringify({ kind: "doc", doc: "notes", into: "~/notes" }) });
  await add(2, { name: "sources/who", json: JSON.stringify({ kind: "doc", doc: "members", into: "~/who" }) });
  await add(2, { name: "sources/none", json: JSON.stringify({ kind: "doc", doc: "nowhere", into: "~/none" }) });
  await until(async () => (await cells(1)).notes && (await cells(2)).who);
  await until(async () => (await cells(2))["sources/none"] === "no doc called nowhere");
  expect((await cells(1)).notes).toHaveLength(1);
  // writes to what it doesn't read are heard, and none reads it again
  for (const n of [1, 2, 3]) await add(1, { name: `n${n}`, json: String(n) });
  await Bun.sleep(50);
  expect(new Set(reads)).toEqual(new Set(["compute/1"]));
  const read = reads.length;
  await run(`insert into note (text) values ('eggs')`);
  await until(async () => (await cells(1)).notes.length === 2);
  expect(reads.length).toBe(read + 1);
  // a write through the doc is heard, and no cell holds a link
  expect(await write(1, { doc: "members", kind: "a-member", key: 1, fields: { name: "Alice" } })).toBe("");
  await until(async () => JSON.stringify((await cells(2)).who).includes("Alice"));
  expect(JSON.stringify((await cells(2)).who)).not.toMatch(/"alice"/);
});

onBoth("a credential given before a secret was said is sealed with it, and opens", async (start) => {
  const asked: Record<string, string>[] = [];
  const net: Net = {
    lookup: at,
    fetch: (_, { headers }) => (asked.push(headers), Promise.resolve(Response.json(1))),
  };
  const first = await start({ net });
  const given = { name: "mine", host: "finnhub.io", header: "X-Token", value: "test-not-a-real-key" };
  expect(await first.credential(1, null, given)).toBe("");
  const kept = async ({ rows }: Walk) =>
    (await rows(`select value from catboat_compute_credential`))[0]!.value as string;
  expect(await kept(first)).toBe("test-not-a-real-key");
  const then = await first.again({ secret: "a secret said later" });
  expect(await kept(then)).toStartWith("sealed.");
  expect(await then.credential(1, "mine", { check: "https://finnhub.io/me" })).toBe("");
  await until(() => asked.length > 0);
  expect(asked[0]!["X-Token"]).toBe("test-not-a-real-key");
});

onBoth(
  "a credential is kept sealed, taken to its host unseen, checked, and changed by its member alone",
  async (start) => {
    const asked: { url: string; headers: Record<string, string> }[] = [];
    let status = 200;
    const { add, cells, credential, run, rows, things, write } = await start({
      secret: "the store's secret",
      trail: true,
      undo: true,
      net: {
        lookup: at,
        fetch: (url, { headers: { Host, ...headers } }) => (
          asked.push({ url: url.href.replace(url.host, Host ?? url.host), headers }),
          Promise.resolve(Response.json({ c: 271.5 }, { status }))
        ),
      },
    });
    await run(`insert into catboat_link (token, member, label) values (encrypt('alices-agent'), 1, 'claude')`);
    const agent = `agent/${(await rows(`select id from catboat_link where label = 'claude'`))[0]!.id as number}`;
    const key = "test-not-a-real-key";
    const url = "https://finnhub.io/api/v1/quote";
    expect(await credential(1, null, { name: "finnhub", host: "finnhub.io", header: "X-Token", value: key })).toBe("");
    await add(1, {
      name: "sources/aapl",
      json: JSON.stringify({ kind: "fetch", url, every: 60_000, into: "~/aapl", credential: "finnhub" }),
    });
    await add(1, { name: "price", formula: "{~/aapl}.c" });
    await until(async () => (await cells(1)).price === 271.5);
    expect(asked[0]).toEqual({ url, headers: { "User-Agent": "catboat", "X-Token": key } });
    const told = {
      kind: "a-credential",
      key: "finnhub",
      fields: { host: "finnhub.io", header: "X-Token", query: null, posts: false, checked: null },
    };
    const kept = async (who: number | string) => (await things(who, "credentials")) as unknown[];
    expect([await kept(1), await kept(agent), await kept("compute/1"), await kept(2)]).toEqual([
      [told],
      [told],
      [],
      [],
    ]);
    const refusals = [
      await credential(1, null, { name: "bad name", host: "x.io", header: "h", value: "v" }),
      await credential(1, null, { name: "finnhub", host: "finnhub.io", header: "h", value: "v" }),
      await credential(1, "nowhere", { host: "x.io" }),
      await credential(1, null, { check: url }),
      await credential(1, "finnhub", { name: "nothing" }),
      await credential(1, "finnhub", { host: "elsewhere.example" }),
      await credential(agent, "finnhub", { header: "X-Other" }),
      await credential(agent, "finnhub", null),
      await credential("compute/1", null, { name: "x" }),
      await credential(99, null, { name: "x" }),
      await credential(1, "finnhub", { check: 5 }),
      await write(1, {
        doc: "credentials",
        kind: "a-credential",
        key: "finnhub",
        patch: [{ op: "replace", path: "/host", value: "elsewhere.example" }],
      }),
    ];
    expect(refusals).toEqual([
      "a credential's name is letters, digits, - or _",
      "there is a credential called finnhub: change it",
      "no credential called nowhere",
      "a check is asked of a credential kept, by its name",
      "a credential keeps its name: forget it, and give one by the other",
      "finnhub's value was given for finnhub.io: give it again for elsewhere.example",
      "a credential is given at your own page, never by an agent",
      "a credential is forgotten at your own page, never by an agent",
      "compute is a member's",
      "compute is a member's",
      "check is an address, as https://api.example.com/",
      "a credential is changed by its fields, not by a patch",
    ]);
    // the doc's own rules hold an agent too, written to the view as no write would be
    for (const text of [
      `update doc_credentials set fields = '{"host":"elsewhere.example"}' where who = '${agent}' and key = 'finnhub'`,
      `insert into doc_credentials (who, doc, kind, fields)
      values ('${agent}', 'credentials', 'a-credential', '{"name":"x","host":"x.io","header":"h","value":"v"}')`,
    ])
      await expect(run(text)).rejects.toThrow("a credential is given at your own page, never by an agent");
    const checked = async () =>
      until(async () => ((await kept(1)) as { fields: { checked: unknown } }[])[0]?.fields.checked);
    expect(await credential(agent, "finnhub", { check: url })).toBe("");
    expect(await checked()).toEqual({ said: "finnhub.io answered 200" });
    status = 401;
    expect(await credential(1, "finnhub", { check: "https://finnhub.io/" })).toBe("");
    expect(await checked()).toEqual({ said: "finnhub.io answered 401: it refused the credential", fails: true });
    // its value left out, the one given is kept
    expect(await credential(1, "finnhub", { header: null, query: "token", posts: true })).toBe("");
    expect(await kept(1)).toEqual([
      { ...told, fields: { host: "finnhub.io", header: null, query: "token", posts: true, checked: null } },
    ]);
    expect(await credential(1, "finnhub", null)).toBe("");
    expect(await kept(1)).toEqual([]);
    // nothing kept says it: not the trail, nor what undoes a write
    for (const table of ["catboat_undo", "catboat_trail", "catboat_cell", "catboat_compute_credential"])
      expect(JSON.stringify(await rows(`select * from ${table}`))).not.toContain(key);
    // nor does what undoes a write hold it sealed
    expect(await rows(`select * from catboat_undo where doc = 'credentials'`)).toEqual([]);
  },
);

onBoth(
  "a post is sent only with a credential that may post, once: not again by a restart, nor its entry changed",
  async (start) => {
    let answered = 0;
    const first = await start({
      net: { lookup: at, fetch: () => Promise.resolve(Response.json(`answer ${++answered}`)) },
    });
    const says = (w: Walk, why: string) => until(async () => (await w.cells(1))["sources/p"] === why, why);
    await first.add(1, { name: "ask", json: '"wind?"' });
    const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
    await first.add(1, { name: "sources/p", json: JSON.stringify(post) });
    await says(first, "no credential called a");
    await first.credential(1, null, { name: "a", host: "a.example", header: "X-Key", value: "test-not-a-real-key" });
    await says(first, "a may not post: say it may, in Credentials at your page");
    const kept = (w: Walk) => w.rows(`select credential, posts from catboat_credential_posts`);
    expect([await kept(first), answered]).toEqual([[], 0]);
    await first.credential(1, "a", { posts: true });
    await until(async () => (await first.cells(1)).answer === "answer 1");
    expect(await kept(first)).toEqual([{ credential: "a", posts: 1 }]);
    const second = await first.again();
    await second.edit(1, "sources/p", { json: JSON.stringify({ ...post, headers: { "x-a": "1" } }) });
    await second.edit(1, "sources/p", null);
    await second.add(1, { name: "sources/p", json: JSON.stringify(post) });
    await Bun.sleep(50);
    expect([await kept(second), answered]).toEqual([[{ credential: "a", posts: 1 }], 1]);
    // run, or asked something else, it is sent
    await second.edit(1, "sources/p", { run: true });
    await until(async () => (await second.cells(1)).answer === "answer 2");
    await second.edit(1, "ask", { json: '"rain?"' });
    await until(async () => (await second.cells(1)).answer === "answer 3");
    expect(await kept(second)).toEqual([{ credential: "a", posts: 3 }]);
  },
);

onBoth("what one account is answered isn't kept once another is given by its credential's name", async (start) => {
  const out: ((r: Response) => void)[] = [];
  const net = { lookup: at, fetch: () => new Promise<Response>((ok) => void out.push(ok)) };
  const { credential, add, cells, cell, rows } = await start({ net });
  await credential(1, null, { name: "a", host: "a.example", header: "X-Key", value: "one", posts: true });
  await add(1, { name: "ask", json: '"wind?"' });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
  await add(1, { name: "sources/p", json: JSON.stringify(post) });
  await until(() => out.length === 1);
  await credential(1, "a", { value: "another" });
  out[0]!(Response.json("the first account's"));
  const why = "it was changed before its answer came, so that was let go. Run it to ask again";
  await until(async () => (await cells(1))["sources/p"] === why);
  expect([await cell(1, "answer"), out.length, await rows(`select why from catboat_post`)]).toEqual([
    undefined,
    1,
    [{ why }],
  ]);
});

onBoth("a post never answered as its server stopped isn't sent again by a restart, which says so", async (start) => {
  const sent: string[] = [];
  const first = await start({
    net: { lookup: at, fetch: (_url, init) => (sent.push(String(init.body)), new Promise<Response>(() => {})) },
  });
  await first.credential(1, null, { name: "a", host: "a.example", header: "X-Key", value: "a-value", posts: true });
  await first.add(1, { name: "ask", json: '"wind?"' });
  const post = { kind: "post", url: "https://a.example/", from: "~/ask", into: "~/answer", credential: "a" };
  await first.add(1, { name: "sources/p", json: JSON.stringify(post) });
  await until(() => sent.length === 1);
  const second = await first.again();
  const why = "its answer never came: it may have been charged for. Run it to ask again";
  await until(async () => (await second.cells(1))["sources/p"] === why, why);
  await Bun.sleep(50);
  expect(sent).toEqual(['"wind?"']);
  await second.edit(1, "sources/p", { run: true });
  await until(() => sent.length === 2);
});

onBoth("a name is one to the doc's own rules where it is one to a source and a needs file", async (start) => {
  const { add, cells } = await start();
  const names = ["a", "max wind", "cart/total", "a / b", "é", "a.b", ".a", "...", "a\nb", "x-1_2", "a\t"];
  const not = [
    "",
    " ",
    ".",
    "..",
    "a/..",
    "./a",
    "a/./b",
    "a//b",
    "~a",
    "a*",
    "{a",
    "a}",
    " a",
    "a ",
    "/a",
    "a/",
    "a\0b",
    "a\0*",
  ];
  expect([names.filter((name) => !CELL_NAME.test(name)), not.filter((name) => CELL_NAME.test(name))]).toEqual([[], []]);
  for (const name of [...names, ...not]) await add(1, { name, json: "1" });
  // the doc takes what stands at the ends of a name away: each is kept as one that a source could say, or not at all
  expect(Object.keys(await cells(1)).toSorted()).toEqual(names.toSorted());
  // and is read by it from any root, a line in it broken or not
  await add(1, { name: "sum", formula: "{~/a\nb} + {/1/a\nb}" });
  await add(1, { name: "sources/been", json: '{"kind":"bag","from":"/1/a\\nb","into":"~/been","keep":2}' });
  await until(async () => (await cells(1)).been);
  expect(await cells(1)).toMatchObject({ sum: 2, been: [1] });
});

onBoth("a credential is written in credentials alone, and one written to another doc is none", async (start) => {
  const { credential, write, rows } = await start();
  const fields = { name: "a", host: "a.example", header: "X-Key", value: "a-value" };
  expect(await write(1, { doc: "credentials/x", kind: "a-credential", fields })).not.toBe("");
  expect(await rows(`select name from catboat_compute_credential`)).toEqual([]);
  expect(await credential(1, null, fields)).toBe("");
});

onBoth("what Undo shares again with a member since taken away is nobody else's", async (start) => {
  const { add, edit, write, things, rows, run } = await start({ undo: true });
  await add(1, { name: "plans", json: '"secret"', shared: [2] });
  await edit(1, "plans", { shared: [] });
  expect(await write(1, { doc: "members", kind: "a-member", key: 2, fields: null })).toBe("");
  expect(await write(1, { doc: "members", kind: "a-member", fields: { name: "Cara" } })).toBe("");
  const [cara] = await rows(`select id from member where name = 'Cara'`);
  expect(cara!.id).toBe(3);
  await write(1, { doc: "undo", kind: "the-undo", fields: { step: "undo" } });
  expect(await things(3, "cells/1")).toEqual([]);
  // nor is a number given again by SQL of the app's
  expect(await write(1, { doc: "members", kind: "a-member", key: 3, fields: null })).toBe("");
  await run(`insert into member (name, inviter) values ('Dan', 1)`);
  expect(await rows(`select id from member where name = 'Dan'`)).toEqual([{ id: 4 }]);
});

onBoth("a member's cells are undone and redone as they were", async (start) => {
  const { add, edit, cells, cell, write } = await start({ undo: true });
  const step = (who: number, which: "undo" | "redo") =>
    write(who, { doc: "undo", kind: "the-undo", fields: { step: which } });
  await add(1, { name: "guests", json: "3", shared: ["*"] });
  await add(2, { name: "guests", json: "1" });
  await edit(1, "guests", { json: "5" });
  await edit(2, "guests", null);
  expect([await step(1, "undo"), (await cells(1)).guests]).toEqual(["", 3]);
  expect([await step(1, "redo"), (await cells(1)).guests]).toEqual(["", 5]);
  expect([await step(1, "undo"), await step(1, "redo"), (await cells(1)).guests]).toEqual(["", "", 5]);
  await add(1, { name: "total", formula: "Object.values({/*/guests}).reduce((a, n) => a + n, 0)", type: "text/plain" });
  const total = await cell(1, "total");
  expect([await edit(1, "total", null), await edit(1, "guests", null)]).toEqual(["", ""]);
  expect([await step(1, "undo"), await step(1, "undo")]).toEqual(["", ""]);
  expect(await cells(1)).toEqual({ guests: 5, total: 5 });
  expect(await cell(1, "total")).toEqual({ ...total!, at: null });
  expect([await step(1, "redo"), await step(1, "redo"), await cells(1)]).toEqual(["", "", {}]);
  await add(1, { name: "seats", json: "42" });
  expect([await edit(1, "seats", { formula: "1 + 1" }), (await cells(1)).seats]).toEqual(["", 2]);
  expect([await step(1, "undo"), (await cells(1)).seats, (await cell(1, "seats"))!.formula]).toEqual(["", 42, null]);
  expect([await step(1, "redo"), (await cells(1)).seats, (await cell(1, "seats"))!.formula]).toEqual(["", 2, "1 + 1"]);
  // what a formula gives changes with what it reads, and the value it was made is still redone
  await add(2, { name: "guests", json: "1", shared: ["*"] });
  expect(await edit(1, "seats", { formula: "{/2/guests} + 1" })).toBe("");
  expect(await edit(1, "seats", { formula: null, json: "99" })).toBe("");
  expect([await step(1, "undo"), (await cells(1)).seats]).toEqual(["", 2]);
  await edit(2, "guests", { json: "10" });
  expect([(await cells(1)).seats, await step(1, "redo"), (await cells(1)).seats]).toEqual([11, "", 99]);
});

/** Two servers on one store, each with its own clock and net, as `who` they are said by. */
async function two(options: (n: number) => Options) {
  const { postgresApp } = await loadPg();
  const schema = fresh();
  const servers = [];
  for (const n of [0, 1]) {
    const { timers, net, ...rest } = options(n);
    const at = await postgresApp(sql, "", { schema, root: "alice", compute: { timers, net }, ...rest });
    if (!n) await at.store.mutate((tx) => tx.unsafe(BRENDA));
    let stopped: Promise<unknown> | undefined;
    const stop = () => (stopped ??= Promise.resolve(at.stop()));
    stops.push(stop);
    const { add, edit, credential, cells, cell } = walker(
      at.s,
      () => Promise.resolve(),
      () => Promise.resolve([]),
      () => Promise.reject(new Error("none")),
    );
    servers.push({ ...at, stop, add, edit, credential, cells, cell });
  }
  return { a: servers[0]!, b: servers[1]!, schema };
}

pgTest("two servers work out each other's cells, however their writes fall together", async () => {
  const { a, b } = await two(() => ({}));
  expect(await a.add(1, { name: "guests", json: "3", shared: ["*"] })).toBe("");
  expect(await b.add(2, { name: "seats", formula: "{/1/guests} * 2", shared: ["*"] })).toBe("");
  expect(await a.edit(1, "guests", { json: "4" })).toBe("");
  expect((await b.cells(2)).seats).toBe(8);
  // taken away on one, it is gone on the other
  expect(await a.edit(1, "guests", null)).toBe("");
  expect(await b.add(1, { name: "guests", json: "1", shared: ["*"] })).toBe("");
  expect((await a.cells(2)).seats).toBe(2);
  // each writes the same cells at once: every sum is of what is there
  await a.add(1, { name: "sum", formula: "Object.values({~/n}).reduce((t, n) => t + n, 0)" });
  const all = await Promise.all(
    Array.from({ length: 24 }, (_, i) => (i % 2 ? a : b).add(1, { name: `n/${i}`, json: String(i) })),
  );
  expect(all).toEqual(Array(24).fill(""));
  expect([(await a.cells(1)).sum, (await b.cells(1)).sum]).toEqual([276, 276]);
  expect(await b.edit(1, "n/3", null)).toBe("");
  expect((await a.cells(1)).sum).toBe(273);
});

pgTest(
  "a server goes on beside one of a later version, which keeps the changes to more tables than it knows",
  async () => {
    const { a, b, schema } = await two(() => ({}));
    await sql.unsafe(
      `insert into "${schema}".catboat_compute_log (tbl, owner, name) values ('catboat_later', '1', '')`,
    );
    await a.s.write(1, { doc: "cells", kind: "a-cell", fields: { name: "a", json: "1", shared: [] } });
    await b.s.write(1, { doc: "cells", kind: "a-cell", fields: { name: "b", formula: "{~/a} + 1", shared: [] } });
    const its = async () => (await a.s.read(1, "cells")).map((t) => [t.key, (t.fields as { json: string }).json]);
    await until(async () => (await its()).length === 2);
    expect(await its()).toEqual([
      ["a", "1"],
      ["b", "2"],
    ]);
  },
);

pgTest("a bag keeps each value its from was, whichever server wrote it, and while none ran the sources", async () => {
  const { a, b, schema } = await two(() => ({}));
  const bag = (from: string, into: string) => JSON.stringify({ kind: "bag", from, into, keep: 50 });
  const seen = async (n: number, name = "seen") => {
    await until(async () => (await b.cells(1))[name]?.length >= n, `${name} holds ${n}`);
    return (await b.cells(1))[name];
  };
  await a.add(1, { name: "trip/guests", json: "0" });
  await a.add(1, { name: "sources/seen", json: bag("~/trip/guests", "~/seen") });
  // what a formula works out, and another member's, below what is named
  await a.add(1, { name: "twice", formula: "{~/trip/guests} * 2" });
  await a.add(1, { name: "sources/twice", json: bag("~/twice", "~/twices") });
  await a.add(2, { name: "boat/crew", json: "1", shared: ["*"] });
  await a.add(1, { name: "sources/boats", json: bag("/2/boat", "~/boats") });
  expect(await seen(1)).toEqual([0]);
  const upTo = (n: number, from = 0) => Array.from({ length: n - from + 1 }, (_, i) => i + from);
  // written on the one that doesn't run them, one straight after another
  for (const n of upTo(12, 1)) await b.edit(1, "trip/guests", { json: String(n) });
  expect([await seen(13), await seen(13, "twices")]).toEqual([upTo(12), upTo(12).map((n) => n * 2)]);
  await b.edit(2, "boat/crew", { json: "2" });
  await b.edit(2, "boat/crew", null);
  await b.add(2, { name: "boat/crew", json: "3", shared: ["*"] });
  expect(await seen(3, "boats")).toEqual([{ crew: 1 }, { crew: 2 }, { crew: 3 }]);
  // one that has gone, and hasn't said so: what is written before another has them is kept for it
  await sql.unsafe(`update "${schema}".catboat_compute_lead set instance = 'gone', until = until + 60000`);
  for (const n of upTo(20, 13)) await b.edit(1, "trip/guests", { json: String(n) });
  expect(await b.edit(1, "trip/guests", { json: "20" })).toBe("nothing changed");
  await b.store.mutate((tx) => tx`update catboat_compute_lead set until = 0`);
  expect(await seen(21)).toEqual(upTo(20));
  expect(await seen(21, "twices")).toEqual(upTo(20).map((n) => n * 2));
  await until(
    async () => !((await sql.unsafe(`select 1 from "${schema}".catboat_bag_due`)) as unknown[]).length,
    "each has kept what was due",
  );
  // one that can't run is due no more than a cell may hold, and one changed is due nothing of what it was
  await b.add(1, { name: "sources/spare", json: bag("~/trip/guests", "~/seen") });
  const due = async () =>
    ((await sql.unsafe(`select due from "${schema}".catboat_bag_due where source = 'spare'`)) as { due: string }[])[0]
      ?.due;
  for (const letter of ["a", "b", "c"])
    await b.edit(1, "trip/guests", { json: JSON.stringify(letter.repeat(0.6 * MAX_VALUE)) });
  expect((JSON.parse((await due())!) as unknown[]).length).toBe(1);
  await b.edit(1, "sources/spare", { json: bag("~/twice", "~/seen") });
  expect(await due()).toBeUndefined();
  // one that reads what another hasn't shared is due that there is nothing there once, however often that changes
  await b.edit(1, "sources/spare", { json: bag("/2/hold", "~/seen") });
  await b.add(2, { name: "hold/fish", json: "1" });
  for (const n of ["2", "3"]) await b.edit(2, "hold/fish", { json: n });
  expect((JSON.parse((await due())!) as unknown[]).length).toBe(1);
});

pgTest("one server runs the members' sources, and the other takes them up as it stops", async () => {
  const asked: number[] = [];
  const clocks = [ticking(), ticking()];
  const { a, b } = await two((n) => ({
    timers: clocks[n]!.timers,
    net: { lookup: at, fetch: () => (asked.push(n), Promise.resolve(Response.json(asked.length))) },
  }));
  const rate = JSON.stringify({ kind: "fetch", url: "https://q.example/", every: 60_000, into: "~/rate" });
  // written on the one that doesn't run them, it is run by the one that does
  expect(await b.add(1, { name: "sources/rate", json: rate })).toBe("");
  await until(async () => (await b.cells(1)).rate === 1);
  expect(asked).toEqual([0]);
  clocks[1]!.tick(60_000);
  await Bun.sleep(30);
  expect(asked).toEqual([0]);
  await a.stop();
  // it waits out what was left of the first's wait
  await until(
    async () =>
      (
        await sql.unsafe(
          `select 1 from "${b.store.schema}".catboat_compute_lead where instance = '${b.store.instance}'`,
        )
      ).length,
  );
  await Bun.sleep(30);
  expect(asked).toEqual([0]);
  await untilMoved(
    () => clocks[1]!.tick(60_000),
    () => asked.length === 2,
  );
  await until(async () => (await b.cells(1)).rate === 2);
  expect(asked).toEqual([0, 1]);
});

pgTest("a server keeps its turn at the sources, and one that couldn't ask for it asks again", async () => {
  const { timers, tick } = ticking();
  const { a, schema } = await two((n) => (n ? {} : { timers }));
  const lead = async () =>
    (
      (await sql.unsafe(`select instance, until::float8 until from "${schema}".catboat_compute_lead`)) as {
        instance: string;
        until: number;
      }[]
    )[0]!;
  const first = await lead();
  expect(first.instance).toBe(a.store.instance);
  const turn = () => tick(20_000);
  await untilMoved(turn, async () => (await lead()).until > first.until, "it says so again");
  const failed = spyOn(console, "error").mockImplementation(() => {});
  try {
    await sql.unsafe(`alter table "${schema}".catboat_compute_lead rename to away`);
    await untilMoved(turn, () => failed.mock.calls.length, "it couldn't");
    expect(failed.mock.calls[0]![0]).toBe("asking to run the members' sources failed, to be tried again:");
    await sql.unsafe(`alter table "${schema}".away rename to catboat_compute_lead`);
  } finally {
    failed.mockRestore();
  }
  const { until: before } = await lead();
  await untilMoved(turn, async () => (await lead()).until > before, "it could");
  expect((await lead()).instance).toBe(a.store.instance);
});

pgTest("what was written while a server heard nothing is run as it hears again", async () => {
  const asked: string[] = [];
  const { a, b, schema } = await two(() => ({
    net: { lookup: at, fetch: (url) => (asked.push(String(url)), Promise.resolve(Response.json(1))) },
  }));
  const deaf = () =>
    sql`select pg_terminate_backend(pid) from pg_stat_activity
      where pid <> pg_backend_pid() and query ilike ${`%${a.store.channel}%`}`;
  const source = (name: string) =>
    b.add(1, {
      name: `sources/${name}`,
      json: JSON.stringify({ kind: "fetch", url: `https://${name}.example/`, every: 60_000, into: `~/${name}` }),
    });
  await deaf();
  expect(await source("one")).toBe("");
  await until(async () => (await b.cells(1)).one === 1, "the first is run");
  // one that hears, and can't read what it heard of, reads it with what it hears next
  const failed = spyOn(console, "error").mockImplementation(() => {});
  try {
    await sql.unsafe(`alter table "${schema}".catboat_compute_log rename to away`);
    await deaf();
    await until(
      () => failed.mock.calls.some(([said]) => said === "reading what compute keeps failed, to be tried again:"),
      "it couldn't be read",
    );
    await sql.unsafe(`alter table "${schema}".away rename to catboat_compute_log`);
  } finally {
    failed.mockRestore();
  }
  expect(await source("two")).toBe("");
  await until(async () => (await b.cells(1)).two === 1, "the second is run");
  expect(asked).toHaveLength(2);
});

pgTest("a change the app's own SQL made that couldn't be worked out is worked out by the next write", async () => {
  const { s, add, cells, run } = await postgres({});
  await add(1, { name: "n", json: "1" });
  await add(1, { name: "f", formula: "{~/n} + 1" });
  await run(`create function refuse() returns trigger language plpgsql as $$ begin raise exception 'not now'; end $$;
    create trigger refuse before update on catboat_cell for each row when (old.path = 'f') execute function refuse()`);
  const failed = spyOn(console, "error").mockImplementation(() => {});
  try {
    await run(`update catboat_cell set value = '4' where member = 1 and path = 'n'`);
    await until(
      () => failed.mock.calls.some(([said]) => said === "working out what the app's SQL changed failed:"),
      "it couldn't be worked out",
    );
  } finally {
    failed.mockRestore();
  }
  expect((await cells(1)).f).toBe(2);
  await run(`drop trigger refuse on catboat_cell`);
  expect(
    await s.write(1, { doc: "cells", kind: "a-cell", fields: { name: "m", json: "1", shared: [] } }),
  ).toBeDefined();
  expect((await cells(1)).f).toBe(5);
});

pgTest("a server that takes up the sources has all that was committed, heard of or not", async () => {
  const asked: number[] = [];
  const clocks = [ticking(), ticking()];
  const { a, b, schema } = await two((n) => ({
    timers: clocks[n]!.timers,
    net: { lookup: at, fetch: () => (asked.push(n), Promise.resolve(Response.json(1))) },
  }));
  // written, and no server told of it
  const unheard = (text: string) =>
    sql.begin(async (tx) => {
      await tx.unsafe(`set local search_path to "${schema}"; set local catboat.in_write = '1'`);
      await tx.unsafe(text);
    });
  const rate = JSON.stringify({ kind: "fetch", url: "https://q.example/", every: 60_000, into: "~/rate" });
  await unheard(`insert into catboat_cell (member, path, value) values (1, 'sources/rate', '${rate}')`);
  await unheard(`update catboat_compute_lead set until = 0`);
  clocks[1]!.tick(20_000);
  await until(() => asked.length, "the second runs what it hadn't heard of");
  expect(asked).toEqual([1]);
  // the first, told at its next turn that another has them, takes them again as soon as they are let go
  clocks[0]!.tick(20_000);
  await Bun.sleep(30);
  const lead = async () =>
    ((await sql.unsafe(`select instance from "${schema}".catboat_compute_lead`)) as { instance: string }[])[0]
      ?.instance;
  expect(await lead()).toBe(b.store.instance);
  await a.store.mutate((tx) => tx`update catboat_compute_lead set until = 0`);
  await until(async () => (await lead()) === a.store.instance, "the first has them again");
});

pgTest("a server that takes up the sources works out first what the app's SQL changed", async () => {
  const posted: string[] = [];
  const clocks = [ticking(), ticking()];
  const { a, b, schema } = await two((n) => ({
    timers: clocks[n]!.timers,
    net: {
      lookup: at,
      fetch: (_, init) => (n && posted.push(init.body as string), Promise.resolve(Response.json("done"))),
    },
  }));
  expect(
    await a.credential(1, null, { name: "k", host: "a.example", header: "X-K", value: "test-not-a-real-key" }),
  ).toBe("");
  expect(await a.credential(1, "k", { posts: true })).toBe("");
  expect(await a.add(1, { name: "x", json: "1" })).toBe("");
  expect(await a.add(1, { name: "ask", formula: "{~/x} * 10" })).toBe("");
  // changed by the app's own SQL, and the server that was to work it out ended first; nobody is told
  const post = JSON.stringify({
    kind: "post",
    url: "https://a.example/",
    from: "~/ask",
    into: "~/answer",
    credential: "k",
  });
  await sql.begin(async (tx) => {
    await tx.unsafe(`set local search_path to "${schema}"; set local catboat.in_write = '1'`);
    await tx.unsafe(`insert into catboat_cell (member, path, value) values (1, 'sources/post', '${post}')`);
    await tx.unsafe(`update catboat_cell set value = '2' where member = 1 and path = 'x'`);
    await tx.unsafe(`update catboat_compute_lead set until = 0`);
  });
  clocks[1]!.tick(20_000);
  await until(() => posted.length, "the second posts it");
  await until(async () => (await b.cells(1)).ask === 20, "it is worked out");
  await Bun.sleep(50);
  expect(posted).toEqual(["20"]);
});

pgTest("an app whose SQL quotes in dollars has compute, unless a doc of its own is one compute has", async () => {
  const { postgresApp } = await loadPg();
  const quoting = `create or replace function said() returns text language sql as $$ select $w$don't [say$w$ $$;`;
  const start = (own: string) =>
    postgresApp(sql, own, { schema: fresh(), root: "alice", compute: true, assemblies: true });
  const { compute, stop } = await start(quoting);
  stops.push(stop);
  expect(compute).toBe(true);
  const warn = spyOn(console, "warn").mockImplementation(() => {});
  const beside = await start(`${quoting} create view doc_cells (who, doc, kind, key, fields) as
    select a.who, 'cells', 'a-note', 1, jsonb_build_object('text', said()) from asks a;`);
  stops.push(beside.stop);
  expect([beside.compute, warn.mock.calls.length]).toEqual([false, 1]);
  warn.mockRestore();
});

pgTest("a server stopped as it takes up the sources begins none", async () => {
  const asked: number[] = [];
  const clocks = [ticking(), ticking()];
  const { b, schema } = await two((n) => ({
    timers: clocks[n]!.timers,
    net: { lookup: at, fetch: () => (asked.push(n), Promise.resolve(Response.json(1))) },
  }));
  const rate = JSON.stringify({ kind: "fetch", url: "https://q.example/", every: 60_000, into: "~/rate" });
  await sql.begin(async (tx) => {
    await tx.unsafe(`set local search_path to "${schema}"; set local catboat.in_write = '1'`);
    await tx.unsafe(`insert into catboat_cell (member, path, value) values (1, 'sources/rate', '${rate}')`);
    await tx.unsafe(`update catboat_compute_lead set until = 0`);
  });
  // what it would catch up with is kept from it, until it has been told to stop
  const [held, freed] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
  const kept = sql.begin(async (tx) => {
    await tx.unsafe(`lock table "${schema}".catboat_compute_log in access exclusive mode`);
    held.resolve();
    await freed.promise;
  });
  await held.promise;
  clocks[1]!.tick(20_000);
  await until(
    async () =>
      (
        (await sql.unsafe(
          `select 1 from "${schema}".catboat_compute_lead where instance = '${b.store.instance}'`,
        )) as unknown[]
      ).length,
    "the second has them",
  );
  const stopping = b.stop();
  freed.resolve();
  await Promise.all([kept, stopping]);
  await Bun.sleep(50);
  expect(asked).toEqual([]);
});

pgTest("a server whose turn at the sources has passed sets nothing, and asks nothing", async () => {
  const answers: ((r: Response) => void)[] = [];
  const clocks = [ticking(), ticking()];
  const { a, schema } = await two((n) => ({
    timers: clocks[n]!.timers,
    net: { lookup: at, fetch: () => new Promise((answer) => answers.push(answer)) },
  }));
  const rate = JSON.stringify({ kind: "fetch", url: "https://q.example/", every: 60_000, into: "~/rate" });
  await a.add(1, { name: "sources/rate", json: rate });
  await until(() => answers.length);
  // another has them by the time it is answered
  await sql.unsafe(`update "${schema}".catboat_compute_lead set instance = 'another'`);
  answers[0]!(Response.json(1));
  await Bun.sleep(50);
  expect((await a.cells(1)).rate).toBeUndefined();
  clocks[0]!.tick(60_000);
  await Bun.sleep(50);
  expect(answers).toHaveLength(1);
});

pgTest(
  "on PostgreSQL, a formula reading an answer never yet had clears its trouble when its source moves or goes",
  async () => {
    const { timers } = ticking();
    const { a } = await two(() => ({
      timers,
      net: { lookup: at, fetch: () => Promise.resolve(new Response("bad", { status: 500 })) },
    }));
    const troubleOf = async (key: string) =>
      ((await a.s.read(1, "cells")).find((c) => c.key === key)?.fields as { trouble?: string | null } | undefined)
        ?.trouble ?? null;
    await a.add(1, { name: "f", formula: '{~/rate} ?? "ok"' });
    const rate = { kind: "fetch", url: "https://q.example/", every: 60_000, into: "~/rate" };
    await a.add(1, { name: "sources/rate", json: JSON.stringify(rate) });
    await until(async () => (await troubleOf("f"))?.includes("500"), "failed");
    await a.s.write(1, {
      doc: "cells",
      kind: "a-cell",
      key: "sources/rate",
      fields: { json: JSON.stringify({ ...rate, into: "~/other" }) },
    });
    await until(async () => (await troubleOf("f")) === null, "cleared");
    // a source with \u0000 or a lone surrogate can still be edited, removed, and its member taken away on PostgreSQL
    await a.add(2, {
      name: "sources/odd",
      json: '{"kind":"fetch","url":"https://q.example/\\u0000","every":60000,"into":"~/x"}',
    });
    await a.s.write(2, {
      doc: "cells",
      kind: "a-cell",
      key: "sources/odd",
      fields: { json: '{"kind":"fetch","url":"https://q.example/\\ud800","every":60000,"into":"~/x"}' },
    });
    await a.s.write(2, { doc: "cells", kind: "a-cell", key: "sources/odd", fields: null });
    await a.add(2, {
      name: "sources/odd",
      json: '{"kind":"fetch","url":"https://q.example/\\u0000","every":60000,"into":"~/x"}',
    });
    await a.s.write(1, { doc: "members", kind: "a-member", key: 2, fields: null });
    expect((await a.s.read(1, "members")).some((m) => m.key === 2)).toBe(false);
  },
);

pgTest("a copy of the cells that can't be brought up to date is closed, and hears no more", async () => {
  const { attachComputePg } = await import("../../../../../src/features/compute/postgres/compute.ts");
  let isWatched = false;
  const store = {
    schema: "public",
    sql: { begin: () => Promise.reject(new Error("no connection")) },
    watch() {
      isWatched = true;
      return () => (isWatched = false);
    },
  };
  await expect(attachComputePg({} as never, store as never, "")).rejects.toThrow("no connection");
  expect(isWatched).toBe(false);
});
