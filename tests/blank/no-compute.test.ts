// Blank where there is no compute, in happy-dom against the real server: an app with a doc of its own that compute says
// too, as one made before compute may, starts as it did, and its page has nothing of compute's; so does one told
// `compute: false`, whose Preview still opens where the store had compute before.
import { afterAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { blank } from "../../examples/blank/server.ts";
import { enter, leave, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-no-compute-${process.pid}`;
const file = `${dir}.sqlite`;
const start = (compute?: false) => blank(file, { port: 0, root: "foo", store: folder(dir), compute });
const html = async (b: ReturnType<typeof blank>, path = "/") =>
  (await fetch(new URL(path, b.server.url), { headers: { cookie: "link=foo" } })).text();
const stop = async (b: ReturnType<typeof blank>) => {
  await b.server.stop(true);
  await b.s.drain();
  b.db.close();
};
const PARTS = ["compute-btn", "credentials-btn", "needs-btn", "cells", "credentials", "needs"];

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm"]) rmSync(`${file}${end}`, { force: true });
});

test("an app with a doc called cells keeps it: Blank starts without compute, says why, and its page has none of it", async () => {
  // approved while compute was off, as by a catboat that had none
  const before = start(false);
  before.db.run(`insert into catboat_assembly (says, by, approved, approver, version, draft)
      values ('Cells of a prison', 1, '2026-01-01T00:00:00Z', 1, 1, 1)`);
  before.db.run(`insert into catboat_assembly_code (assembly, name, code) values (1, 'cells.sql', ?)`, [
    `create view doc_cells (who, doc, kind, key, fields) as select who, 'cells', 'a-room', 1, json_object('n', 7) from asks;`,
  ]);
  before.db.run(`insert into catboat_assembly_live (name, assembly, since) values ('cells.sql', 1, 1)`);
  await stop(before);

  const warned = spyOn(console, "warn").mockImplementation(() => {});
  const b = start();
  expect(warned.mock.calls.map(([w]) => w as string)).toEqual([
    "Compute is off: the app has a doc of its own called cells, which compute has too. Rename the app's doc (its view doc_cells), and the next start has compute.",
  ]);
  warned.mockRestore();
  expect(b.s.read(1, "cells")).toMatchObject([{ kind: "a-room", key: 1, fields: { n: 7 } }]);
  for (const path of ["/", "/somewhere"]) {
    const page = await html(b, path);
    expect(page).toContain('id="shell-members"');
    for (const id of PARTS) expect(page).not.toContain(`id="${id}"`);
  }
  // the page's own code runs on it as it is
  enter(String(b.server.url));
  const page = await html(b);
  document.body.innerHTML = page.slice(page.indexOf(">", page.indexOf("<body")) + 1, page.indexOf("</body>"));
  await import("../../examples/blank/page.ts");
  expect(document.getElementById("assemblies-btn")!.hidden).toBe(true);
  await leave();

  // renamed, the next start has compute, and its page has the way to it
  b.db.run(
    `update catboat_assembly_code set code = replace(replace(code, 'doc_cells', 'doc_rooms'), '''cells''', '''rooms''')`,
  );
  await stop(b);
  const after = start();
  expect(after.s.read(1, "rooms")).toMatchObject([{ kind: "a-room" }]);
  expect(after.s.read(1, "cells")).toEqual([]);
  const whole = await html(after);
  for (const id of PARTS) expect(whole).toContain(`id="${id}"`);
  await stop(after);
});

test("told compute: false, a store that had compute still opens a draft in Preview", async () => {
  const b = start(false);
  expect(b.db.query(`select 1 from sqlite_master where name = 'catboat_cell'`).get()).not.toBeNull();
  b.s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    key: null,
    fields: { says: "One", code: { "a-one.js": "export const one = 1;" } },
  });
  const { id } = b.db.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!;
  const outcome = () =>
    b.db.query<{ tested: string | null }, [number]>(`select tested from catboat_assembly where id = ?`).get(id)?.tested;
  await until(outcome, "the draft, tried");
  expect(outcome()).toStartWith("It runs on a copy of the store");
  const heard: { opened?: number; no?: string }[] = [];
  const ws = new WebSocket(`${String(b.server.url).replace("http", "ws")}live`, {
    // @ts-expect-error Bun’s WebSocket takes headers; the page’s type doesn’t say so
    headers: { cookie: "link=foo", origin: b.server.url.origin },
  });
  ws.onmessage = (e) => void heard.push(JSON.parse(e.data as string) as (typeof heard)[number]);
  await new Promise((open) => (ws.onopen = open));
  ws.send(JSON.stringify({ try: id, open: "code" }));
  await until(() => heard.some((h) => h.opened), "Preview, answered");
  expect(heard.filter((h) => h.no)).toEqual([]);
  ws.close();
  await stop(b);
});
