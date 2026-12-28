// What an assembly needs of each member's compute (`src/features/compute/needs/needs.ts`): a needs file held to what a member's own writes
// are held to, an assembly whose needs can't be set up failing its trial by their name, one whose can made live with
// them, and a store from before needs brought forward to let one be said.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { assemblies } from "catboat/assemblies";
import { members } from "catboat/members";

import { MAX_VALUE } from "../../../../src/features/compute/cells/cells.ts";
import { checkNeeds } from "../../../../src/features/compute/needs/check-needs.ts";
import { readNeeds } from "../../../../src/features/compute/needs/needs.ts";
import { needsToSetUp } from "../../../../src/features/compute/needs/preview-needs.ts";
import { tryFormulas } from "../../../../src/features/compute/needs/try-formulas.ts";
import { approve, assembly, edit, makeAssemblyStore } from "../assemblies-harness.ts";

const WEATHER = { kind: "fetch", url: "https://api.example.com/wind", every: 600_000, into: "~/harbour/weather" };
const HARBOUR = {
  cells: {
    "harbour/max_wind": { json: 18, shared: ["*"], type: "application/json; shows=number" },
    "harbour/wind": { formula: "{./weather}?.current?.wind_speed_10m" },
    "harbour/notes": { json: "", optional: true },
    "sources/harbour-weather": { json: { ...WEATHER, credential: "weather" } },
  },
  credentials: {
    weather: { host: "api.example.com", query: "key" },
    spare: { host: "x.example.com", header: "X-Key", optional: true },
  },
};
/** Why a needs file can't be, as its trial says it. */
const why = (said: unknown) => {
  try {
    readNeeds(typeof said === "string" ? said : JSON.stringify(said));
    return "";
  } catch (e) {
    return (e as Error).message;
  }
};

