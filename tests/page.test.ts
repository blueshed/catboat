// The page, in happy-dom, against the real server: the document element, each component, and the page's own
// script. One page for the file, walked in order as a person would.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import { lists } from "../example/server.ts";
import type { SimpleDoc } from "../src/simple-doc.ts";
import { browser, enter, leave, part, sockets, states, type, until } from "./dom.ts";

const { db, server } = lists(":memory:", 0, "foo");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const all = (q: string) => [...document.querySelectorAll(q)];
const said = () => $("#no").textContent;
const things = (doc: string) =>
  all(`${doc} > *`).map((t) => `${t.localName}:${t.getAttribute("name") ?? t.getAttribute("text")}`);
/** The delays the page asked to wait, and each wait's end, held until the test runs it. */
const waits: { ms: number; run: () => void }[] = [];
let waiting: ReturnType<typeof spyOn> | undefined;

beforeAll(async () => {
  enter(`http://localhost:${server.port}/`);
  const html = await Bun.file(new URL("../example/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("<script"));
});
afterAll(async () => {
  await leave();
  server.stop(true);
});

test("with no link, the page says so once, and tries again more slowly each time", async () => {
  waiting = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) =>
    waits.push({ ms, run })) as never);
  await import("../example/page.ts");
  await until(() => waits.length === 1, "the first try to end");
  expect(said()).toBe("You need your link to come in.");
  $("#no").textContent = "";
  waits[0]!.run();
  await until(() => waits.length === 2, "the second try to end");
  waits[1]!.run();
  await until(() => waits.length === 3, "the third try to end");
  expect(waits.map((w) => w.ms)).toEqual([1000, 2000, 4000]);
  expect(said()).toBe("");
});

test("by its link, it opens what the page names, and draws each thing", async () => {
  browser.link = "foo";
  waits[2]!.run();
  waiting!.mockRestore();
  await until(() => $("#members > a-member"), "the first member");
  expect(things("#members")).toEqual(["a-member:Root"]);
  expect(part(all("#members > a-member")[0], "words").textContent).toBe("Root");
  expect($("main").hidden).toBe(true);
});

test("a member names themself by the pencil, and Escape leaves the name be", async () => {
  const me = $("#members > a-member");
  const [words, field] = [part(me, "words"), part<HTMLInputElement>(me, "name")];
  part(me, "rename").click();
  expect([words.hidden, field.hidden, field.value, field.readOnly]).toEqual([true, false, "Root", false]);
  // Return while a word is still being composed (an IME) is the word's, not the field's
  type(field, "Nobody", "Enter", true);
  expect(field.hidden).toBe(false);
  type(field, "Nobody", "Escape");
  field.dispatchEvent(new Event("change"));
  field.dispatchEvent(new Event("blur"));
  expect([words.hidden, field.hidden, me.getAttribute("name")]).toEqual([false, true, "Root"]);

  part(me, "rename").click();
  type(field, "Peter");
  field.dispatchEvent(new Event("change"));
  await until(() => me.getAttribute("name") === "Peter", "the name to be heard");
  expect(words.textContent).toBe("Peter");
});

test("inviting, an agent's link, copying a link and replacing one", async () => {
  // leaving a field writes nothing; Return does, and empties it
  const invite = $<HTMLInputElement>("#new-member");
  type(invite, "Sam", "Tab");
  type(invite, "Sam", "Enter", true); // a word still being composed
  expect(invite.value).toBe("Sam");
  type(invite, "  ");
  type(invite, "Sam");
  expect(invite.value).toBe("");
  await until(() => all("#members > a-member").length === 2, "Sam");
  const sam = all("#members > a-member")[1]!;
  expect(part<HTMLButtonElement>(sam, "words").disabled).toBe(false);

  // a refusal is said in the page's one line
  type(invite, "Sam");
  await until(() => said() === "somebody has that name", "the refusal");
  expect($("#no").hasAttribute("ok")).toBe(false);

  type($<HTMLInputElement>("#new-link"), "claude");
  await until(() => $("#members > a-link"), "the agent's link");
  const link = $("#members > a-link");
  expect(part(link, "words").textContent).toBe("claude · agent");

  // copied: said as a notice; refused by the browser: said as a refusal
  const copied: string[] = [];
  const clipboard = spyOn(navigator.clipboard, "writeText").mockImplementation(async (text) => void copied.push(text));
  part(sam, "words").click();
  await until(() => said() === "Sam’s link is copied", "the notice");
  expect($("#no").hasAttribute("ok")).toBe(true);
  expect(copied[0]).toBe(location.origin + sam.getAttribute("path"));
  clipboard.mockImplementation(() => Promise.reject(new Error("not allowed")));
  part(link, "words").click();
  await until(() => said() === "claude’s link couldn’t be copied here", "the refusal");
  expect($("#no").hasAttribute("ok")).toBe(false);
  clipboard.mockRestore();

  // replaced: a member's link changes where it stands; an agent's is a new one
  const was = sam.getAttribute("path");
  part(sam, "replace").click();
  await until(() => sam.getAttribute("path") !== was, "Sam's new link");
  part(link, "replace").click();
  await until(() => $("#members > a-link") !== link && $("#members > a-link"), "the agent's new link");
  part($("#members > a-link"), "drop").click();
  await until(() => !$("#members > a-link"), "the agent's link to go");
});

