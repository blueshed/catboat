// Japan written into `blank` through the MCP door as one assembly, tried, approved, and rendered live.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { write, written } from "../../examples/assemblies/japan.ts";
import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, part, sockets, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-blank-japan-${process.pid}`;
const { db, server, s, writer } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) });
const door = `http://localhost:${server.port}${writer}`;
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;

async function tried(told: string) {
  const [made] = JSON.parse(told) as { key: number }[];
  for (let i = 0; i < 200; i++) {
    const all = s.open(1, "assemblies");
    s.close(1, ["assemblies"]);
    const fields = all.find((a) => a.key === made!.key)!.fields!;
    if (fields.tested != null) return fields;
    await Bun.sleep(5);
  }
  throw new Error("timed out waiting for assembly trial");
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
  expect(await tried(await write(door))).toMatchObject({
    says,
    tested: expect.stringContaining(
      "It runs on a copy of the store, and a start after it. No row is lost. New tables: card, deck. Its doc views",
    ),
  });

  await until(
    () =>
      $("#assemblies > an-assembly") && !part<HTMLButtonElement>($("#assemblies > an-assembly"), "approve").disabled,
    "assembly tested and ready to approve",
  );
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  part($("#assemblies > an-assembly"), "approve").click();
  await until(() => $("#list")?.children.length === 3, "three Japan decks rendered");
  location.hash = "#/deck/1";
  await until(() => $(`#here > the-deck[key="1"]`), "Kyoto deck opened");
  expect(reload).not.toHaveBeenCalled();
  reload.mockRestore();
});
