// The blank page, in happy-dom, against the real server: lists is written into it through the door, as one
// change, its SQL and all; its writer's member has it at once, and everyone once the first member approves.
// Then aisles: a column, its SQL and an item's row, in one change, approved as one.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import type { LightsailDoc } from "lightsail/doc";
import { folder } from "lightsail/files";
import { members } from "lightsail/members";

import { write as aisles } from "../../examples/blank/aisles.ts";
import { write, written } from "../../examples/blank/lists.ts";
import { blank } from "../../examples/blank/server.ts";
import lists from "../../examples/lists/lists.sql" with { type: "text" };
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
  // what it has of its own: who's in, as an avatar in the corner, and no draft waiting
  const corner = $("#shell-members");
  await until(() => part(corner, "avatar").outerHTML.includes("--hue"), "who's in, in their colour");
  expect(part(corner, "avatar").outerHTML).toBe(`<span title="Root" part="avatar" style="--hue: var(--m1);">R</span>`);
  expect($("#drafts-btn").hidden).toBe(true);
  expect(s.list(1)).toEqual(["members", "views"]);
  $<LightsailDoc>("#drafts").write("a-draft", null, { code: { Lists: "" } });
  await until(() => $("#no").textContent, "the refusal");
  expect($("#no").textContent).toBe(
    "a view is named as page.html, lists.css, an-item.js, lists.sql, aisles.step.sql or lists.md",
  );
});

test("lists is written through the door in one call, and is on nobody's page until it is approved", async () => {
  // aisles before lists has nothing to go in, and says so
  await expect(aisles(door)).rejects.toThrow("there are no lists to put aisles in");
  const { says, code } = await written();
  expect(Object.keys(code)).toEqual([
    "lists.sql",
    "lists.md",
    "page.html",
    "lists.css",
    "a-list.js",
    "the-list.js",
    "an-item.js",
    "a-share.js",
    "page.js",
  ]);
  expect(JSON.parse(await write(door))).toMatchObject([{ kind: "a-draft", body: { says, by: "Root", via: "Writer" } }]);
  await until(() => all("a-draft").length === 1, "the change, shown");
  expect([$("#drafts-btn").hidden, $("#drafts-btn").textContent]).toEqual([false, "1 draft"]);
  expect($("#new-list")).toBeNull();
  // tried, it is a copy's: what the frame asks goes on the page's socket, and what comes back is the frame's
  const tried: Record<string, unknown>[] = [];
  const hear = (e: Event) => tried.push((e as CustomEvent).detail);
  addEventListener("try", hear);
  expect(await $<LightsailDoc>("#drafts").say({ try: 1, open: "views" })).toBe(true);
  await until(() => tried.length, "the copy's views");
  expect(tried[0]).toMatchObject({ try: 1, doc: "views", kind: "a-view" });
  removeEventListener("try", hear);
  expect(part($("a-draft"), "tried").textContent).toBe(
    "It runs on a copy of the store, and a start after it. No row is lost. New tables: item, list, share.",
  );
  // its SQL isn't everyone's yet: nothing of lists is kept, or said, until it is approved
  expect(db.query(`select 1 from sqlite_master where name = 'list'`).get()).toBeNull();
  expect(await agent("read_skill", {})).not.toContain("Lists, shared by their maker.");
});

test("nobody else has it, and nothing of it is kept, until the first member approves; then everyone has it", async () => {
  // invited from the corner, before the page has anything else
  type(part<HTMLInputElement>($("#shell-members"), "invite"), "Sam");
  await until(() => all("#members > a-member").length === 2, "Sam");
  const theirs = (me: number) => mine(me, "views").filter((v) => v.kind === "a-view");
  expect([theirs(2), mine(2, "drafts").length]).toEqual([[], 1]);
  // Sam may not approve it; nor may the agent that wrote it
  expect(() => s.write(2, { doc: "drafts", kind: "a-draft", id: 1, body: { approved: 1 } })).toThrow(
    "the first member approves what is everyone's",
  );
  expect(await agent("edit_thing", { doc: "drafts", kind: "a-draft", id: 1, body: { approved: 1 } })).toBe(
    "approving is a person's",
  );

  const reload = spyOn(location, "reload").mockImplementation(() => {});
  part($("#drafts > a-draft"), "approve").click();
  await until(() => !$("#drafts > a-draft") && $("#new-list"), "the change, approved, and drawn");
  expect(theirs(2).length).toBe(9);
  expect(await agent("read_skill", {})).toContain("Lists, shared by their maker.");
  // it is lists: a list is made, opened, and an item ticked, by what was written
  type($<HTMLInputElement>("#new-list"), "Shopping");
  await until(() => $("#lists > a-list"), "the list");
  expect(part($("#lists > a-list"), "words").textContent).toBe("Shopping");
  location.hash = "#list/1";
  await until(() => $("#list > the-list"), "the list, open");
  type($<HTMLInputElement>("#new-item"), "milk");
  await until(() => $("#list > an-item"), "the item");
  part($("#list > an-item"), "toggle").click();
  await until(() => $("#list > an-item").getAttribute("done") === "1", "the tick");
  // approved, it is drawn where it is: the page isn't loaded again
  expect(reload.mock.calls.length).toBe(0);
  reload.mockRestore();
});

