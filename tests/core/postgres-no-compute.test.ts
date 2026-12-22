// Compute runs on SQLite alone: on real PostgreSQL (`POSTGRES_URL`), Blank's page has nothing of it, an assembly that
// needs it is refused in words that say so, an agent is told before it writes one, and a move from SQLite says which
// cells and needs it leaves behind.
import { afterAll, expect, test } from "bun:test";
import { randomBytes } from "node:crypto";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { SQL } from "bun";
import { folder } from "catboat/files";

import page from "../../examples/blank/index.html";
import { blank } from "../../examples/blank/server.ts";

const POSTGRES_URL = process.env.POSTGRES_URL;
const pgTest = POSTGRES_URL ? test : test.skip;
const sql = POSTGRES_URL ? new SQL(POSTGRES_URL) : (undefined as unknown as SQL);
const loadPg = () => import("../../src/postgres.ts");
const schemas = [0, 1].map(() => `cb_none_${randomBytes(6).toString("hex")}`);
const dir = mkdtempSync(join(tmpdir(), "catboat-pg-no-compute-"));
const NEEDS = JSON.stringify({ cells: { "boat/most_wind": { json: 18 } } });

afterAll(async () => {
  rmSync(dir, { recursive: true, force: true });
  if (!POSTGRES_URL) return;
  for (const schema of schemas) await sql.unsafe(`drop schema if exists "${schema}" cascade`);
  await sql.close();
});

pgTest(
  "Blank on PostgreSQL has nothing of compute at its page, and says there is none where an agent asks",
  async () => {
    const { blankPostgres } = await loadPg();
    const b = await blankPostgres(sql, page, { port: 0, schema: schemas[0], root: "root-none" });
    const at = String(b.server.url).replace(/\/$/, "");
    const call = async (name: string, args: Record<string, unknown>) => {
      const res = await fetch(`${at}${b.writer}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
      });
      const { result } = (await res.json()) as { result: { isError?: boolean; content: { text: string }[] } };
      return { no: !!result.isError, text: result.content.map((c) => c.text).join("\n") };
    };
    for (const path of ["/", "/boat"]) {
      const html = await (await fetch(`${at}${path}`, { headers: { cookie: "link=root-none" } })).text();
      expect(html).toContain('id="shell-members"');
      for (const id of ["compute-btn", "credentials-btn", "needs-btn", "cells", "credentials", "needs"])
        expect(html).not.toContain(`id="${id}"`);
    }
    expect((await call("read_instructions", {})).text).toContain("There is no compute on PostgreSQL");
    const add = (code: Record<string, string>) =>
      call("add_thing", { doc: "assemblies", kind: "an-assembly", fields: { says: "A boat", code } });
    const why = "and not lists.needs.json: there is no compute on PostgreSQL";
    const refused = await add({ "boat.needs.json": NEEDS });
    expect([refused.no, refused.text]).toEqual([true, expect.stringContaining(why)]);
    // and one that is written without, then given it
    expect((await add({ "a-boat.js": "export const boat = 1;" })).no).toBe(false);
    const edited = await call("edit_thing", {
      doc: "assemblies",
      kind: "an-assembly",
      key: 1,
      fields: { code: { "a-boat.js": "export const boat = 1;", "boat.needs.json": NEEDS } },
    });
    expect([edited.no, edited.text]).toEqual([true, expect.stringContaining(why)]);
    expect(await b.s.readAsync(1, "cells")).toEqual([]);
    // nor does a web component import what shows compute
    await add({ "a-cell-of-it.js": `import "catboat/the-cell";\nexport const boat = 1;` });
    let tested: string | null = null;
    for (const end = Date.now() + 4_000; tested == null && Date.now() < end; await Bun.sleep(20)) {
      const [last] = (await sql.unsafe(
        `select tested from "${schemas[0]}".catboat_assembly order by id desc limit 1`,
      )) as { tested: string | null }[];
      tested = last!.tested;
    }
    expect(tested).toBe(
      "It fails on a copy of the store: a-cell-of-it.js imports catboat/the-cell, which shows a member's compute, and there is none here",
    );
    await b.stop();
  },
);

pgTest("a move from SQLite says which cells, credentials and needs it leaves behind", async () => {
  const { sqliteToPostgres } = await loadPg();
  const file = join(dir, "blank.sqlite");
  const b = blank(file, { port: 0, root: "root-none", store: folder(join(dir, "files")) });
  b.s.write(1, { doc: "cells", kind: "a-cell", key: null, fields: { name: "guests", json: "3", shared: [] } });
  b.s.write(1, {
    doc: "cells",
    kind: "a-cell",
    key: null,
    fields: { name: "seats", formula: "{~/guests} * 2", shared: [] },
  });
  b.db.run(`insert into catboat_assembly (says, by, approved, approver, version, draft)
    values ('A boat', 1, '2026-01-01T00:00:00Z', 1, 1, 1)`);
  for (const [name, code] of [
    ["a-boat.js", "export const boat = 1;"],
    ["boat.needs.json", NEEDS],
  ]) {
    b.db.run(`insert into catboat_assembly_code (assembly, name, code) values (1, ?, ?)`, [name!, code!]);
    b.db.run(`insert into catboat_assembly_live (name, assembly, since) values (?, 1, 1)`, [name!]);
  }
  await b.server.stop(true);
  await b.s.drain();
  b.db.close();
  const outDir = join(dir, "out");
  const { exported, warnings } = await sqliteToPostgres(file, sql, { schema: schemas[1], outDir });
  expect(exported.code).toEqual(["a-boat.js"]);
  expect(await Bun.file(join(outDir, "places.json")).json()).toEqual(["a-boat.js"]);
  expect(warnings).toEqual([
    "left behind 2 row(s) of catboat_cell, which isn't moved",
    "left behind 2 row(s) of catboat_undo, which isn't moved",
    "left behind boat.needs.json: there is no compute on PostgreSQL",
  ]);
});
