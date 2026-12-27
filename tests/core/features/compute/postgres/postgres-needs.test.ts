// Compute in Blank on real PostgreSQL (`POSTGRES_URL`): what an assembly needs of it, tried, seen in Preview and set up;
// what its migrations change of the cells; an app without compute, told so; and a store moved from SQLite with its
// members' cells, sources and credentials. `needs.test.ts` and `compute-preview.test.ts` say the same of SQLite.
import { afterAll, expect } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { folder } from "catboat/files";

import { blank } from "../../../../../examples/blank/server.ts";
import type { Net } from "../../../../../src/features/compute/sources/credentials/credentials.ts";
import { spread } from "../../../../dom.ts";
import { loadPg, onPostgres, pgTest } from "../../../../pg.ts";
import { until } from "../../../../until.ts";

const { sql, fresh, rows, trialRole } = onPostgres();
const ROOT = "root-needs";
const SECRET = "a-link-key-for-needs";
const dir = mkdtempSync(join(tmpdir(), "catboat-pg-needs-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

type Blank = Awaited<ReturnType<Awaited<ReturnType<typeof loadPg>>["blankPostgres"]>>;
type Options = Partial<Parameters<Awaited<ReturnType<typeof loadPg>>["blankPostgres"]>[1]>;
type Cell = { json: string | null; type: string | null; trouble: string | null; formula: string | null };

const net: Net = {
  lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
  fetch: () => Promise.resolve(Response.json({ knots: 21 })),
};
const start = async (options: Options = {}) => {
  const { blankPostgres } = await loadPg();
  return blankPostgres(sql, {
    port: 0,
    schema: fresh(),
    root: ROOT,
    secret: SECRET,
    compute: { net },
    ...options,
  });
};
const written = (code: Record<string, unknown>) => ({
  doc: "assemblies",
  kind: "an-assembly",
  fields: {
    says: "a try",
    code: Object.fromEntries(Object.entries(code).map(([n, c]) => [n, typeof c === "string" ? c : JSON.stringify(c)])),
  },
});
/** The last assembly written, once it is tried. */
const tried = (b: Blank) =>
  until(async () => {
    const [last] = await rows<{ id: number; draft: number; tested: string | null; fails: number; version: number }>(
      `select id, draft, tested, fails, (select coalesce(max(version), 0)::int from "${b.store.schema}".catboat_assembly) as version
       from "${b.store.schema}".catboat_assembly order by id desc limit 1`,
    );
    return last?.tested != null && { ...last, tested: last.tested };
  }, "the assembly, tried");
async function approve(b: Blank) {
  const { id, draft, version } = await tried(b);
  await b.store.mutate(
    async (tx) =>
      void (await tx`insert into catboat_assembly_seen (assembly, member, draft, version) values (${id}, 1, ${draft}, ${version})`),
  );
  await b.s.writeAsync(1, {
    doc: "assemblies",
    kind: "an-assembly",
    key: id,
    fields: { approve: { draft, version } },
  });
}
const cellsOf = async (b: Blank) =>
  Object.fromEntries((await b.s.readAsync(1, "cells")).map((t) => [String(t.key), t.fields as unknown as Cell]));
const add = (b: Blank, name: string, fields: object) =>
  b.s.writeAsync(1, { doc: "cells", kind: "a-cell", fields: { name, shared: [], ...fields } });
/** The owner's page: what it sends, what it is told, and a draft's cells as its Preview is told them. */
async function owner(b: Blank) {
  const at = b.server.url.origin;
  const ws = new WebSocket(`${at.replace("http", "ws")}/live`, {
    headers: { cookie: `link=${ROOT}`, origin: at },
  } as never);
  const told: Record<string, any>[] = [];
  ws.onmessage = (e) => told.push(...spread(JSON.parse(String(e.data))));
  await until(() => ws.readyState === WebSocket.OPEN, "the owner's page is live");
  const send = (m: object) => ws.send(JSON.stringify(m));
  return {
    ws,
    told,
    send,
    cells: async (id: number) => {
      told.length = 0;
      send({ try: id, open: "cells" });
      await until(() => told.some((m) => m.opened) || told.find((m) => "no" in m), "its cells are told");
      expect(told.find((m) => "no" in m)).toBeUndefined();
      return Object.fromEntries(
        told.filter((m) => m.doc === "cells" && m.key != null).map((m) => [String(m.key), m.fields as Cell]),
      );
    },
  };
}
const fetches = (into: string) => ({ kind: "fetch", url: "https://api.example.com/wind", every: 600_000, into });
const WIND = {
  cells: {
    "wind/limit": { json: 18, shared: ["*"] },
    "wind/knots": { formula: "{./now}?.knots" },
    "wind/spare": { json: 1, optional: true },
    "sources/wind": { json: fetches("~/wind/now"), example: { knots: 12 } },
    "sources/words": { json: fetches("~/wind/words"), example: "fair" },
    "sources/kept": { json: fetches("~/wind/kept"), example: "shown" },
  },
  credentials: { wind: { host: "api.example.com", query: "key" } },
};

pgTest(
  "an assembly says what it needs: Preview sets it up and shows its examples, and it is set up in Needs once it is live",
  async () => {
    const b = await start();
    const p = await owner(b);
    try {
      const html = await (await fetch(b.server.url, { headers: { cookie: `link=${ROOT}` } })).text();
      for (const id of ["compute-btn", "credentials-btn", "needs-btn", "cells", "credentials", "needs"])
        expect(html).toContain(`id="${id}"`);
      await add(b, "wind/kept", { json: '"mine"' });
      await b.s.writeAsync(
        1,
        written({ "wind.needs.json": WIND, "a-wind.js": `import "catboat/the-cell";\nexport {};` }),
      );
      const { id, tested, fails } = await tried(b);
      expect([tested, fails]).toEqual([expect.stringContaining("It runs on a copy of the store"), 0]);

      const seen = await p.cells(id);
      const example = (id: string) => `sources/${id}: an example, as Preview runs no source`;
      const shown = (key: string) => [seen[key]?.json, seen[key]?.type, seen[key]?.trouble].map((v) => v ?? null);
      expect(shown("wind/now")).toEqual(['{"knots":12}', "application/json", example("wind")]);
      expect(shown("wind/knots")).toEqual(["12", null, example("wind")]);
      expect(shown("wind/words").slice(0, 2)).toEqual(['"fair"', "text/plain"]);
      expect([shown("wind/kept"), shown("wind/limit")[0], seen["wind/spare"]]).toEqual([
        ['"mine"', null, null],
        "18",
        undefined,
      ]);
      // what is written there is worked out there, and none of it is live
      p.send({
        try: id,
        doc: "cells",
        kind: "a-cell",
        fields: { name: "twice", formula: "{~/wind/knots} * 2", shared: [] },
      });
      expect((await p.cells(id)).twice!.json).toBe("24");
      expect(Object.keys(await cellsOf(b))).toEqual(["wind/kept"]);
      p.send({ try: id, shut: 1 });

      await approve(b);
      expect((await b.s.readAsync(1, "code")).some((t) => t.key === "wind.needs.json")).toBe(false);
      type Need = Record<"what" | "file" | "met" | "optional" | "differs" | "left" | "unshared" | "need", unknown>;
      const needs = async () =>
        Object.fromEntries((await b.s.readAsync(1, "needs")).map((t) => [String(t.key), t.fields as unknown as Need]));
      const use = async (key: string, how: unknown) =>
        b.s.writeAsync(1, { doc: "needs", kind: "a-need", key, fields: { use: how } }).then(
          () => "",
          (e: Error) => e.message,
        );
      expect(Object.keys(await needs())).toEqual([
        "wind/knots",
        "wind/limit",
        "wind/spare",
        "sources/kept",
        "sources/wind",
        "sources/words",
        "credentials/wind",
      ]);
      expect((await needs())["wind/limit"]).toMatchObject({ what: "cell", file: "wind.needs.json", met: false });
      expect([
        await use("credentials/wind", "mine"),
        await use("wind/limit", 7),
        await use("wind/limit", "all"),
      ]).toEqual([
        "a credential is given at your own page, in Credentials",
        'use is "mine", or a member who shares wind/limit with you',
        'use is "mine", or a member who shares wind/limit with you',
      ]);
      for (const key of ["wind/limit", "wind/knots", "sources/wind"]) expect(await use(key, "mine")).toBe("");
      expect(await use("wind/limit", "mine")).toBe("wind/limit is set up already");
      // its source is run now it is the member's own
      await until(async () => (await cellsOf(b))["wind/knots"]?.json === "21", "the wind is fetched");
      expect((await cellsOf(b))["sources/wind"]!.json).toBe(JSON.stringify(WIND.cells["sources/wind"].json));

      // changed from what is needed, or shared no more, it says so, and is put back
      const change = (key: string, fields: object) => b.s.writeAsync(1, { doc: "cells", kind: "a-cell", key, fields });
      await change("wind/knots", { formula: "1 + 1" });
      await change("wind/limit", { shared: [] });
      expect([(await needs())["wind/knots"]!.differs, (await needs())["wind/limit"]!.unshared]).toEqual([true, true]);
      expect([await use("wind/knots", "mine"), await use("wind/limit", "everyone")]).toEqual(["", ""]);
      expect([(await cellsOf(b))["wind/knots"]!.formula, (await needs())["wind/limit"]!.unshared]).toEqual([
        "{./now}?.knots",
        false,
      ]);

      // another member may read the first's, where it is shared
      await b.store.mutate((tx) => tx`insert into member (name, inviter) values ('Brenda', 1)`);
      const theirs = async (key: string) => {
        const need = (await b.s.readAsync(2, "needs")).find((t) => t.key === key)!.fields as { shared: unknown };
        return need.shared;
      };
      expect([await theirs("wind/limit"), await theirs("wind/knots")]).toEqual([[], []]);
      await change("wind/knots", { shared: ["*"] });
      expect(await theirs("wind/knots")).toEqual([{ member: 1, name: "Root" }]);
      await b.s.writeAsync(2, { doc: "needs", kind: "a-need", key: "wind/knots", fields: { use: 1 } });
      const brendas = async () =>
        (await b.s.readAsync(2, "cells")).map((t) => [t.key, (t.fields as unknown as Cell).json]);
      expect(await brendas()).toEqual([["wind/knots", "21"]]);

      // what a member may do without for one file, and not for another, they may not do without
      expect((await needs())["wind/spare"]!.optional).toBe(true);
      await b.s.writeAsync(1, written({ "yard.needs.json": { cells: { "wind/spare": { json: 1 } } } }));
      await approve(b);
      expect((await needs())["wind/spare"]!.optional).toBe(false);

      // needed no more, what was set up for it is left, and may be taken away
      await b.s.writeAsync(1, written({ "wind.needs.json": "" }));
      await approve(b);
      expect((await needs())["sources/wind"]).toMatchObject({ left: true, met: true });
      expect(await use("sources/wind", "mine")).toBe('nothing needs sources/wind now: use is "none", to take it away');
      expect(await use("sources/wind", "none")).toBe("");
      expect(Object.keys(await cellsOf(b))).not.toContain("wind/now");
    } finally {
      p.ws.close();
      await b.stop();
    }
  },
);

pgTest("what a draft needs that the member previewing it is refused is left, and Preview shows the rest", async () => {
  const b = await start();
  const p = await owner(b);
  try {
    // the member has the twenty sources they may have
    for (let n = 0; n < 20; n++)
      await add(b, `sources/n${n}`, { json: JSON.stringify({ kind: "cron", at: "0 9 * * 1", into: `~/n${n}` }) });
    const cells = {
      "sources/more": { json: fetches("~/wind/now"), example: 12 },
      "wind/spare": { formula: "{./now} ?? 1" },
    };
    await b.s.writeAsync(1, written({ "wind.needs.json": { cells } }));
    const { id, fails } = await tried(b);
    expect(fails).toBe(0);
    const seen = await p.cells(id);
    expect([seen["sources/more"], seen["wind/now"], seen["wind/spare"]?.json]).toEqual([undefined, undefined, "1"]);
  } finally {
    p.ws.close();
    await b.stop();
  }
});

pgTest(
  "an assembly whose needs can't be set up, or are another's to be something else, fails its trial by their name",
  async () => {
    const b = await start();
    const fails = async (code: Record<string, unknown>) => {
      await b.s.writeAsync(1, written(code));
      const { id, tested, fails } = await tried(b);
      if (!fails) await approve(b);
      else await b.s.writeAsync(1, { doc: "assemblies", kind: "an-assembly", key: id, fields: null });
      return fails ? tested : "";
    };
    try {
      expect(await fails({ "a.needs.json": { cells: { x: { formula: "1 +" } } } })).toStartWith(
        "It fails on a copy of the store: a.needs.json: x: its formula: ",
      );
      expect(await fails({ "a.needs.json": { cells: { x: { formula: "1 + 1" } } } })).toBe("");
      expect(await fails({ "b.needs.json": { cells: { x: { formula: "2" } } } })).toBe(
        "It fails on a copy of the store: b.needs.json: x: a.needs.json needs it to be something else, and a member's cells are named once for every app: name yours otherwise",
      );
      expect(await fails({ "a.needs.json": { cells: { x: { formula: "2" } } } })).toBe("");
      // worked out from what its source is said to bring, or, with nothing said, left untried in words
      const wind = (example?: object) => ({
        "wind.needs.json": {
          cells: { knots: { formula: "{~/now}.wind.speed" }, "sources/w": { json: fetches("~/now"), example } },
        },
      });
      expect(await fails(wind({ gusts: 12 }))).toBe(
        "It fails on a copy of the store: wind.needs.json: knots: its formula can't be worked out from the values and examples here: can't read .speed of undefined",
      );
      await b.s.writeAsync(1, written(wind()));
      expect((await tried(b)).tested).toContain(
        "What reads these wasn't worked out, as nothing here says what they hold: sources/w (give it an `example`).",
      );
    } finally {
      await b.stop();
    }
  },
);

pgTest(
  "what an assembly's migration changes of the cells is worked out with it, in Preview and approved, and no copy holds a credential's value",
  async () => {
    const { trialSql } = await trialRole();
    const b = await start({ trialSql });
    const p = await owner(b);
    try {
      await add(b, "guests", { json: "1" });
      await add(b, "seats", { formula: "{~/guests} * 2" });
      await b.s.writeAsync(1, {
        doc: "credentials",
        kind: "a-credential",
        fields: { name: "k", host: "k.io", header: "X-K", value: "test-not-a-real-key" },
      });
      await b.s.writeAsync(
        1,
        written({
          "more.migration.sql": `update catboat_cell set value = '3' where path = 'guests';
            insert into catboat_cell (member, path, value) select 1, 'seen', to_json(value)::text from catboat_compute_credential`,
        }),
      );
      const { id, tested, fails } = await tried(b);
      expect([tested, fails]).toEqual([expect.stringContaining("It runs on a copy of the store"), 0]);
      const seen = await p.cells(id);
      expect([seen.guests!.json, seen.seats!.json, seen.seen!.json]).toEqual(["3", "6", '""']);
      p.send({ try: id, shut: 1 });
      await approve(b);
      const live = await cellsOf(b);
      expect([live.guests!.json, live.seats!.json]).toEqual(["3", "6"]);
      expect(live.seen!.json).toStartWith('"sealed.');

      // one that leaves the cells more to work out than may be done is refused as it is tried
      await b.s.writeAsync(
        1,
        written({
          "many.migration.sql": `insert into catboat_cell (member, path, formula) select 1, 'f/' || n, '1' from generate_series(1, 10001) n`,
        }),
      );
      expect((await tried(b)).tested).toContain("that is more to work out than one write may do");
    } finally {
      p.ws.close();
      await b.stop();
    }
  },
);

pgTest("an agent that joins a Preview by another server works its formulas out there", async () => {
  const schema = fresh();
  const [a, b] = [await start({ schema }), await start({ schema })];
  const p = await owner(a);
  try {
    await a.s.writeAsync(1, written({ "wind.needs.json": WIND }));
    const { id } = await tried(a);
    p.send({ try: id, open: "cells" });
    const trial = (await until(() => p.told.find((m) => m.trial), "the page has its Preview")).trial as string;
    const call = async (name: string, args: object) => {
      const res = await fetch(new URL(b.writer, b.server.url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: { name, arguments: { trial, ...args } },
        }),
      });
      const { result } = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
      return { no: !!result.isError, text: result.content.map((c) => c.text).join("\n") };
    };
    const twice = { name: "twice", formula: "{~/wind/knots} * 2", shared: [] };
    expect((await call("add_thing", { doc: "cells", kind: "a-cell", fields: twice })).no).toBe(false);
    expect((await call("read_doc", { doc: "cells" })).text).toContain('"24"');
    await until(() => p.told.some((m) => m.key === "twice" && m.fields?.json === "24"), "the page is told");
  } finally {
    p.ws.close();
    await a.stop();
    await b.stop();
  }
});