test("aisles: an aisle holds its items, in one change; an item is put in one, and told where it stands", async () => {
  // as `bun run blank:aisles <door>` writes it: lists' SQL read from the store, and aisles beside it
  const told = await aisles(door);
  expect(JSON.parse(told)[0].body.tried).toBe(
    "It runs on a copy of the store, and a start after it. No row is lost. New tables: aisle.",
  );
  // approved: an item's element is new (its aisle beside it), and what ran can't be taken back, so the page
  // is loaded again to run it (a browser does; here, it is asked for)
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  part($("#drafts > a-draft"), "approve").click();
  await until(() => !$("#drafts > a-draft") && customElements.get("an-aisle"), "aisles, approved");
  expect(reload).toHaveBeenCalledTimes(1);
  reload.mockRestore();
  // milk put in dairy, by the aisle's name: an aisle is made, and milk is in it
  const milk = $("#list > an-item");
  s.write(1, { doc: "list/1", kind: "an-item", id: 1, body: { aisle: "dairy" } });
  await until(() => $("#list > an-aisle > an-item"), "milk, in dairy");
  // moved from the top into what holds it, the same element, and never told gone
  expect($("#list > an-item")).toBeNull();
  expect($("#list > an-aisle > an-item")).toBe(milk);
  expect([
    $("#list > an-aisle").getAttribute("name"),
    part<HTMLInputElement>($("#list > an-aisle"), "name").value,
  ]).toEqual(["dairy", "dairy"]);
  // ticked where it stands: milk alone is told, and the aisle stays as it is
  const aisle = $("#list > an-aisle");
  part($("#list > an-aisle > an-item"), "toggle").click();
  await until(() => $("#list > an-aisle > an-item").getAttribute("done") === "0", "milk, unticked");
  expect($("#list > an-aisle")).toBe(aisle);
  // the aisle named where it stands
  const name = part<HTMLInputElement>(aisle, "name");
  name.value = "Chilled";
  name.dispatchEvent(new Event("change"));
  await until(() => aisle.getAttribute("name") === "Chilled", "the aisle, named");
  // an agent reads it as the view says it, and edits milk by its own kind and id
  const read = JSON.parse(await agent("read_doc", { doc: "list/1" })) as { kind: string; body: any }[];
  expect(read.find((t) => t.kind === "an-aisle")!.body.items.map((i: any) => i.body.text)).toEqual(["milk"]);
  await agent("edit_thing", { doc: "list/1", kind: "an-item", id: 1, body: { text: "oat milk" } });
  await until(() => $("#list > an-aisle > an-item").getAttribute("text") === "oat milk", "oat milk");
  // the same again changes nothing, and the door says so of a held thing as of any: it is there
  expect(await agent("edit_thing", { doc: "list/1", kind: "an-item", id: 1, body: { text: "oat milk" } })).toBe(
    "nothing changed: it is already so, or those fields are read, not written",
  );
  // the list opened again: milk in its aisle, and not at the top too
  const list = $("#list");
  list.setAttribute("doc", "lists");
  await until(() => $("#list > a-list"), "another document");
  list.setAttribute("doc", "list/1");
  await until(() => $("#list > an-aisle > an-item"), "the list, again");
  expect([...list.querySelectorAll("an-item")].map((i) => i.parentElement!.localName)).toEqual(["an-aisle"]);
  expect(
    mine(2, "views")
      .filter((v) => v.kind === "a-view")
      .map((v) => v.id),
  ).toContain("an-aisle.js");
});

test("started again, the store has what was written, and the writer's link is the one it was", () => {
  const again = blank(`${dir}.sqlite`, 0, "foo", folder(dir));
  expect(again.writer).toBe(writer);
  expect(again.s.open(1, "list/1").find((t) => t.kind === "an-aisle")?.body).toMatchObject({
    name: "Chilled",
    items: [{ kind: "an-item", id: 1, body: { text: "oat milk" } }],
  });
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

test("a store from before blank borrowed nothing keeps lists, as a change of its own", () => {
  const old = `${dir}-old.sqlite`;
  const clear = () => ["", "-wal", "-shm"].forEach((end) => rmSync(`${old}${end}`, { force: true }));
  clear();
  const was = new Database(old);
  // as blank's were: who's in, lists' tables, and views kept one at a time
  members(was, lists, { root: "foo" });
  was.run(`create table view_code (id integer primary key, name, code, says, by, via, at, approved, approver);
    create table view_try (member, name, draft);`);
  was.close();
  const it = blank(old, 0, "foo", folder(dir));
  expect(it.db.query(`select name from view_live`).all()).toEqual([{ name: "lists.sql" }]);
  it.server.stop(true);
  it.db.close();
  clear();
});