test("a list is made, opened by its link, and worked", async () => {
  type($<HTMLInputElement>("#new-list"), "Shopping");
  await until(() => $("#lists > a-list"), "the list");
  const among = $("#lists > a-list");
  const link = part<HTMLAnchorElement>(among, "open");
  expect([part(among, "words").textContent, part(among, "whose").textContent, link.hash]).toEqual([
    "Shopping",
    "",
    "#list/1",
  ]);
  expect(states.get(among)!.has("here")).toBe(false);

  // an address that isn't a list opens nothing
  location.hash = "members";
  await until(() => location.hash === "#members");
  expect($("main").hidden).toBe(true);
  location.hash = link.hash;
  await until(() => $("#list > the-list"), "the list itself");
  expect([$("main").hidden, states.get(among)!.has("here")]).toEqual([false, true]);
  const head = $("#list > the-list");
  expect([part<HTMLInputElement>(head, "name").value, part(head, "whose").textContent]).toEqual([
    "Shopping",
    "Peter’s",
  ]);

  type($<HTMLInputElement>("#new-item"), "milk");
  await until(() => $("#list > an-item"), "milk");
  const milk = $("#list > an-item");
  const tick = part(milk, "toggle");
  expect([part(milk, "words").textContent, tick.getAttribute("role"), tick.ariaChecked]).toEqual([
    "milk",
    "checkbox",
    "false",
  ]);
  tick.click();
  await until(() => milk.getAttribute("done") === "1", "the tick");
  expect(tick.ariaChecked).toBe("true");
  tick.click();
  await until(() => milk.getAttribute("done") === "0", "the tick taken off");

  type($<HTMLInputElement>("#new-share"), "Sam");
  await until(() => $("#list > a-share"), "the share");
  expect(part($("#list > a-share"), "words").textContent).toBe("Sam");
  part($("#list > a-share"), "drop").click();
  await until(() => !$("#list > a-share"), "the share to go");
  part(milk, "drop").click();
  await until(() => !$("#list > an-item"), "milk to go");
});

test("a list is named where its name stands, heard in both documents", async () => {
  const field = part<HTMLInputElement>($("#list > the-list"), "name");
  type(field, "Food");
  field.dispatchEvent(new Event("change"));
  await until(() => part($("#lists > a-list"), "words").textContent === "Food", "the name among my lists");
  expect([field.value, field.size, field.readOnly]).toEqual(["Food", 4, false]);
  // a name of nothing is no write: the field says what the document says
  type(field, "  ");
  field.dispatchEvent(new Event("change"));
  expect(field.value).toBe("Food");
});

