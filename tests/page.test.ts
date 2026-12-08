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
/** How a document says the page stands: `lost` (`:state(lost)`), `out` (`:state(out)`), or neither; and, with
 * a `!`, that nothing in it can be used. */
const stands = (doc: string | Element) => {
  const d = typeof doc === "string" ? $(doc) : (doc as HTMLElement);
  return [...states.get(d)!].join() + (d.inert ? "!" : "");
};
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

test("with no server to be had, the page says it's lost, and tries again more slowly each time", async () => {
  waiting = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) =>
    waits.push({ ms, run })) as never);
  browser.link = "foo";
  browser.down = true;
  await import("../example/page.ts");
  expect(stands("#lists")).toBe(""); // not yet tried
  await until(() => waits.length === 1, "the first try to end");
  // lost: nothing in a document can be used, and nothing is said in words (the stylesheet says it)
  expect([stands("#lists"), stands("#members"), stands("#list"), said()]).toEqual(["lost!", "lost!", "lost!", ""]);
  waits[0]!.run();
  await until(() => waits.length === 2, "the second try to end");
  waits[1]!.run();
  await until(() => waits.length === 3, "the third try to end");
  expect(waits.map((w) => w.ms)).toEqual([1000, 2000, 4000]);
});

test("the server back, it opens what the page names, and draws each thing", async () => {
  browser.down = false;
  waits[2]!.run();
  waiting!.mockRestore();
  await until(() => $("#members > a-member"), "the first member");
  expect(things("#members")).toEqual(["a-member:Root"]);
  expect([stands("#lists"), stands("#members"), stands("#list")]).toEqual(["", "", ""]);
  expect(part(all("#members > a-member")[0], "words").textContent).toBe("Root");
  expect($("main").hidden).toBe(true);
});

test("a member names themself by the pencil, and Escape leaves the name be", async () => {
  const me = $("#members > a-member");
  const [words, field] = [part(me, "words"), part<HTMLInputElement>(me, "name")];
  // beside the pencil, the way out: a button that asks it of the server, as a thing done is
  const leave = part<HTMLButtonElement>(me, "out").form!;
  expect([leave.getAttribute("action"), leave.method]).toEqual(["/out", "post"]);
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
  // a robot at its head says what it is, and a person at a member's, each in whose colour it is
  expect([part(link, "words").textContent, part(link, "kind").innerHTML.includes("<rect")]).toEqual(["claude", true]);
  expect([
    part(sam, "kind").innerHTML.includes("<circle"),
    sam.getAttribute("colour"),
    link.getAttribute("colour"),
  ]).toEqual([true, "2", "1"]);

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
  // taking a link away is asked first, as deleting a list is: it can't be got back
  const again = $("#members > a-link");
  part(again, "drop").click();
  expect([part<HTMLDialogElement>(again, "ask").open, part(again, "asks").textContent]).toEqual([
    true,
    "Delete the link “claude”? An agent using it is shut out.",
  ]);
  part(again, "keep").click();
  await Bun.sleep(20);
  expect($("#members > a-link")).toBe(again);
  part(again, "drop").click();
  part(again, "sure").click();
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
  // what the line said before is done with once something is written
  $("#no").textContent = "old words";
  tick.click();
  expect(said()).toBe("");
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
  // while it waits to try again, nothing asked of it opens a socket early: it waits for the one to come
  await until(() => lost.readyState === WebSocket.CLOSED, "the socket to close");
  const tries = sockets.length;
  // a document named anew meanwhile is emptied at once: what it showed was the other's, and a thing left
  // there could be written through the new name. Named as it was again, it is opened when the socket comes
  expect(things("#list").length).toBeGreaterThan(0);
  $("#list").setAttribute("doc", "list/9");
  expect(things("#list")).toEqual([]);
  $("#list").setAttribute("doc", "list/1");
  // every document says it's lost, and nothing in one can be used; one put on the page meanwhile is the same
  expect([stands("#lists"), stands("#members"), stands("#list")]).toEqual(["lost!", "lost!", "lost!"]);
  $<SimpleDoc>("#members").open();
  const stray = document.body.appendChild(document.createElement("simple-doc")) as SimpleDoc;
  stray.setAttribute("doc", "lists");
  expect(stands(stray)).toBe("lost!");
  // a write made meanwhile isn't kept to be sent late: it isn't sent, and its document says so
  $("#no").textContent = "";
  stray.write("a-list", null, { name: "Late" });
  await until(() => said() === "That wasn’t sent: try again in a moment.", "the page to say so");
  stray.remove();
  await Bun.sleep(20);
  expect(sockets.length).toBe(tries);
  await until(
    () => sockets.at(-1) !== lost && $("#list > the-list") && $("#members > a-member"),
    "the page to come back",
  );
  expect(things("#lists")).toEqual(["a-list:Food"]);
  // one socket came, and each document is open on it once
  expect(sockets.length).toBe(tries + 1);
  expect([stands("#lists"), stands("#members"), stands("#list")]).toEqual(["", "", ""]);
  expect(db.query(`select doc, n from heard order by doc`).all()).toEqual([
    { doc: "list/1", n: 1 },
    { doc: "lists", n: 1 },
    { doc: "members", n: 1 },
  ]);
}, 10_000);