pgTest("with compute off, Blank's page has none of it, an agent is told so, and what needs it is refused", async () => {
  const schema = fresh();
  // a store that had it keeps what it held
  const had = await start({ schema });
  await add(had, "guests", { json: "3" });
  await had.stop();
  const b = await start({ schema, compute: false });
  try {
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await fetch(new URL(b.writer, b.server.url), {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      });
      const { result } = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
      return { no: !!result.isError, text: result.content.map((c) => c.text).join("\n") };
    };
    for (const path of ["/", "/boat"]) {
      const html = await (await fetch(new URL(path, b.server.url), { headers: { cookie: `link=${ROOT}` } })).text();
      expect(html).toContain('id="shell-members"');
      for (const id of ["compute-btn", "credentials-btn", "needs-btn", "cells", "credentials", "needs"])
        expect(html).not.toContain(`id="${id}"`);
    }
    expect((await call("read_instructions", {})).text).toContain("Compute is off here");
    const code = { "boat.needs.json": JSON.stringify({ cells: { "boat/wind": { json: 18 } } }) };
    const why = "an assembly has no needs file here, as lists.needs.json: compute is off";
    const refused = await call("add_thing", {
      doc: "assemblies",
      kind: "an-assembly",
      fields: { says: "A boat", code },
    });
    expect([refused.no, refused.text]).toEqual([true, expect.stringContaining(why)]);
    await b.s.writeAsync(1, written({ "a-boat.js": `import "catboat/the-cell";\nexport const boat = 1;` }));
    expect((await tried(b)).tested).toBe(
      "It fails on a copy of the store: a-boat.js imports catboat/the-cell, which shows a member's compute, and there is none here",
    );
    const edited = await call("edit_thing", { doc: "assemblies", kind: "an-assembly", key: 1, fields: { code } });
    expect([edited.no, edited.text]).toEqual([true, expect.stringContaining(why)]);
    expect(await b.s.readAsync(1, "cells")).toEqual([]);
  } finally {
    await b.stop();
  }
  const again = await start({ schema });
  expect((await cellsOf(again)).guests!.json).toBe("3");
  await again.stop();
});