test("the document element: what it's told, what it asks, and what it leaves", async () => {
  const doc = $<SimpleDoc>("#list");
  // a field a body no longer has is taken off; `key` is the thing's id, whatever a body says
  doc.hear({ doc: doc.doc, kind: "an-item", id: 9, body: { text: "tea", done: 1, key: "x", note: "hot" } });
  const tea = all("#list > an-item").at(-1)!;
  expect([tea.getAttribute("key"), tea.getAttribute("note")]).toEqual(["9", "hot"]);
  doc.hear({ doc: doc.doc, kind: "an-item", id: 9, body: { text: "tea", done: null } });
  expect([tea.hasAttribute("note"), tea.hasAttribute("done"), tea.getAttribute("text")]).toEqual([false, false, "tea"]);
  // gone is said to the page, whether or not the thing was here
  const gone: object[] = [];
  doc.addEventListener("gone", (e) => gone.push((e as CustomEvent).detail));
  doc.hear({ doc: doc.doc, kind: "an-item", id: 9, body: null });
  doc.hear({ doc: doc.doc, kind: "an-item", id: 10, body: null });
  expect(gone).toEqual([
    { kind: "an-item", id: 9 },
    { kind: "an-item", id: 10 },
  ]);
  expect(tea.isConnected).toBe(false);

  // a write is heard from its own things alone
  const sent = spyOn(sockets.at(-1)!, "send");
  const inner = document.createElement("span");
  $("#list > the-list").append(inner);
  inner.dispatchEvent(new CustomEvent("write", { detail: { name: "x" }, bubbles: true }));
  await Bun.sleep(10);
  expect(sent).not.toHaveBeenCalled();
  inner.remove();

  // taken off the page, it closes what it had open, and keeps its name; put back, it opens it again
  const main = doc.parentElement!;
  doc.remove();
  await until(() => sent.mock.calls.length === 1, "the close");
  expect([sent.mock.calls[0]![0], doc.getAttribute("doc")]).toEqual([JSON.stringify({ close: "list/1" }), "list/1"]);
  main.prepend(doc);
  await until(() => $("#list > the-list"), "the list, opened again");
  expect(sent.mock.calls[1]![0]).toBe(JSON.stringify({ open: "list/1" }));
  // named while off the page, it waits
  const loose = document.createElement("simple-doc");
  loose.setAttribute("doc", "lists");
  await Bun.sleep(10);
  expect(sent.mock.calls.length).toBe(2);
  sent.mockRestore();
});

test("a socket lost is opened again, and every document with it", async () => {
  const lost = sockets.at(-1)!;
  // a write while it closes is not sent, and the page says so; what's open is opened again by the next
  const sent = spyOn(lost, "send");
  lost.close();
  $<SimpleDoc>("#lists").write("a-list", null, { name: "Lost" });
  await until(() => said() === "That wasn’t sent: try again in a moment.", "the page to say so");
  expect(sent).not.toHaveBeenCalled();
  await until(
    () => sockets.at(-1) !== lost && $("#list > the-list") && $("#members > a-member"),
    "the page to come back",
  );
  expect(things("#lists")).toEqual(["a-list:Food"]);
}, 10_000);

test("a list is deleted by its maker, asked once, and no list is open", async () => {
  const ask = spyOn(globalThis, "confirm").mockReturnValue(false);
  part($("#list > the-list"), "delete").click();
  await Bun.sleep(20);
  expect(ask.mock.calls[0]).toEqual(["Delete “Food” and everything on it?"]);
  expect($("#list > the-list")).not.toBeNull();
  ask.mockReturnValue(true);
  part($("#list > the-list"), "delete").click();
  await until(() => location.hash === "" && $("main").hidden, "no list to be open");
  await until(() => !$("#lists > a-list"), "the list to go from among mine");
  ask.mockRestore();
  expect(db.query(`select count(*) n from list`).get()).toEqual({ n: 0 });
});

test("a member is removed by whoever may", async () => {
  part(all("#members > a-member")[1], "drop").click();
  await until(() => all("#members > a-member").length === 1, "Sam to go");
});

test("another's list says whose it is, and offers no name to change", async () => {
  // as the page would hear it, of a list made by someone else
  const lists = $<SimpleDoc>("#lists");
  lists.hear({ doc: "lists", kind: "a-list", id: 7, body: { name: "Walks", by: "Sam", mine: 0 } });
  expect(part(all("#lists > a-list").at(-1), "whose").textContent).toBe("Sam");
  const head = document.createElement("the-list");
  for (const [name, value] of Object.entries({ name: "Walks", by: "Sam", mine: "0" })) head.setAttribute(name, value);
  expect([part<HTMLInputElement>(head, "name").readOnly, part(head, "whose").textContent]).toEqual([true, "Sam’s"]);
  // a member whose link isn't mine to see is only a name
  const other = document.createElement("a-member");
  other.setAttribute("name", "Luke");
  expect(part<HTMLButtonElement>(other, "words").disabled).toBe(true);
});

test("its link replaced, the page is emptied, says so once, and tries no more", async () => {
  // as when whoever gave the link replaces it
  db.run(`update link set token = 'bar' where token = 'foo'`);
  const tries = sockets.length;
  $<SimpleDoc>("#lists").write("a-list", null, { name: "Mine still?" });
  await until(() => said() === "That link opens nothing.", "the page to say so");
  expect(things("#members")).toEqual([]);
  await Bun.sleep(1100);
  expect(sockets.length).toBe(tries);
  expect(db.query(`select count(*) n from list`).get()).toEqual({ n: 0 });
});
