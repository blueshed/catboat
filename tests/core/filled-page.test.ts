// A page that arrives filled from the server: matching rev keeps its children untouched; stale rev empties
// them and leaves no thing that has gone; quotes and angle brackets arrive as text, not markup.
import { afterAll, beforeAll, expect, test } from "bun:test";

import { lists } from "../../examples/lists/server.ts";
import { browser, enter, leave, part, until } from "../dom.ts";

const { db, server } = lists(":memory:", 0, "foo");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const all = (q: string) => [...document.querySelectorAll(q)];
const tricky = `Say "hi" & <b>bold</b> &amp;`;
let ssrMember: HTMLElement;

beforeAll(async () => {
  db.run(`update member set name = 'Peter' where id = 1`);
  db.run(`insert into list (id, name, maker) values (1, ?, 1), (2, 'Gone soon', 1)`, [tricky]);

  const html = await (await fetch(`http://localhost:${server.port}/`, { headers: { cookie: "link=foo" } })).text();
  enter(`http://localhost:${server.port}/`);
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("</body>"));

  // before page.ts runs: the HTML already holds the things, with quotes and angle brackets as text, not markup
  expect(all("#lists > a-list").map((e) => e.getAttribute("name"))).toEqual([tricky, "Gone soon"]);
  expect(all("#lists > a-list")[0]!.children.length).toBe(0);
  expect($("b")).toBeNull();
  ssrMember = $("#members > a-member");

  // make #lists stale before the socket opens (delete list 2); leave #members matching
  db.run(`delete from list where id = 2`);
  browser.link = "foo";
  await import("../../examples/lists/page.ts");
});

afterAll(async () => {
  await leave();
  server.stop(true);
});

test("matching rev keeps SSR children, stale rev clears gone things, and quotes/brackets stay text", async () => {
  // stale #lists is cleared and refilled with only the surviving list; "Gone soon" is gone
  await until(() => all("#lists > a-list").length === 1, "stale list to be cleared");
  const surviving = $("#lists > a-list");
  expect([surviving.getAttribute("name"), part(surviving, "words").textContent, surviving.children.length]).toEqual([
    tricky,
    tricky,
    0,
  ]);
  expect($("b")).toBeNull();
  expect($("#lists").hasAttribute("rev")).toBe(false);

  // matching #members kept the exact SSR element without wiping it, and upgraded cleanly
  expect($("#members > a-member")).toBe(ssrMember);
  expect(part(ssrMember, "words").textContent).toBe("Peter");
  expect($("#members").hasAttribute("rev")).toBe(false);

  // an attribute that arrived from SSR (never heard before) and later becomes null is removed by hear()
  expect(ssrMember.hasAttribute("path")).toBe(true);
  ($("#members") as any).hear({
    doc: "members",
    kind: "a-member",
    id: 1,
    body: { name: "Peter", me: 1, path: null },
  });
  expect(ssrMember.hasAttribute("path")).toBe(false);

  // a stale rev on a document that is now empty still empties its stale SSR children
  db.run(`delete from list`);
  const staleEmpty = document.createElement("lightsail-doc");
  staleEmpty.setAttribute("doc", "lists");
  staleEmpty.setAttribute("rev", "old");
  const ghost = document.createElement("a-list");
  ghost.setAttribute("key", "99");
  ghost.setAttribute("name", "Ghost");
  staleEmpty.append(ghost);
  document.body.append(staleEmpty);
  await until(() => staleEmpty.children.length === 0, "stale empty doc to clear");
  staleEmpty.remove();
});
