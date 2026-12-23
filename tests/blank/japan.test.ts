// Japan written into `blank` through the MCP door as one assembly, tried, approved, and rendered live.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { write, written } from "../../examples/assemblies/japan.ts";
import { write as pattern } from "../../examples/assemblies/patterns.ts";
import { blank } from "../../examples/blank/server.ts";
import { approve, browser, enter, leave, sockets, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-blank-japan-${process.pid}`;
const { db, server, s, writer } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) });
const door = `http://localhost:${server.port}${writer}`;
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;

async function tried(told: string) {
  const [made] = JSON.parse(told) as { key: number }[];
  return until(async () => {
    const all = s.open(1, "assemblies");
    s.close(1, ["assemblies"]);
    const fields = all.find((a) => a.key === made!.key)!.fields!;
    return fields.tested != null ? fields : undefined;
  }, "the assembly, tried");
}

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
  for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("Japan assembly passes trial, approves live on blank, and serves its three seeded decks", async () => {
  await until(() => sockets.at(-1)?.readyState === WebSocket.OPEN, "socket open");
  const { says, code } = await written();
  expect(Object.keys(code)).toEqual(
    expect.arrayContaining(["japan.migration.sql", "japan.sql", "home-page.js", "deck-page.js", "japan.css"]),
  );
  // each script it imports comes with it, the dragging it shares with Calendar too
  const imports = Object.values(code).flatMap((text) => [...text.matchAll(/(?:from|import) "\.\/([\w-]+\.js)"/g)]);
  expect(imports.map(([, file]) => file!)).toContain("week-and-month.js");
  for (const [, file] of imports) expect(Object.keys(code)).toContain(file!);
  // its styles come whole, with those it shares with the other examples and with Calendar
  expect(code["japan.css"]).not.toContain("@import");
  expect(code["japan.css"]).toContain("::part(week-head)");
  expect(await tried(await write(door))).toMatchObject({
    says,
    tested: expect.stringContaining(
      "It runs on a copy of the store, and a start after it. No row is lost. New tables: card, deck. Its doc views",
    ),
  });

  const reload = spyOn(location, "reload").mockImplementation(() => {});
  await approve();
  await until(() => $("#list")?.children.length === 3, "three Japan decks rendered");
  location.hash = "#/deck/1";
  await until(() => $(`#here > the-deck[key="1"]`), "Kyoto deck opened");
  expect(reload).not.toHaveBeenCalled();
  reload.mockRestore();
});

test("a pattern goes in beside it, and each says its own words to an agent (review 096, finding 18)", async () => {
  const written = await tried(await pattern(door, "poll"));
  expect([written.fails, written.tested]).toEqual([0, expect.stringContaining("No row is lost.")]);
  const told = (written.code as Record<string, string>)["instructions.sql"];
  for (const words of ["You are co-planning", "'japan'", "'poll'"]) expect(told).toContain(words);
});
