// What must answer the same on SQLite and on PostgreSQL: who may do what among members, what a page is told of a doc that
// can't be read, and what is kept of an approval that is refused. Without `POSTGRES_URL` it runs on SQLite alone.
import { expect, test } from "bun:test";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";

import { app, database } from "../../../src/app/app.ts";
import type { Catboat } from "../../../src/core/loop.ts";
import type { Who } from "../../../src/core/store.ts";
import { folder } from "../../../src/files/files.ts";
import type { SignIn } from "../../../src/people/sign-in.ts";
import { loadPg, onPostgres, pgTest, POSTGRES_URL } from "../../pg.ts";
import { until } from "../../until.ts";
import { makeAssemblyStore } from "../assemblies/assemblies-harness.ts";

const { sql, fresh } = onPostgres();
const ROOT = "root-both";

/** One walk, on SQLite and, where there is one, on PostgreSQL. `more` is SQL of the app's own, said for each. */
function onBoth(name: string, walk: (s: Catboat) => Promise<void>, more = { lite: "", pg: "" }) {
  test(`${name}, on SQLite`, async () => {
    const db = database(":memory:");
    const { s } = app(db, more.lite, { root: ROOT });
    await walk(s);
    db.close();
  });
  pgTest(`${name}, on PostgreSQL`, async () => {
    const { postgresApp } = await loadPg();
    const { s, stop } = await postgresApp(sql, more.pg, { schema: fresh(), root: ROOT });
    try {
      await walk(s);
    } finally {
      await stop();
    }
  });
}

/** An invitation of Sam's that has ended, as every person is told of it and an agent isn't, and then replaced. */
async function endedInvitation(s: Catboat, end: () => Promise<unknown>) {
  const m = among(s);
  for (const name of ["Sam", "Pat"]) expect(await m.member(1, { name })).toBe("");
  const [sam, pat] = [await m.id("Sam"), await m.id("Pat")];
  expect(await m.link(pat, { name: "Tide" })).toBe("");
  const agent = `agent/${await m.id("Tide", pat)}`;
  const told = async (who: Who) => {
    const { path, ended } = (await m.called("Sam", who))!.fields!;
    return [typeof path, ended ?? null];
  };
  // Pat didn't invite Sam, and is shown Sam's link as Sam and the owner are; Pat's agent is told none
  expect([await told(1), await told(sam), await told(pat), await told(agent)]).toEqual([
    ["string", null],
    ["string", null],
    ["string", null],
    ["object", null],
  ]);
  expect(await m.path("Sam", pat)).toBe(await m.path("Sam"));
  await end();
  expect([await told(1), await told(sam), await told(pat), await told(agent)]).toEqual([
    ["object", 1],
    ["object", 1],
    ["object", 1],
    ["object", null],
  ]);
  // whoever may remove them gives them another, which Pat may not
  expect(await m.member(pat, { replace: 1 }, sam)).toBe(
    "you replace only your own link, or that of somebody you may remove",
  );
  expect(await m.member(1, { replace: 1 }, sam)).toBe("");
  expect([await told(1), await told(pat)]).toEqual([
    ["string", null],
    ["string", null],
  ]);
}
const END = `update catboat_link set until = '2000-01-01T00:00:00Z' where member = (select id from member where name = 'Sam')`;

test("an invitation past its end is said to have ended, and its link isn't given, on SQLite", async () => {
  const db = database(":memory:");
  const { s } = app(db, "", { root: ROOT });
  await endedInvitation(s, async () => db.run(END));
  db.close();
});
pgTest("an invitation past its end is said to have ended, and its link isn't given, on PostgreSQL", async () => {
  const { postgresApp } = await loadPg();
  const { s, store, stop } = await postgresApp(sql, "", { schema: fresh(), root: ROOT });
  await endedInvitation(s, () => store.mutate((tx) => tx.unsafe(END)));
  await stop();
});