test("a needs file says cells, sources and credentials, each held to what a member's own write of it is", () => {
  expect(readNeeds(JSON.stringify(HARBOUR))).toEqual(HARBOUR);
  expect(readNeeds("{}")).toEqual({ cells: {}, credentials: {} });
  const cell = (need: unknown, name = "harbour/x") => why({ cells: { [name]: need } });
  const credential = (need: unknown, name = "weather") => why({ credentials: { [name]: need } });
  const source = (entry: object) => cell({ json: entry }, "sources/s");
  expect(why("{ nope")).toStartWith("it isn't JSON: ");
  for (const shape of [[], { cells: [] }, { cells: {}, more: 1 }])
    expect(why(shape)).toBe('needs are { "cells": { … }, "credentials": { … } }');
  expect(credential("api.example.com")).toBe("weather: a credential is { host, header or query }");
  expect(credential({ host: "api.example.com", query: "key", value: "sekrit" })).toBe(
    "weather: a credential's value is each member's own, given at their page",
  );
  expect(credential({ host: "api.example.com", query: "key", path: "/" })).toBe(
    "weather: a credential is { host, header or query, posts?, optional? }",
  );
  expect(credential({ host: "api.example.com", query: "key", posts: 1 })).toBe(
    "weather: posts is true or false: whether it is to post",
  );
  expect(credential({ host: "api.example.com", query: "key", optional: "yes" })).toBe(
    "weather: optional is true or false",
  );
  expect(credential({ host: "api.example.com" })).toBe("weather: a credential goes in a header or a query");
  expect(credential({ host: "api.example.com", query: "key" }, "two words")).toBe(
    "two words: a credential's name is letters, digits, - or _",
  );
  for (const name of ["~/x", "a//b", "a/./b", "../a", " a", "a/{b}"])
    expect(cell({ json: 1 }, name)).toBe(
      `${name}: a name is a path of words, as price or cart/total: no ~, *, { or }, and no part empty or a dot`,
    );
  expect(cell(1)).toBe("harbour/x: a cell is { json or formula, type?, shared?, optional? }");
  expect(cell({ json: 1, at: "now" })).toBe("harbour/x: a cell is { json or formula, type?, shared?, optional? }");
  expect(cell({ json: 1, formula: "1" })).toBe("harbour/x: a cell is a value (json) or a formula");
  expect(cell({ type: "text/plain" })).toBe("harbour/x: a cell is a value (json) or a formula");
  expect(cell({ formula: 2 })).toBe("harbour/x: formula is words, as {~/guests} * 2");
  expect(cell({ formula: "process.exit(" })).toStartWith("harbour/x: its formula: ");
  // a formula reads the member's own cells as theirs, as one they write does
  for (const formula of ["{~/guests} * 2", "((cost, rate) => cost * rate)({~/cost}, {~/rate})"])
    expect(readNeeds(JSON.stringify({ cells: { total: { formula } } })).cells.total).toEqual({ formula });
  expect(cell({ json: "x".repeat(MAX_VALUE) })).toBe("harbour/x: a value is at most 5 MiB, as JSON");
  expect(cell({ json: 1, type: "" })).toBe("harbour/x: type is a media type, as text/plain");
  for (const shared of [[2], ["*", "*"], "*"])
    expect(cell({ json: 1, shared })).toBe(
      'harbour/x: shared is ["*"], everyone, or left out: a member is numbered by the store they are in',
    );
  expect(cell({ json: 1, optional: 1 })).toBe("harbour/x: optional is true or false");
  // a cell's need and a credential's are kept apart: no cell is named where a credential is said
  expect(cell({ json: 1 }, "credentials/weather")).toBe(
    "credentials/weather: a cell isn't named under credentials/: a credential is said under credentials",
  );
  // a source is held to what a member's own source is, and fetches only with a credential the assembly needs
  expect(cell({ formula: "1" }, "sources/s")).toBe("sources/s: a source is a value, as { kind, …, into }");
  expect(source({ kind: "fetch", url: "https://a.example.com", every: 1, into: "~/w" })).toBe(
    "sources/s: every is milliseconds, 1000 (a second) to 86400000 (a day)",
  );
  expect(cell({ json: WEATHER }, "sources/a/b")).toBe("sources/a/b: a source is sources/<id>: its id is one word");
  expect(source({ kind: "cron", at: "0 0 31 2 *", into: "~/w" })).toBe("sources/s: the schedule never comes");
  expect(source({ kind: "doc", doc: "cells/2", into: "~/w" })).toBe(
    "sources/s: a doc source reads a doc of the app's: a formula reads cells",
  );
  expect(source({ kind: "fetch", url: "not-a-url", every: 60_000, into: "~/w" })).toBe(
    "sources/s: url is an http or https address",
  );
  expect(source({ ...WEATHER, credential: "weather" })).toBe(
    "sources/s: it fetches with weather, which isn't needed: say it under credentials",
  );
  expect(source({ kind: "post", url: "https://a.example/", from: "~/ask", into: "~/w", credential: "anthropic" })).toBe(
    "sources/s: it posts with anthropic, which isn't needed: say it under credentials",
  );
  // one needed goes only where it is sent: to its host, over https, as the server sends it
  const sent = (url: string) =>
    why({
      cells: { "sources/s": { json: { ...WEATHER, url, credential: "weather" } } },
      credentials: HARBOUR.credentials,
    });
  for (const url of ["http://api.example.com/wind", "https://elsewhere.example/wind"])
    expect(sent(url)).toBe("sources/s: it fetches with weather, which goes only to https://api.example.com");
  expect(sent("https://api.example.com:8443/wind")).toBe("");
  // one that posts says so of its credential, for each member to let it
  const posts = (more: object) =>
    why({
      cells: { "sources/s": { json: { kind: "post", url: WEATHER.url, from: "~/a", into: "~/b", credential: "w" } } },
      credentials: { w: { host: "api.example.com", query: "key", ...more } },
    });
  expect(posts({})).toBe('sources/s: it posts with w: say so there, "posts": true, for each member to let it');
  expect(posts({ posts: true })).toBe("");
});

