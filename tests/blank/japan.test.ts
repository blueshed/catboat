// Japan written into `blank` through the MCP door as one assembly, tried, approved, and rendered live.
import { beforeAll, expect, spyOn, test } from "bun:test";

import { write, written } from "../../examples/assemblies/japan.ts";
import { write as pattern } from "../../examples/assemblies/patterns.ts";
import { approve, sockets, until } from "../dom.ts";
import { opened, started } from "./started.ts";

const { at, door, tried } = started("japan");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;

beforeAll(() => opened(`${at}/`));

test("Japan assembly passes trial, approves live on blank, and serves its three seeded decks", async () => {
  await until(() => sockets.at(-1)?.readyState === WebSocket.OPEN, "socket open");
  const { says, code } = await written();
  expect(Object.keys(code)).toEqual(
    expect.arrayContaining(["japan.migration.sql", "japan.sql", "home-page.js", "deck-page.js", "japan.css"]),
  );
  // each script it imports comes with it, the dragging it shares with Calendar too
  const imports = Object.values(code).flatMap((text) => [...text.matchAll(/(?:from |import ?)"\.\/([\w-]+\.js)"/g)]);
  expect(imports.map(([, file]) => file!)).toContain("week-and-month.js");
  for (const [, file] of imports) expect(Object.keys(code)).toContain(file!);
  // its styles come whole, with those it shares with the other examples and with Calendar
  expect(code["japan.css"]).not.toContain("@import");
  expect(code["japan.css"]).toContain("::part(week-head)");
  expect(await tried(await write(door))).toMatchObject({
    says,
    tested: expect.stringContaining(
      "It runs on a copy of the store, and a start after it. No row is lost. New tables: card, deck.\n",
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

test("a pattern goes in beside it, and each says its own words to an agent", async () => {
  const written = await tried(await pattern(door, "poll"));
  expect([written.fails, written.tested]).toEqual([0, expect.stringContaining("No row is lost.")]);
  const told = (written.code as Record<string, string>)["instructions.sql"];
  for (const words of ["You are co-planning", "'japan'", "'poll'"]) expect(told).toContain(words);
});