/** Members as they are written to: each write answers "" or why it was refused. */
function among(s: Catboat) {
  const all = (who: Who) => s.read(who, "members");
  const write = async (who: Who, kind: string, fields: object | null, key?: number) => {
    try {
      await s.write(who, { doc: "members", kind, key, fields });
      return "";
    } catch (e) {
      return (e as Error).message;
    }
  };
  const called = async (name: string, who: Who = 1) => (await all(who)).find((t) => t.fields?.name === name);
  return {
    member: (who: Who, fields: object | null, key?: number) => write(who, "a-member", fields, key),
    link: (who: Who, fields: object | null, key?: number) => write(who, "a-link", fields, key),
    called,
    id: async (name: string, who: Who = 1) => Number((await called(name, who))!.key),
    path: async (name: string, who: Who = 1) => (await called(name, who))!.fields!.path as string,
    names: async (who: Who = 1) => (await all(who)).map((t) => t.fields?.name as string).sort(),
  };
}

onBoth("a member invites, names themself, and removes those they invited", async (s) => {
  const m = among(s);
  expect([await m.member(1, { name: "Sam" }), await m.member(1, { name: "Ann" })]).toEqual(["", ""]);
  const [sam, ann] = [await m.id("Sam"), await m.id("Ann")];
  expect(await m.member(sam, { name: "Luke" })).toBe("");
  const luke = await m.id("Luke");
  expect([await m.member(1, { name: " Sam " }), await m.member(1, { name: " " }), await m.member(1, {})]).toEqual([
    "somebody has that name",
    "a member needs a name",
    "a member needs a name",
  ]);

  // a name is its own member's to change
  expect(await m.member(1, { name: "Samuel" }, sam)).toBe("you name only yourself");
  expect(await m.member(sam, { name: "Ann" }, sam)).toBe("somebody has that name");
  expect(await m.member(sam, { name: " Samuel " }, sam)).toBe("");
  expect(await m.names()).toContain("Samuel");

  // whoever is invited is removed by who invited them, or by the first; those they invited move up
  expect(await m.member(ann, null, luke)).toBe("you remove only those you invited");
  expect(await m.member(luke, null, sam)).toBe("you remove only those you invited");
  expect(await m.member(1, null, 1)).toBe("you remove only those you invited");
  expect(await m.member(1, null, sam)).toBe("");
  expect((await m.called("Luke"))!.fields!.yours).toBe(1);
  expect(await m.names()).not.toContain("Samuel");
  expect(await m.member(1, null, luke)).toBe("");
});

onBoth("a link is replaced by whose it is, or who may remove them, and the old one opens nothing", async (s) => {
  const m = among(s);
  await m.member(1, { name: "Sam" });
  await m.member(1, { name: "Ann" });
  const [sam, ann] = [await m.id("Sam"), await m.id("Ann")];
  const opens = async (path: string) => (await s.whoHas(path.split("/").pop())) ?? null;

  const was = await m.path("Sam");
  expect(await opens(was)).toBe(sam);
  const theirs = "you replace only your own link, or that of somebody you may remove";
  expect(await m.member(ann, { replace: 1 }, sam)).toBe(theirs);
  expect(await m.member(1, { replace: 1 }, 1)).toBe("the first link is ROOT_TOKEN");
  // the owner may remove somebody Sam invited, and so replaces their link as Sam does; Ann does neither
  await m.member(sam, { name: "Luke" });
  const luke = await m.id("Luke");
  const lukes = await m.path("Luke", ann);
  expect(await m.member(ann, { replace: 1 }, luke)).toBe(theirs);
  expect(await m.member(1, { replace: 1 }, luke)).toBe("");
  expect([await opens(lukes), await opens(await m.path("Luke", ann))]).toEqual([null, luke]);
  expect(await m.member(sam, { replace: 1 }, luke)).toBe("");
  for (const bad of [0, 2, "1", false, "yes"])
    expect(await m.member(1, { replace: bad }, sam)).toBe("write { replace: 1 } to replace a link");
  expect(await m.member(1, { replace: null }, sam)).toBe("nothing changed");
  expect(await m.path("Sam")).toBe(was);
  expect(await m.member(1, { replace: true }, sam)).toBe("");
  const now = await m.path("Sam");
  expect([await opens(was), await opens(now)]).toEqual([null, sam]);
  expect(await m.member(sam, { replace: 1 }, sam)).toBe("");
  expect(await opens(now)).toBe(null);

  // with no accounts, nobody is invited again
  expect(await m.member(1, { rebind: 2 }, sam)).toBe("write { rebind: 1 } to re-invite a member");
  expect(await m.member(1, { rebind: 1 }, sam)).toBe("re-inviting needs account sign-in");
});