test("a list is deleted by its maker, asked in the page, and no list is open", async () => {
  const head = $("#list > the-list");
  const ask = part<HTMLDialogElement>(head, "ask");
  // × asks, in a dialog of the page's own; Cancel keeps the list, and so does Escape (closed, unanswered)
  part(head, "drop").click();
  expect([ask.open, part(head, "asks").textContent]).toEqual([true, "Delete “Food” and everything on it?"]);
  // Cancel then Delete, as they read and as the keyboard goes; Delete, at the right, is where it starts
  const [keep, sure] = [part<HTMLButtonElement>(head, "keep"), part<HTMLButtonElement>(head, "sure")];
  expect([keep.nextElementSibling === sure, keep.hasAttribute("autofocus"), sure.hasAttribute("autofocus")]).toEqual([
    true,
    false,
    true,
  ]);
  // Return held down from the × isn't an answer: only a key pressed here is
  const held = new KeyboardEvent("keydown", { key: "Enter", repeat: true, bubbles: true, cancelable: true });
  const pressed = new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true });
  sure.dispatchEvent(held);
  sure.dispatchEvent(pressed);
  expect([held.defaultPrevented, pressed.defaultPrevented, ask.open]).toEqual([true, false, true]);
  keep.click();
  expect(ask.open).toBe(false);
  part(head, "drop").click();
  ask.close();
  await Bun.sleep(20);
  expect($("#list > the-list")).not.toBeNull();
  // Delete deletes it
  part(head, "drop").click();
  part(head, "sure").click();
  await until(() => location.hash === "" && $("main").hidden, "no list to be open");
  await until(() => !$("#lists > a-list"), "the list to go from among mine");
  expect(db.query(`select count(*) n from list`).get()).toEqual({ n: 0 });
});

test("a member is removed by whoever may", async () => {
  const sam = all("#members > a-member")[1];
  part(sam, "drop").click();
  expect(part(sam, "asks").textContent).toBe(
    "Remove Sam? Their link will open nothing. Their lists, and those they invited, pass to whoever invited them.",
  );
  part(sam, "sure").click();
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
  // a name is asked about as it's written, whatever is in it
  const odd = document.body.appendChild(document.createElement("the-list"));
  odd.setAttribute("name", "US$$ & $&");
  part(odd, "drop").click();
  expect(part(odd, "asks").textContent).toBe("Delete “US$$ & $&” and everything on it?");
  part(odd, "keep").click();
  odd.remove();
  // a member whose link isn't mine to see is only a name
  const other = document.createElement("a-member");
  other.setAttribute("name", "Luke");
  expect(part<HTMLButtonElement>(other, "words").disabled).toBe(true);
});

test("my own link replaced by me, the browser goes in by the new one", () => {
  const go = spyOn(location, "assign").mockImplementation(() => {});
  const members = $<SimpleDoc>("#members");
  const hear = (id: number, me: number, path: string | null) =>
    members.hear({ doc: "members", kind: "a-member", id, body: path ? { name: `M${id}`, by: "Sam", me, path } : null });
  // told as it is, and told again: nowhere to go
  hear(8, 1, "/in/old");
  hear(8, 1, "/in/old");
  expect(go).not.toHaveBeenCalled();
  hear(8, 1, "/in/new");
  expect(go.mock.calls).toEqual([["/in/new"]]);
  // another's link, replaced by me, is theirs to go in by
  hear(9, 0, "/in/old");
  hear(9, 0, "/in/new");
  expect(go.mock.calls.length).toBe(1);
  hear(8, 1, null);
  hear(9, 0, null);
  go.mockRestore();
});

test("its link replaced, the page is emptied, says so once, and tries no more", async () => {
  // as when whoever gave the link replaces it
  db.run(`update link set token = 'bar' where token = 'foo'`);
  const tries = sockets.length;
  let nos = 0;
  addEventListener("no", () => nos++);
  $<SimpleDoc>("#lists").write("a-list", null, { name: "Mine still?" });
  await until(() => said() === "That link opens nothing.", "the page to say so");
  // out, not lost: it isn't trying, and nothing can be used
  expect([things("#members"), nos, stands("#members"), stands("#lists")]).toEqual([[], 1, "out!", "out!"]);
  // what's written after is not sent, and the page goes on saying why
  $("#no").textContent = "";
  $<SimpleDoc>("#lists").write("a-list", null, { name: "And now?" });
  await until(() => said() === "That link opens nothing.", "the page to say so again");
  await Bun.sleep(1100);
  expect(sockets.length).toBe(tries);
  expect(db.query(`select count(*) n from list`).get()).toEqual({ n: 0 });
});
