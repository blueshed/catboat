// The dungeon's page (`examples/assemblies/dungeon/`), written into the blank page through its door as a pattern,
// approved, and opened at /dungeon in happy-dom against the real server: a calling chosen, a step by a key and by the
// pad, a door opened by stepping into it, a key typed in a field left to the field, a roll, a whisper, and beginning
// again asked in the page's own dialog. Its rules are walked in `patterns.test.ts`.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { write } from "../../examples/assemblies/patterns.ts";
import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, part, states, type, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-blank-dungeon-${process.pid}`;
const { db, server, s, writer } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) });
const at = `http://localhost:${server.port}`;
const $ = (q: string) => document.querySelector(q) as HTMLElement;
/** My hero on the board, and where it stands. */
const me = () => $(`#board a-piece[data-mine="1"]`);
const where = () => `${me()?.getAttribute("data-x")},${me()?.getAttribute("data-y")}`;
const key = (name: string, from: EventTarget = window) =>
  from.dispatchEvent(new KeyboardEvent("keydown", { key: name, bubbles: true, composed: true }));
/** The tale's lines, newest first. */
const tale = () => [...document.querySelectorAll("#tale > a-line")].map((l) => l.getAttribute("data-text"));

beforeAll(async () => {
  const told = await write(`${at}${writer}`, "dungeon");
  const { key } = (JSON.parse(told) as { key: number }[])[0]!;
  await until(() => db.query(`select 1 from catboat_assembly where id = ? and tested is not null`).get(key), "tested");
  // approved by the first member, as a person approves it on their page
  s.write(1, { doc: "assemblies", kind: "an-assembly", key, fields: { approve: { draft: 1, version: 0 } } });
  s.close(1, ["assemblies"]);
  s.write(1, { doc: "members", kind: "a-member", key: 1, fields: { name: "Peter" } });

  browser.link = "foo";
  enter(`${at}/dungeon`);
  const html = await (await fetch(`${at}/dungeon`, { headers: { cookie: "link=foo" } })).text();
  document.body.innerHTML = html.slice(html.indexOf(">", html.indexOf("<body")) + 1, html.indexOf("</body>"));
  await import("../../examples/blank/page.ts");
  await until(() => $("#hero > my-hero")?.shadowRoot, "who am I");
  await until(() => [...document.querySelectorAll("catboat-doc")].every((d) => states.get(d)?.has("in")), "its docs");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("before I step in, the callings to choose from, and nothing on the board; one chosen, I am at the stairs", async () => {
  const hero = $("#hero > my-hero");
  expect(hero.getAttribute("data-in")).toBe("0");
  expect(part(hero, "sprite").hasAttribute("src")).toBe(false);
  expect(document.querySelectorAll("#board > a-square")).toHaveLength(0);
  part(hero, "choose").querySelector<HTMLButtonElement>(`button[value="knight"]`)!.click();
  await until(() => me(), "my knight");
  expect(where()).toBe("1,1");
  expect(part(hero, "words").textContent).toBe("Peter the Knight");
  expect(part(hero, "chamber").textContent).toBe("Entry Hall");
  expect(part(hero, "sprite").getAttribute("src")).toStartWith("data:image/svg+xml");
  // the stairs hold me; a torch stands in the hall, and says so
  expect(me().parentElement!.getAttribute("key")).toBe("1,1");
  expect($(`#board a-square[key="4,1"]`).title).toBe("A torch");
});

test("a key or the pad steps me; a key typed in a field is the field's", async () => {
  key("ArrowDown");
  await until(() => where() === "1,2", "a step down");
  expect(me().parentElement!.getAttribute("key")).toBe("1,2");
  $(`#pad [aria-label="Right"]`).click();
  await until(() => where() === "2,2", "a step right");
  // a d typed in what I say is a letter, not a step right: the step down after it lands below where I was
  key("d", $("#say"));
  key("ArrowDown");
  await until(() => where() !== "2,2", "a step");
  expect(where()).toBe("2,3");
});

test("stepping into a shut door opens it; R rolls; a whisper is the master's alone, and marked so", async () => {
  key("ArrowUp");
  await until(() => where() === "2,2", "back up");
  for (const x of [3, 4]) {
    key("ArrowRight");
    await until(() => where() === `${x},2`, `at ${x},2`);
  }
  const door = $(`#board a-square[key="5,2"]`);
  expect(door.title).toBe("A shut door: step into it to open it");
  key("ArrowRight");
  await until(() => door.getAttribute("data-open") === "1", "the door open");
  expect(where()).toBe("4,2");
  key("r");
  await until(() => tale()[0]?.startsWith("Peter rolls a d20: "), "a roll");
  expect($("#tale > a-line").getAttribute("data-tone")).toBe("roll");
  ($("#whisper") as HTMLInputElement).click();
  type($("#say") as HTMLInputElement, "I listen at the door");
  await until(() => tale()[0] === "Peter, to the master: I listen at the door", "the whisper");
  expect($("#tale > a-line").getAttribute("data-whisper")).toBe("1");
});

test("beginning again is asked in the page's own dialog, and done only if so answered", async () => {
  const sure = $("#sure") as HTMLDialogElement;
  $("#again").click();
  expect(sure.open).toBe(true);
  sure.close("");
  expect(tale()).not.toContain("The dungeon begins again.");
  $("#again").click();
  sure.close("yes");
  await until(() => tale()[0] === "The dungeon begins again.", "begun again");
  await until(() => where() === "1,1", "at the stairs");
});