onBoth("a link for an agent is its member's, and the agent may do nothing among members", async (s) => {
  const m = among(s);
  await m.member(1, { name: "Sam" });
  const sam = await m.id("Sam");
  expect(await m.link(1, { name: " Tide " })).toBe("");
  expect([await m.link(1, { name: " " }), await m.link(1, {})]).toEqual([
    "a link for an agent needs a name",
    "a link for an agent needs a name",
  ]);
  const tide = await m.id("Tide");
  const agent = `agent/${tide}`;
  const was = await m.path("Tide");

  // it is seen, and written, by its member alone
  expect(await m.called("Tide", sam)).toBeUndefined();
  for (const fields of [{ name: "Mine" }, { replace: 1 }, null]) await m.link(sam, fields, tide);
  expect(await m.path("Tide")).toBe(was);

  const moment = "until is a moment, as 2027-01-31T00:00:00Z";
  for (const until of ["tomorrow", "2027-01-31", "2027-02-30T00:00:00Z", "2027-01-31T00:00:00+01:00", ""]) {
    expect(await m.link(1, { name: "Wind", until })).toBe(moment);
    expect(await m.link(1, { until }, tide)).toBe(moment);
  }
  expect(await m.link(1, { until: "2099-01-31T00:00:00Z" }, tide)).toBe("");
  expect((await m.called("Tide"))!.fields!.until).toBe("2099-01-31T00:00:00Z");
  expect(await m.link(1, { until: null }, tide)).toBe("");
  expect((await m.called("Tide"))!.fields!.until).toBe(null);

  expect(await m.member(agent, { name: "Mallory" })).toBe("an agent doesn't invite");
  expect(await m.link(agent, { name: "another" })).toBe("links are a person's to give");
  expect(await m.member(agent, { name: "Samantha" }, sam)).toBe("an agent doesn't name members");
  expect(await m.member(agent, { replace: 1 }, sam)).toBe(
    "you replace only your own link, or that of somebody you may remove",
  );
  expect(await m.member(agent, null, sam)).toBe("an agent doesn't remove members");

  expect(await m.link(1, { name: "Gale", replace: 1 }, tide)).toBe("");
  expect([await m.id("Gale"), (await m.path("Gale")) === was]).toEqual([tide, false]);
  expect(await m.link(1, null, tide)).toBe("");
  expect(await m.called("Gale")).toBeUndefined();
});

/** The owner's page: what it is told, and how it was closed. */
async function live(s: Catboat) {
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  const at = server.url.origin;
  const headers = { cookie: `link=${ROOT}`, origin: at };
  const ws = new WebSocket(`${at.replace("http", "ws")}/live`, { headers } as never);
  const told: Record<string, unknown>[] = [];
  let code = 0;
  ws.onmessage = (e) => told.push(JSON.parse(String(e.data)) as Record<string, unknown>);
  ws.onclose = (e) => (code = e.code);
  await until(() => ws.readyState === WebSocket.OPEN, "the page is live");
  return {
    open: (doc: string) => ws.send(JSON.stringify({ open: doc })),
    told: (doc: string) => until(() => told.find((t) => t.doc === doc), `${doc} is told`),
    closed: () => until(() => code, "the page is closed"),
    stop: () => server.stop(true),
  };
}

onBoth(
  "a doc that can't be read is told so at its page, which goes on",
  async (s) => {
    const page = await live(s);
    page.open("broken");
    expect(await page.told("broken")).toEqual({ doc: "broken", no: "that couldn't be read" });
    page.open("members");
    expect(await page.told("members")).toHaveProperty("things");
    await page.stop();
  },
  {
    lite: `create view doc_broken (who, doc, kind, key, fields) as select who, 'broken', 'a-thing', 1, gone from no_table;`,
    pg: `create view doc_broken (who, doc, kind, key, fields) as
      select who, 'broken', 'a-thing', 1, jsonb_build_object('n', 1 / (member - member)) from asks;`,
  },
);

