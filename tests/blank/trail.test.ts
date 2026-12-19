// `blank` with `TRAIL=1` enabled: records human and agent writes, shows the Trail popover only to auditors once
// writes exist, and clears `catboat_trail` on assembly trial copies.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import type { CatboatDoc } from "catboat/doc";
import { folder } from "catboat/files";

import { write } from "../../examples/assemblies/lists.ts";
import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, part, sockets, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-blank-trail-${process.pid}`;
const prev = process.env.TRAIL;
process.env.TRAIL = "1";
const { db, server, s, writer } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) });
if (prev === undefined) delete process.env.TRAIL;
else process.env.TRAIL = prev;

const door = `http://localhost:${server.port}${writer}`;
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const all = (q: string) => [...document.querySelectorAll(q)];

beforeAll(async () => {
  enter(`http://localhost:${server.port}/`);
  const html = await Bun.file(new URL("../../examples/blank/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.lastIndexOf("<script"));
  browser.link = "foo";
  await import("../../examples/blank/page.ts");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm", ".pid"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("TRAIL=1 enables the audit trail in blank, hides it from non-auditors, and empties it on Try copies", async () => {
  await until(() => sockets.at(-1)?.readyState === WebSocket.OPEN, "the page's socket");
  expect($("#trail-btn").hidden).toBe(true);

  // an agent assembly write appears in the Trail popover with its new key and unhides the Trail button
  await write(door);
  await until(() => all("#trail > a-write").length === 1, "the assembly write in trail");
  expect($("#trail-btn").hidden).toBe(false);
  expect([
    part($("#trail > a-write"), "who").textContent,
    part($("#trail > a-write"), "via").textContent,
    $("#trail > a-write").getAttribute("data-target"),
  ]).toEqual(["Root", "via Writer", "1"]);

  await until(
    () =>
      (db.query<{ tested: string | null }, []>(`select tested from catboat_assembly where id = 1`).get() ?? {}).tested,
    "the assembly trial",
  );
  // a Try frame copy starts with an empty trail and writes inside it never touch the live trail
  const tried: Record<string, unknown>[] = [];
  const hear = (e: Event) => tried.push((e as CustomEvent).detail);
  addEventListener("try", hear);
  const trailBefore = db.query<{ n: number }, []>(`select count(*) n from catboat_trail`).get()!.n;
  expect(await $<CatboatDoc>("#assemblies").say({ try: 1, open: "trail" })).toBe(true);
  await until(() => tried.some((m) => m.doc === "trail" && m.opened === 1), "the copy's trail");
  expect(tried.filter((m) => m.doc === "trail" && m.kind === "a-write")).toEqual([]);
  expect(
    await $<CatboatDoc>("#assemblies").say({ try: 1, doc: "lists", kind: "a-list", fields: { name: "Try" }, mark: 9 }),
  ).toBe(true);
  await until(() => tried.some((m) => m.done === 9), "the trial write");
  expect(db.query<{ n: number }, []>(`select count(*) n from catboat_trail`).get()!.n).toBe(trailBefore);
  removeEventListener("try", hear);

  // a non-auditor member sees nothing in trail
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  expect(s.read(2, "trail")).toEqual([]);
});

test("TRAIL values other than '1' (such as 'false' or 'off') leave blank's trail off", async () => {
  const saved = process.env.TRAIL;
  try {
    for (const value of ["false", "off", "0", ""]) {
      process.env.TRAIL = value;
      const run = blank(":memory:", { port: 0, root: "foo", store: folder(`${dir}-${value || "empty"}`) });
      expect(run.db.query(`select 1 from sqlite_master where name = 'catboat_trail'`).get()).toBeNull();
      await run.server.stop(true);
      run.db.close();
    }
  } finally {
    if (saved === undefined) delete process.env.TRAIL;
    else process.env.TRAIL = saved;
  }
});
