// The blank page, in happy-dom, against the real server: lists is written into it through the door, as
// views; its writer's member has them at once, and everyone once the first member approves.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import type { LightsailDoc } from "lightsail/doc";
import { folder } from "lightsail/files";

import { write, written } from "../../examples/blank/lists.ts";
import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, part, sockets, type, until } from "../dom.ts";

const dir = `${tmpdir()}/lightsail-blank-${process.pid}`;
const { db, server, s, writer } = blank(`${dir}.sqlite`, 0, "foo", folder(dir));
const door = `http://localhost:${server.port}${writer}`;
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const all = (q: string) => [...document.querySelectorAll(q)];
const mine = (me: number, doc: string) => {
  const things = s.open(me, doc);
  s.close(me, [doc]);
  return things;
};
/** What an agent asks of the door, and what it's told. */
async function agent(name: string, args: object) {
  const res = await fetch(door, {
    method: "POST",
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
  });
  return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
}

beforeAll(async () => {
  enter(`http://localhost:${server.port}/`);
  const html = await Bun.file(new URL("../../examples/blank/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("<script"));
  browser.link = "foo";
  await import("../../examples/blank/page.ts");
});
afterAll(async () => {
  await leave();
  server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("the page is blank: nothing of lists is in it, and a refusal is said", async () => {
  await until(() => sockets.at(-1)?.readyState === WebSocket.OPEN, "the page's socket");
  expect([all("nav, main").length, all("a-view, a-draft").length]).toEqual([0, 0]);
  $<LightsailDoc>("#views").write("a-view", null, { name: "Lists", code: "" });
  await until(() => $("#no").textContent, "the refusal");
  expect($("#no").textContent).toBe("a view is named as page.html, lists.css or an-item.js");
});

test("lists is written through the door, and its writer's member has it at once", async () => {
  expect(await write(door)).toEqual((await written()).map((v) => `${v.name}: written`));
  await until(() => all("a-draft").length === 8 && $("#new-list"), "lists, drawn");
  expect(all("a-draft").map((d) => `${d.getAttribute("name")} ${part(d, "whose").textContent}`)).toEqual([
    "page.html Root, by Writer",
    "lists.css Root, by Writer",
    "a-list.js Root, by Writer",
    "the-list.js Root, by Writer",
    "an-item.js Root, by Writer",
    "a-share.js Root, by Writer",
    "a-member.js Root, by Writer",
    "page.js Root, by Writer",
  ]);
  // it is lists: a list is made, opened, and an item ticked, by what was written
  type($<HTMLInputElement>("#new-list"), "Shopping");
  await until(() => $("#lists > a-list"), "the list");
  expect(part($("#lists > a-list"), "words").textContent).toBe("Shopping");
  location.hash = "#list/1";
  await until(() => $("#list > the-list"), "the list, open");
  type($<HTMLInputElement>("#new-item"), "bread");
  await until(() => $("#list > an-item"), "the item");
  part($("#list > an-item"), "toggle").click();
  await until(() => $("#list > an-item").getAttribute("done") === "1", "the tick");
  // written twice, the same drafts
  expect((await write(door)).length).toBe(8);
  expect(mine(1, "drafts").length).toBe(8);
});

test("nobody else has it until the first member approves; then everyone does", async () => {
  type($<HTMLInputElement>("#new-member"), "Sam");
  await until(() => all("#members > a-member").length === 2, "Sam");
  expect([mine(2, "views"), mine(2, "drafts").length]).toEqual([[], 8]);
  // Sam may try one, and may not approve it; nor may the agent that wrote it
  s.write(2, { doc: "drafts", kind: "a-draft", id: 1, body: { trying: 1 } });
  expect(mine(2, "views").map((v) => v.id)).toEqual(["page.html"]);
  expect(() => s.write(2, { doc: "drafts", kind: "a-draft", id: 1, body: { approved: 1 } })).toThrow(
    "the first member approves what is everyone's",
  );
  expect(await agent("edit_thing", { doc: "drafts", kind: "a-draft", id: 1, body: { approved: 1 } })).toBe(
    "approving is a person's",
  );

  const reload = spyOn(location, "reload").mockImplementation(() => {});
  for (let n = 8; n; n--) {
    part($("#drafts > a-draft"), "approve").click();
    await until(() => all("#drafts > a-draft").length === n - 1, "a draft approved");
  }
  expect(
    mine(2, "views")
      .map((v) => v.id)
      .sort(),
  ).toEqual((await written()).map((v) => v.name).sort());
  // what Root had as drafts is what is everyone's: nothing on the page is drawn again
  expect([reload.mock.calls.length, $("#lists > a-list").getAttribute("name")]).toEqual([0, "Shopping"]);
  reload.mockRestore();
});

test("a view changed is a draft again: how it looks at once, what it runs by loading the page again", async () => {
  const looks = () => all("style").map((s) => s.textContent);
  const was = looks();
  expect(await agent("read_skill", {})).toContain("## The page itself");
  await agent("edit_thing", {
    doc: "views",
    kind: "a-view",
    id: "lists.css",
    body: { code: "a-list { font-style: italic }", says: "Lists are named in italics." },
  });
  await until(() => looks()[0] === "a-list { font-style: italic }", "the look, changed");
  expect(part($("#drafts > a-draft"), "says").textContent).toBe("Lists are named in italics.");
  // not tried, the page has what is everyone's; and its writer takes the draft away
  part($("#drafts > a-draft"), "try").click();
  await until(() => looks()[0] === was[0], "the look, as it was");
  part($("#drafts > a-draft"), "drop").click();
  await until(() => !$("#drafts > a-draft"), "the draft, gone");

  const reload = spyOn(location, "reload").mockImplementation(() => {});
  await agent("edit_thing", { doc: "views", kind: "a-view", id: "a-list.js", body: { code: "// nothing" } });
  await until(() => reload.mock.calls.length, "the page loaded again");
  reload.mockRestore();
});

test("started again, the store has what was written, and the writer's link is the one it was", () => {
  const again = blank(`${dir}.sqlite`, 0, "foo", folder(dir));
  expect(again.writer).toBe(writer);
  expect(again.s.open(2, "views").length).toBe(8);
  again.server.stop(true);
  again.db.close();
  // anywhere else the writer's link is said, as the first member's is: twice over, it is the one link
  const whose = [1, 2].map(() => {
    const told = blank(`${dir}.sqlite`, 0, "foo", folder(dir), "quill");
    told.server.stop(true);
    const who = [told.writer, told.s.who("quill", true)];
    told.db.close();
    return who;
  });
  expect(whose[0]![1]).toStartWith("agent/");
  expect(whose).toEqual([whose[0]!, whose[0]!]);
});