/** Two drafts, tried: approving one is refused where the last thing it does fails (`stop`), and then nothing of it is kept. */
async function approvingStopped(s: Catboat, stop: () => unknown, go: () => unknown) {
  type Draft = { says: string; tested: string | null; approves: number };
  const drafts = () => s.read(1, "assemblies");
  const live = async () => (await s.read(1, "code")).map((t) => t.key).filter((key) => /\.css$/.test(String(key)));
  const write = (fields: object, key?: string | number) =>
    s.write(1, { doc: "assemblies", kind: "an-assembly", key, fields });
  const tried = (n: number) =>
    until(async () => {
      const all = await drafts();
      return all.length === n && all.every((d) => (d.fields as Draft).tested != null) && all;
    }, `${n} waiting, each tried`);
  for (const name of ["one", "two"]) await write({ says: name, code: { [`${name}.css`]: "p { color: red }" } });
  const was = await tried(2);
  const approve = () =>
    write({ approve: { draft: 1, version: 0 } }, was.find((d) => (d.fields as Draft).says === "one")!.key);

  await stop();
  await expect(approve()).rejects.toThrow("stopped");
  expect([await live(), await drafts()]).toEqual([[], was]);

  await go();
  await approve();
  expect(await live()).toEqual(["one.css"]);
  await tried(1);
}

test("an approval refused at its last step is not kept, on SQLite", async () => {
  const { db, s } = makeAssemblyStore();
  await approvingStopped(
    s,
    () =>
      db.run(`create temp trigger stopped before update of tested on main.catboat_assembly
        when old.approved is null and new.tested is null begin select raise(abort, 'stopped'); end`),
    () => db.run(`drop trigger temp.stopped`),
  );
});

pgTest("an approval refused at its last step is not kept, on PostgreSQL", async () => {
  const { postgresApp, postgresAssemblies } = await loadPg();
  const schema = fresh();
  const a = postgresAssemblies(sql, "", { schema, secret: "" });
  const { s, store, remake, stop } = await postgresApp(sql, a.sql, { schema, root: ROOT, secret: "" });
  try {
    a.serve(s, store, remake);
    await approvingStopped(
      s,
      () =>
        sql.unsafe(`alter table "${schema}".catboat_assembly
          add constraint stopped check (approved is not null or tested is not null)`),
      () => sql.unsafe(`alter table "${schema}".catboat_assembly drop constraint stopped`),
    );
  } finally {
    await stop();
  }
});

pgTest("a page asking as the database is lost is closed, to come back", async () => {
  const { postgresApp } = await loadPg();
  const cut = `create view doc_cut (who, doc, kind, key, fields) as
    select who, 'cut', 'a-thing', 1, jsonb_build_object('cut', pg_terminate_backend(pg_backend_pid())) from asks;`;
  const { s, stop } = await postgresApp(sql, cut, { schema: fresh(), root: ROOT });
  try {
    const page = await live(s);
    page.open("cut");
    expect(await page.closed()).toBe(1011);
    await page.stop();
    const again = await live(s);
    again.open("members");
    expect(await again.told("members")).toHaveProperty("things");
    await again.stop();
  } finally {
    await stop();
  }
});

test("an app given neither its root nor its secret takes them from ROOT_TOKEN and LINK_KEY, on each store", async () => {
  const schema = fresh();
  const starts = {
    lite: `const { app, database } = await import("catboat/app"); const db = database(":memory:"); app(db, "");
      const kept = db.query("select token from catboat_link").all();`,
    pg: `const { postgresApp } = await import("catboat/postgres"); const sql = new Bun.SQL(process.env.POSTGRES_URL);
      const { stop } = await postgresApp(sql, "", { schema: "${schema}" });
      const kept = await sql.unsafe('select token from "${schema}".catboat_link'); await stop(); await sql.close();`,
  };
  for (const how of POSTGRES_URL ? (["lite", "pg"] as const) : (["lite"] as const)) {
    const started = Bun.spawn(["bun", "-e", `${starts[how]} console.log(JSON.stringify(kept.map((k) => k.token)))`], {
      cwd: `${import.meta.dir}/../../..`,
      env: { ...process.env, ROOT_TOKEN: "root-said", LINK_KEY: "key-said" },
    });
    const [token] = JSON.parse(await new Response(started.stdout).text()) as string[];
    expect([how, token]).toEqual([how, expect.stringMatching(/^sealed\./)]);
  }
});

const NO_WAY_IN: SignIn = { routes: () => ({}) };