test("the sources that every needs file says are ones a member can run together", () => {
  const ticks = (from: number, to: number, more = {}) =>
    Object.fromEntries(
      Array.from({ length: to - from }, (_, i) => [
        `sources/s${from + i}`,
        { json: { kind: "cron", every: 60_000, into: `~/t${from + i}` }, ...more },
      ]),
    );
  const file = (name: string, cells: object) => ({ name: `${name}.needs.json`, code: JSON.stringify({ cells }) });
  const held = (drafts: ReturnType<typeof file>[], live: ReturnType<typeof file>[] = []) => {
    try {
      checkNeeds(drafts, live);
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };
  const many = "at most 20 sources run for a member, and with this they need 21";
  expect(held([file("a", ticks(0, 20))])).toBe("");
  expect(held([file("a", ticks(0, 21))])).toBe(`a.needs.json: ${many}`);
  // two files together, both written or one live, and one said by both is one
  expect(held([file("a", ticks(0, 11)), file("b", ticks(11, 21))])).toBe(`b.needs.json: ${many}`);
  expect(held([file("b", ticks(11, 21))], [file("a", ticks(0, 11))])).toBe(`b.needs.json: ${many}`);
  expect(held([file("b", ticks(10, 20))], [file("a", ticks(0, 11))])).toBe("");
  // one a member may do without isn't counted, and what is live already is no reason to refuse a file with none
  expect(held([file("b", ticks(11, 21, { optional: true }))], [file("a", ticks(0, 11))])).toBe("");
  expect(held([file("b", { x: { json: 1 } })], [file("a", ticks(0, 21))])).toBe("");
  // each feeds a cell of its own, whichever file says it
  const twice = { "sources/z": { json: { kind: "cron", every: 60_000, into: "~/t3" } } };
  const fed = "sources/z: ~/t3 is fed by another source, sources/s3";
  expect(held([file("a", { ...ticks(0, 4), ...twice })])).toBe(`a.needs.json: ${fed}`);
  expect(held([file("b", twice)], [file("a", ticks(0, 4))])).toBe(`b.needs.json: ${fed}`);
  expect(held([file("c", ticks(8, 9))], [file("a", ticks(0, 4)), file("b", twice)])).toBe("");
});

test("an assembly whose needs can't be set up fails its trial by their name; one whose can is made live with them", async () => {
  const { db, s, last, settled, read } = makeAssemblyStore("", true);
  await s.write(1, assembly({ "harbour.needs.json": JSON.stringify({ cells: { "harbour/x": { formula: "1 +" } } }) }));
  await settled();
  expect((await last()).tested).toStartWith(
    "It fails on a copy of the store: harbour.needs.json: harbour/x: its formula: ",
  );
  expect((await last()).fails).toBe(1);
  await s.write(1, edit((await last()).key, null));
  await s.write(1, assembly({ "harbour.needs.json": JSON.stringify(HARBOUR) }));
  await settled();
  expect((await last()).fails).toBe(0);
  await s.write(1, edit((await last()).key, approve((await last()).draft, (await last()).version)));
  expect(db.query(`select name from catboat_assembly_live`).all()).toEqual([{ name: "harbour.needs.json" }]);
  // a page is given its code, and no needs file is any of it
  expect((await read(1, "code")).filter((t) => t.key === "harbour.needs.json")).toEqual([]);
  // what a member may do without for one file, and not for another, they may not do without
  const optional = async () => (await read(1, "needs")).find((t) => t.key === "harbour/notes")!.optional;
  expect(await optional()).toBe(true);
  await s.write(1, assembly({ "notes.needs.json": JSON.stringify({ cells: { "harbour/notes": { json: "" } } }) }));
  await settled();
  await s.write(1, edit((await last()).key, approve((await last()).draft, (await last()).version)));
  expect(await optional()).toBe(false);
});

test("an assembly that needs a name another live one needs to be something else fails its trial, and says whose", async () => {
  const { db, s, last, settled } = makeAssemblyStore("", true);
  const tried = async (code: Record<string, object>) => {
    await s.write(1, assembly(Object.fromEntries(Object.entries(code).map(([n, c]) => [n, JSON.stringify(c)]))));
    await settled();
    const { key, draft, version, fails, tested } = await last();
    if (fails) await s.write(1, edit(key, null));
    else await s.write(1, edit(key, approve(draft, version)));
    return fails ? tested : "";
  };
  const no = (name: string, file: string) =>
    `It fails on a copy of the store: b.needs.json: ${name}: ${file} needs it to be something else, and a member's cells are named once for every app: name yours otherwise`;
  const w = { host: "a.example", header: "X-Key" };
  const party = { cells: { guests: { json: 3 }, seats: { formula: "{~/guests} * 2" } }, credentials: { w } };
  expect(await tried({ "a.needs.json": party })).toBe("");
  // the same, or a value that begins otherwise, is no matter; the member's is one cell
  const same = { cells: { guests: { json: 8, shared: ["*"] }, seats: party.cells.seats }, credentials: { w } };
  expect(await tried({ "b.needs.json": same })).toBe("");
  expect(await tried({ "b.needs.json": { cells: { seats: { formula: "{~/guests}" } } } })).toBe(
    no("seats", "a.needs.json"),
  );
  expect(await tried({ "b.needs.json": { credentials: { w: { ...w, host: "b.example" } } } })).toBe(
    no("w", "a.needs.json"),
  );
  // two of one assembly's own, too; and its own later say replaces its last
  expect(
    await tried({
      "a.needs.json": {},
      "b.needs.json": { cells: { x: { json: 1 } } },
      "c.needs.json": { cells: { x: { formula: "1" } } },
    }),
  ).toContain("c.needs.json: x: b.needs.json needs it to be something else");
  // one live that can't be read any longer is no reason to refuse another
  db.run(`update catboat_assembly_code set code = '{"more":1}' where name = 'a.needs.json'`);
  expect(await tried({ "b.needs.json": { cells: { seats: { formula: "{~/guests}" } } } })).toBe("");
});

/** Why a formula can't be worked out, as its trial says it. */
const broken = (name: string, words: string) =>
  `${name}: its formula can't be worked out from the values and examples here: ${words}`;
const fetches = (into: string, example?: unknown) => ({
  json: { kind: "fetch", url: "https://a.example/", every: 60_000, into },
  ...(example !== undefined && { example }),
});
/** A league's results, worked out from its players and who played: `has` asks whether a player is there. */
const league = (has: string, players?: unknown) => ({
  "league/a-table": { formula: "{./results}.length" },
  "league/results": { formula: `{./played}.map((id) => (${has} ? {./players}[id].pos : 0))` },
  "sources/played": fetches("~/league/played", [7, 9]),
  "sources/players": fetches("~/league/players", players),
});
const TRAP = "{./players}[id] != null";

test("the formulas an assembly needs are worked out from its values and its sources' examples", () => {
  const comes = (...files: object[]) => {
    const code = files.map((cells, i) => [`${"abc"[i]}.needs.json`, JSON.stringify({ cells })] as const);
    // the same in whatever order the files come: each cell is what the first of them by name says
    const [is, back] = [code, code.toReversed()].map((of) => {
      const { failed, unknown } = tryFormulas(new Map(of));
      return [failed.map((f) => f.why), [...new Set(unknown.map((u) => u.what))]];
    });
    expect(back).toEqual(is);
    return is!;
  };
  const players = { "7": { pos: 1 } };
  // one that can't be is said, before what fails for reading it: here the player with no entry isn't `null`
  expect(comes(league(TRAP, players))).toEqual([
    [
      broken("league/results", "can't read .pos of undefined"),
      broken("league/a-table", "can't read .length of undefined"),
    ],
    [],
  ]);
  expect(comes(league("{./players}[id] !== undefined", players))).toEqual([[], []]);
  // an optional one is held to it too, and those that read each other round about
  expect(comes({ a: { formula: "1 / 0", optional: true } })[0]).toHaveLength(1);
  const round = "it reads itself, round about";
  expect(comes({ a: { formula: "{~/b}" }, b: { formula: "{~/a}" } })[0]).toEqual([
    broken("a", round),
    broken("b", round),
  ]);
  // what reads what nothing says isn't said to fail, however far off that is; what that is, is
  expect(comes(league(TRAP))).toEqual([[], ["sources/players (give it an `example`)"]]);
  expect(comes({ a: { formula: "{~/guests}.length" }, b: { formula: "{/2/guests}.length + {~/a}" } })).toEqual([
    [],
    ["~/guests", "/2/guests"],
  ]);
  // a value two files say is the first's, by name, as Needs sets it up, and what a source brings is as either says
  const counts = (list: unknown) => ({ list: { json: list }, count: { formula: "{~/list}.length" } });
  expect(comes(counts([]), { list: { json: null } })).toEqual([[], []]);
  expect(comes(counts(null), { list: { json: [] } })).toEqual([[broken("count", "can't read .length of null")], []]);
  expect(comes(league(TRAP), { "sources/players": fetches("~/league/players", players) })[0]).toHaveLength(2);
  // a cell there is what is read, whatever is below it; and none has the number of nobody
  const app = { app: { json: { ok: 1 } }, "sources/child": fetches("~/app/child") };
  expect(comes({ ...app, a: { formula: "{~/app}.nope.boom" } })[0]).toHaveLength(1);
  expect(comes({ ...app, a: { formula: "{~/app/child}.boom" } })[1]).toEqual(["sources/child (give it an `example`)"]);
  expect(comes({ ...app, a: { formula: "{~/app/ok}.boom.boom" } })[0]).toHaveLength(1);
  expect(comes({ ...app, a: { formula: "{/0/app}.nope.boom" } })).toEqual([[], ["/0/app"]]);
  // with none there, the nearest above it is
  expect(comes({ ...app, a: { formula: "{~/app/child/name}.boom" } })[1]).toEqual([
    "sources/child (give it an `example`)",
  ]);
  // a source's cell may be said beside it, everyone's is one member's here, and a path that leads nowhere is nothing
  const bag = { json: { kind: "bag", from: "~/limit", into: "~/limits" } };
  expect(
    comes({
      limit: { json: 18, shared: ["*"] },
      limits: { json: [] },
      "sources/limits": bag,
      a: { formula: "{~/limits}.length + Object.values({/*/limit}).length + ({../../x} ?? 1)" },
    }),
  ).toEqual([[], []]);
});

test("an assembly with a formula that can't be worked out from its examples fails its trial; one live already is its own", async () => {
  const { db, s, last, settled } = makeAssemblyStore("", true);
  const tried = async (name: string, cells: object) => {
    await s.write(1, assembly({ [name]: JSON.stringify({ cells }) }));
    await settled();
    const { key, draft, version, fails, tested } = await last();
    await s.write(1, edit(key, fails ? null : approve(draft, version)));
    return tested;
  };
  const players = { "7": { pos: 1 } };
  const fails = (file: string) =>
    `It fails on a copy of the store: ${file}: ${broken("league/results", "can't read .pos of undefined")}`;
  expect(await tried("a.needs.json", league(TRAP, players))).toBe(fails("a.needs.json"));
  // with no example it runs, and whoever wrote it is told what that leaves untried
  expect(await tried("a.needs.json", league(TRAP))).toEndWith(
    "Preview is where both are. What reads these wasn't worked out, as nothing here says what they hold: sources/players (give it an `example`).",
  );
  // one live since before it was held to this fails no other, but is held to it as it is written again
  db.run(`update catboat_assembly_code set code = ? where name = 'a.needs.json'`, [
    JSON.stringify({ cells: league(TRAP, players) }),
  ]);
  expect(await tried("b.needs.json", { twice: { formula: "2 * 2" } })).toEndWith("Preview is where both are.");
  expect(await tried("a.needs.json", { ...league(TRAP, players), more: { json: 1 } })).toBe(fails("a.needs.json"));
  // and as another file says it, whichever of the two comes first by name
  for (const file of ["0", "z"].map((n) => `n${n}.needs.json`).concat("a-first.needs.json"))
    expect(await tried(file, league(TRAP, players))).toBe(fails(file));
});

test("a store from before needs is brought forward: its code kept, and a needs file let in", () => {
  const db = new Database(":memory:");
  db.run(`pragma foreign_keys = on`);
  const start = () => members(db, assemblies(db, "").sql, { root: "foo" });
  start();
  db.run(`insert into catboat_assembly (says, by) values ('kept', 1)`);
  db.run(`insert into catboat_assembly_code (assembly, name, code) values (1, 'kept.css', 'p {}')`);
  // the code table as it was made before needs were said, and the step not yet run
  db.run(`pragma foreign_keys = off`);
  db.run(`create table was as select * from catboat_assembly_code; drop table catboat_assembly_code`);
  db.run(`create table catboat_assembly_code (assembly integer not null references catboat_assembly on delete cascade,
    name constraint "code is named as lists.sql, aisles.migration.sql, an-item.js or lists.css" check (
      name is not null and name glob '[a-z]*' and name not glob '*[^a-z0-9.-]*'
      and (name glob '*?.css' or name glob '*?.js' or name glob '*?.sql')),
    code text not null default '', since integer, primary key (assembly, name));
    insert into catboat_assembly_code select * from was; drop table was;
    delete from catboat_forward where name = 'an assembly says what it needs'`);
  db.run(`pragma foreign_keys = on`);
  const add = () => db.run(`insert into catboat_assembly_code (assembly, name) values (1, 'kept.needs.json')`);
  expect(add).toThrow("code is named as lists.sql, aisles.migration.sql, an-item.js or lists.css");
  start();
  add();
  expect(db.query(`select name, code from catboat_assembly_code order by name`).all()).toEqual([
    { name: "kept.css", code: "p {}" },
    { name: "kept.needs.json", code: "" },
  ]);
  expect(db.query(`select 1 from catboat_forward where name = 'an assembly says what it needs'`).get()).toEqual({
    1: 1,
  });
  db.close();
});

test("a source's need may say an example of what it brings, and no other's may", () => {
  const bag = { kind: "bag", from: "~/a", keep: 5, into: "~/b" };
  const said = { cells: { "sources/b": { json: bag, example: [1, 2] } } };
  expect(readNeeds(JSON.stringify(said))).toEqual({ ...said, credentials: {} } as never);
  expect(why({ cells: { b: { json: 1, example: 2 } } })).toBe(
    "b: an example is a source's: what it brings, for Preview to show",
  );
  expect(why({ cells: { "sources/b": { json: bag, example: "x".repeat(MAX_VALUE) } } })).toBe(
    "sources/b: a value is at most 5 MiB, as JSON",
  );
});

test("an agent member is shown no needs, and Preview sets up only what its assembly requires", async () => {
  const { s, last, settled } = makeAssemblyStore("", true);
  await s.write(1, { doc: "members", kind: "a-member", fields: { name: "Bot", agent: 1 } });
  const bot = (await s.read(1, "members")).find((m) => (m.fields as { name: string }).name === "Bot")!.key as number;
  await s.write(1, assembly({ "a.needs.json": JSON.stringify({ cells: { x: { json: 1, optional: true } } }) }));
  await settled();
  let row = await last();
  await s.write(1, edit(row.key, approve(row.draft, row.version)));
  expect((await s.read(1, "needs")).map((t) => t.key)).toEqual(["x"]);
  expect(await s.read(bot, "needs")).toEqual([]);
  // Preview of an optional need skips it even if another file requires the same cell
  const things = [{ key: "x", fields: { met: false, optional: false } }];
  expect(needsToSetUp(things, [JSON.stringify({ cells: { x: { json: 1, optional: true } } })])).toEqual([]);
  expect(needsToSetUp(things, [JSON.stringify({ cells: { x: { json: 1 } } })])).toEqual(["x"]);
  // taking the need away leaves a `left` row for a member who kept it, and still nothing for an agent member
  await s.write(1, { doc: "needs", kind: "a-need", key: "x", fields: { use: "mine" } });
  await s.write(1, assembly({ "a.needs.json": "" }));
  await settled();
  row = await last();
  await s.write(1, edit(row.key, approve(row.draft, row.version)));
  expect((await s.read(1, "needs")).map((t) => [t.key, (t.fields as { left?: boolean }).left])).toEqual([["x", true]]);
  expect(await s.read(bot, "needs")).toEqual([]);
});