pgTest("a store from before needs is brought forward, and a needs file let in", async () => {
  const schema = fresh();
  const had = await start({ schema, compute: false });
  await had.s.writeAsync(1, written({ "a-boat.js": "export const boat = 1;" }));
  await approve(had);
  await had.stop();
  await sql.unsafe(`alter table "${schema}".catboat_assembly_code
    drop constraint "code name must be like a.sql, a.js, a.css, a.md or a.needs.json",
    add constraint "code name must be like lists.sql, an-item.js or lists.css"
      check (name is not null and name ~ '^[a-z][a-z0-9.-]*\\.(css|js|sql)$')`);
  const b = await start({ schema });
  await b.s.writeAsync(1, written({ "wind.needs.json": WIND }));
  expect((await tried(b)).fails).toBe(0);
  expect((await b.s.readAsync(1, "code")).some((t) => t.key === "a-boat.js")).toBe(true);
  await b.stop();
});

pgTest(
  "a store moved from SQLite brings its members' cells, sources, credentials and needs, and works on",
  async () => {
    const { sqliteToPostgres } = await loadPg();
    const schema = fresh();
    const file = join(dir, "blank.sqlite");
    const b = blank(file, {
      port: 0,
      root: ROOT,
      secret: SECRET,
      store: folder(join(dir, "files")),
      compute: { net },
    });
    const cell = (name: string, fields: object) =>
      b.s.write(1, { doc: "cells", kind: "a-cell", key: null, fields: { name, shared: [], ...fields } });
    cell("guests", { json: "3", shared: ["*"] });
    cell("seats", { formula: "{~/guests} * 2" });
    cell("sources/wind", { json: JSON.stringify({ ...fetches("~/wind"), credential: "k" }) });
    b.s.write(1, {
      doc: "credentials",
      kind: "a-credential",
      key: null,
      fields: { name: "k", host: "api.example.com", header: "X-K", value: "test-not-a-real-key" },
    });
    await until(() => b.s.read(1, "cells").some((t) => t.key === "wind"), "its source is run");
    b.db.run(`insert into catboat_assembly (says, by, approved, approver, version, draft)
    values ('A boat', 1, '2026-01-01T00:00:00Z', 1, 1, 1)`);
    for (const [name, code] of [
      ["a-boat.js", "export const boat = 1;"],
      ["wind.needs.json", JSON.stringify(WIND)],
    ]) {
      b.db.run(`insert into catboat_assembly_code (assembly, name, code) values (1, ?, ?)`, [name!, code!]);
      b.db.run(`insert into catboat_assembly_live (name, assembly, since) values (?, 1, 1)`, [name!]);
    }
    const was = b.s.read(1, "cells");
    await b.server.stop(true);
    await b.s.drain();
    b.db.close();

    const outDir = join(dir, "out");
    const { exported, warnings, cells, credentials } = await sqliteToPostgres(file, sql, { schema, outDir });
    expect([exported.code, cells, credentials]).toEqual([["a-boat.js", "wind.needs.json"], 4, 1]);
    expect(await Bun.file(join(outDir, "wind.needs.json")).json()).toEqual(WIND);
    expect(warnings.filter((w) => !w.includes("catboat_undo"))).toEqual([]);

    const asked: string[] = [];
    const pg = await start({
      schema,
      compute: { net: { ...net, fetch: (_, init) => (asked.push(init.headers["X-K"]!), net.fetch(_, init)) } },
    });
    expect(await pg.s.readAsync(1, "cells")).toEqual(was as never);
    await pg.s.writeAsync(1, { doc: "cells", kind: "a-cell", key: "guests", fields: { json: "4" } });
    expect((await cellsOf(pg)).seats!.json).toBe("8");
    // its source waits out what was left of its wait; asked now, its credential opens with the same `LINK_KEY`
    expect(asked).toEqual([]);
    await pg.s.writeAsync(1, { doc: "cells", kind: "a-cell", key: "sources/wind", fields: { run: true } });
    await until(() => asked.length, "it is asked");
    expect(asked).toEqual(["test-not-a-real-key"]);
    await pg.stop();
  },
);

pgTest("an agent member is shown no needs on PostgreSQL", async () => {
  const schema = fresh();
  const b = await start({ schema });
  await b.s.writeAsync(1, { doc: "members", kind: "a-member", fields: { name: "Bot", agent: 1 } });
  const bot = (await b.s.readAsync(1, "members")).find((m) => (m.fields as { name: string }).name === "Bot")!
    .key as number;
  await b.s.writeAsync(1, written({ "wind.needs.json": JSON.stringify(WIND) }));
  await approve(b);
  expect((await b.s.readAsync(1, "needs")).length).toBeGreaterThan(0);
  expect(await b.s.readAsync(bot, "needs")).toEqual([]);
  await b.stop();
});