test("a sign-in with no way in is refused before the store is one of accounts, on SQLite", async () => {
  const db = database(":memory:");
  const start = (signIn?: SignIn) => app(db, "", { root: ROOT, signIn }).s;
  start();
  expect(() => start(NO_WAY_IN)).toThrow("begins at /sign-in");
  expect(await start().whoHas(ROOT)).toBe(1);
  db.close();
});

pgTest("a sign-in with no way in is refused before the store is one of accounts, on PostgreSQL", async () => {
  const { postgresApp } = await loadPg();
  const schema = fresh();
  const start = (signIn?: SignIn) => postgresApp(sql, "", { schema, root: ROOT, signIn });
  await (await start()).stop();
  await expect(start(NO_WAY_IN)).rejects.toThrow("begins at /sign-in");
  const { s, stop } = await start();
  expect(await s.whoHas(ROOT)).toBe(1);
  await stop();
  // and once it is one, a start with no sign-in is refused before anything in it is changed
  const signIn: SignIn = { routes: () => ({ "/sign-in": () => new Response() }) };
  await (await start(signIn)).stop();
  const has = async (table: string) =>
    ((await sql`select to_regclass(${`"${schema}".${table}`}) is not null as there`) as { there: boolean }[])[0]!.there;
  for (const without of [undefined, NO_WAY_IN]) {
    const later = postgresApp(
      sql,
      { later: "create table later (i int)" },
      { schema, root: "another", signIn: without },
    );
    await expect(later).rejects.toThrow(without ? "begins at /sign-in" : "refusing to start in link mode");
    expect([await has("member"), await has("later")]).toEqual([true, false]);
  }
});

/** What a formula became, as its member reads it: it is added before the cell that it reads, so it is an error. */
async function addFormula(s: Catboat) {
  const fields = { name: "seats", formula: "{~/guests} * 2", shared: [] };
  await s.write(1, { doc: "cells", kind: "a-cell", fields });
  const [cell] = await s.read(1, "cells");
  expect(cell!.fields!.error).toMatch(/expected a number/);
  return cell!.fields;
}
const KEPT = `select undo_data from catboat_undo`;

test("undo keeps what a write's formulas became, on SQLite", async () => {
  const db = database(":memory:");
  const { s } = app(db, "", { root: ROOT, compute: true, trail: true, undo: true });
  const became = await addFormula(s);
  expect(JSON.parse(db.query<{ undo_data: string }, []>(KEPT).get()!.undo_data)).toEqual(became);
  await s.drain();
});

pgTest("undo keeps what a write's formulas became, on PostgreSQL", async () => {
  const { postgresApp } = await loadPg();
  const { s, store, stop } = await postgresApp(sql, "", {
    schema: fresh(),
    root: ROOT,
    secret: "",
    compute: true,
    trail: true,
    undo: true,
  });
  try {
    const became = await addFormula(s);
    const [kept] = (await store.mutate((tx) => tx.unsafe(KEPT))) as { undo_data: string }[];
    expect(JSON.parse(kept!.undo_data)).toEqual(became);
  } finally {
    await stop();
  }
});

// an app's SQL can be a function with its migrations on it, and each feature puts its own SQL around that
for (const feature of ["assemblies", "compute", "trail", "undo", "files"] as const) {
  const options = { root: ROOT, [feature]: feature === "files" ? folder(mkdtempSync(`${tmpdir()}/catboat-`)) : true };
  const everyStart = (doc: string) =>
    Object.assign(() => doc, { migrations: { notes: `create table note (text text)` } });
  const read = async (s: Catboat) => expect(await s.read(1, "notes")).toEqual([]);

  test(`the migrations on an app's SQL are run with ${feature} on, on SQLite`, async () => {
    const db = database(":memory:");
    const doc = `create view doc_notes (who, doc, kind, key, fields) as
      select 1, 'notes', 'a-note', rowid, json_object('text', text) from note`;
    const { s } = app(db, everyStart(doc), options);
    await read(s);
    await s.drain();
  });
  pgTest(`the migrations on an app's SQL are run with ${feature} on, on PostgreSQL`, async () => {
    const { postgresApp } = await loadPg();
    const doc = `create view doc_notes (who, doc, kind, key, fields) as
      select 1, 'notes'::text, 'a-note'::text, text, jsonb_build_object('text', text) from note`;
    const { s, stop } = await postgresApp(sql, everyStart(doc), { ...options, schema: fresh() });
    await read(s).finally(stop);
  });
}
