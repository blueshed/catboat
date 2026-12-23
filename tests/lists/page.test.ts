import { Database } from "bun:sqlite";
// Lists' page, in happy-dom, against the real server: each component, and the page's own script. One page for
// the file, walked in order as a person would. (The doc element's own tests are tests/core/doc.test.ts.)
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import type { CatboatDoc } from "catboat/doc";
import { folder } from "catboat/files";

import { lists } from "../../examples/lists/server.ts";
import { browser, drawn, enter, leave, part, type, until } from "../dom.ts";

/** The row marked open: the rule `route()` writes for it. */
const marked = (row: Element) =>
  [...document.head.querySelectorAll("style")].some((s) =>
    s.textContent.includes(`${row.localName}[key="${row.getAttribute("key")}"]::part(open)`),
  );

const dir = `${tmpdir()}/catboat-lists-${process.pid}`;
const { db, server } = lists(":memory:", 0, "foo", "a key", folder(dir));
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const all = (q: string) => [...document.querySelectorAll(q)];
const said = () => $("#no").textContent;
const things = (doc: string) =>
  all(`${doc} > *`).map((t) => `${t.localName}:${t.getAttribute("data-name") ?? t.getAttribute("data-text")}`);

beforeAll(async () => {
  enter(`http://localhost:${server.port}/`);
  const html = await Bun.file(new URL("../../examples/lists/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("<script"));
  browser.link = "foo";
  await import("../../examples/lists/page.ts");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

test("it opens what the page names, and draws each thing", async () => {
  await until(() => $("#members > a-member"), "the first member");
  expect(things("#members")).toEqual(["a-member:Root"]);
  expect(part(all("#members > a-member")[0], "words").textContent).toBe("Root");
  expect($("#list").hasAttribute("doc")).toBe(false);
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
  expect([words.hidden, field.hidden, me.getAttribute("data-name")]).toEqual([false, true, "Root"]);

  part(me, "rename").click();
  type(field, "Peter");
  field.dispatchEvent(new Event("change"));
  await until(() => me.getAttribute("data-name") === "Peter", "the name to be heard");
  expect(words.textContent).toBe("Peter");
});

test("inviting, an agent's link, copying a link and replacing one", async () => {
  // leaving a field writes nothing; Return does, and empties it once it is done
  const invite = part<HTMLInputElement>($("the-members"), "invite");
  type(invite, "Sam", "Tab");
  type(invite, "Sam", "Enter", true); // a word still being composed
  expect(invite.value).toBe("Sam");
  type(invite, "  ");
  type(invite, "Sam");
  await until(() => all("#members > a-member").length === 2, "Sam");
  await until(() => invite.value === "", "the field emptied");
  const sam = all("#members > a-member")[1]!;
  expect(part<HTMLButtonElement>(sam, "words").disabled).toBe(false);

  // a refusal is said in the page's one line
  type(invite, "Sam");
  await until(() => said() === "somebody has that name", "the refusal");
  // refused, what was typed stays, to be put right (todo 15)
  expect(invite.value).toBe("Sam");
  invite.value = "";

  type(part<HTMLInputElement>($("the-members"), "agent-link"), "claude");
  await until(() => $("#members > a-link"), "the agent's link");
  const link = $("#members > a-link");
  // a robot at its head says what it is, and a person at a member's, each in whose colour it is, with accessible labels
  expect([
    part(link, "words").textContent,
    part(link, "kind").innerHTML.includes("<rect"),
    part(link, "kind").getAttribute("aria-label"),
  ]).toEqual(["claude", true, "Agent"]);
  expect([
    part(sam, "kind").innerHTML.includes("<circle"),
    part(sam, "kind").getAttribute("aria-label"),
    sam.getAttribute("data-colour"),
    link.getAttribute("data-colour"),
  ]).toEqual([true, "Person", "2", "1"]);

  // copied: said as a notice, at the page's top; refused by the browser: said as a refusal, on its line
  const copied: string[] = [];
  const clipboard = spyOn(navigator.clipboard, "writeText").mockImplementation(async (text) => void copied.push(text));
  part(sam, "words").click();
  await until(() => $("#said").textContent === "Sam’s link is copied", "the notice");
  expect(copied[0]).toBe(location.origin + sam.getAttribute("data-path"));
  clipboard.mockImplementation(() => Promise.reject(new Error("not allowed")));
  part(link, "words").click();
  await until(() => said() === "claude’s link couldn’t be copied here", "the refusal");
  clipboard.mockRestore();

  // replaced: both a member's and an agent's link change in place (the agent's id stays the same)
  const was = sam.getAttribute("data-path");
  part(sam, "replace").click();
  await until(() => sam.getAttribute("data-path") !== was, "Sam's new link");
  const agentWas = link.getAttribute("data-path");
  const agentKey = link.getAttribute("key");
  part(link, "replace").click();
  await until(() => link.getAttribute("data-path") !== agentWas, "the agent's new link");
  expect([$("#members > a-link"), link.getAttribute("key")]).toEqual([link, agentKey]);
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
    "#/list/1",
  ]);
  expect(marked(among)).toBe(false);

  // an address that isn't a list opens nothing
  location.hash = "members";
  await until(() => location.hash === "#members");
  expect($("#list").hasAttribute("doc")).toBe(false);
  location.hash = link.hash;
  await until(() => $("#list > the-list"), "the list itself");
  expect([$("#list").getAttribute("doc"), marked(among)]).toEqual(["list/1", true]);
  const head = $("#list > the-list");
  expect([part<HTMLInputElement>(head, "name").value, part(head, "whose").hidden]).toEqual(["Shopping", true]);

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
  await until(() => milk.getAttribute("data-done") === "1", "the tick");
  expect(tick.ariaChecked).toBe("true");
  tick.click();
  await until(() => milk.getAttribute("data-done") === "0", "the tick taken off");

  // a file for it: the paperclip asks the browser for one; it is kept, and then the item holds it
  const pick = part<HTMLInputElement>(milk, "pick");
  const picking = spyOn(pick, "click").mockImplementation(() => {});
  part(milk, "attach").click();
  expect(picking).toHaveBeenCalledTimes(1);
  const give = (...files: File[]) => {
    Object.defineProperty(pick, "files", { value: files, configurable: true });
    pick.dispatchEvent(new Event("change"));
  };
  give(); // none chosen after all: nothing is asked
  expect(part(milk, "file")).toBeNull();
  give(new File([new Uint8Array([137, 80, 78, 71])], "carton.png"));
  await until(() => milk.hasAttribute("data-file"), "the picture");
  // a picture is shown small, named by the item's words, and opens: read through the list, which holds it
  const [file, picture, kind] = [part<HTMLAnchorElement>(milk, "file"), part(milk, "picture"), part(milk, "type")];
  const at = `/file/${milk.getAttribute("data-file")!}?doc=list%2F1`;
  expect([file.getAttribute("href"), picture.hidden, picture.getAttribute("src"), picture.getAttribute("alt")]).toEqual(
    [at, false, at, "milk"],
  );
  const unclip = part(milk, "unclip");
  expect([kind.textContent, unclip.previousElementSibling, part(milk, "attach").previousElementSibling]).toEqual([
    "",
    file,
    unclip,
  ]);
  // given another, that takes its place: what isn't a picture says what kind of thing it is
  give(new File(["oat, not soya"], "which.txt"));
  await until(() => milk.getAttribute("data-file")?.endsWith(".txt"), "the note");
  expect([picture.hidden, picture.hasAttribute("src"), kind.textContent]).toEqual([true, false, "txt"]);
  // a file that can't be kept is said, and the item holds what it did
  give(new File([], "nothing.png"));
  await until(() => said() === "there is nothing in that file", "the refusal");
  expect(milk.getAttribute("data-file")).toEndWith(".txt");
  // an item holds only a file that was kept here
  const list = $<CatboatDoc>("#list");
  void list.write("an-item", milk.getAttribute("key"), { file: "https://elsewhere.example/a.png" });
  await until(() => said() === "a file is one that was kept here", "the app's refusal");
  // × beside the file takes it off, tapped twice (todo 38): once, it asks
  unclip.click();
  expect([unclip.textContent, unclip.getAttribute("part"), milk.hasAttribute("data-file")]).toEqual([
    "Take off?",
    "does unclip armed",
    true,
  ]);
  unclip.click();
  await until(() => !milk.hasAttribute("data-file"), "the file to go");
  expect(part(milk, "file")).toBeNull();
  expect(part(milk, "unclip")).toBeNull();

  // Share asks who with: a button for each member it isn't shared with yet
  const sharing = $<HTMLDialogElement>("#sharing");
  const others = () => all("#others > button").map((b) => b.textContent);
  part(head, "share").click();
  expect([sharing.open, others(), $("#nobody").hidden]).toEqual([true, ["Sam"], true]);
  $("#others > button").click();
  expect(sharing.open).toBe(false);
  await until(() => $("#list > a-share"), "the share");
  // with nobody left to share it with, it says so
  part(head, "share").click();
  expect([sharing.open, others(), $("#nobody").hidden]).toEqual([true, [], false]);
  sharing.close();
  expect(part($("#list > a-share"), "words").textContent).toBe("Sam");
  // shared after its items were, it stands in the page where it is drawn, before them: the keyboard goes as the
  // eye does (todo 11)
  expect([...$("#list").children].map((c) => c.localName).slice(0, 3)).toEqual(["the-list", "a-share", "an-item"]);
  part($("#list > a-share"), "drop").click();
  await until(() => !$("#list > a-share"), "the share to go");
  // reset, tapped twice, unticks everything on the list
  part(milk, "toggle").click();
  await until(() => milk.getAttribute("data-done") === "1", "the tick");
  const reset = part($("#list > the-list"), "reset");
  reset.click();
  expect([reset.textContent, milk.getAttribute("data-done")]).toEqual(["Reset?", "1"]);
  reset.click();
  await until(() => milk.getAttribute("data-done") === "0", "the list reset");
  expect(reset.textContent).toBe("Reset");
  // an item's × asks by a second tap: the first only says so
  part(milk, "drop").click();
  expect([part(milk, "drop").textContent, $("#list > an-item")]).toEqual(["Remove?", milk]);
  part(milk, "drop").click();
  await until(() => !$("#list > an-item"), "milk to go");
});

test("a list is named where its name stands, heard in both documents", async () => {
  const field = part<HTMLInputElement>($("#list > the-list"), "name");
  type(field, "Food");
  field.dispatchEvent(new Event("change"));
  await until(() => part($("#lists > a-list"), "words").textContent === "Food", "the name among my lists");
  expect([field.value, field.size, field.readOnly]).toEqual(["Food", 4, false]);
  // a name of nothing is no write: the field says what the doc says
  type(field, "  ");
  field.dispatchEvent(new Event("change"));
  expect(field.value).toBe("Food");
});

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
  await until(() => location.hash === "" && !$("#list").hasAttribute("doc"), "no list to be open");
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
  const lists = $<CatboatDoc>("#lists");
  lists.hear({ doc: "lists", kind: "a-list", key: 7, fields: { name: "Walks", by: "Sam", mine: 0 } });
  await drawn();
  expect(part(all("#lists > a-list").at(-1), "whose").textContent).toBe("Sam");
  const head = document.body.appendChild(document.createElement("the-list"));
  for (const [name, value] of Object.entries({ "data-name": "Walks", "data-by": "Sam", "data-mine": "0" }))
    head.setAttribute(name, value);
  await drawn();
  const whose = part(head, "whose");
  expect([part<HTMLInputElement>(head, "name").readOnly, whose.hidden, whose.textContent]).toEqual([
    true,
    false,
    "Sam’s",
  ]);
  // a name is asked about as it's written, whatever is in it
  const odd = document.body.appendChild(document.createElement("the-list"));
  odd.setAttribute("data-name", "US$$ & $&");
  part(odd, "drop").click();
  expect(part(odd, "asks").textContent).toBe("Delete “US$$ & $&” and everything on it?");
  part(odd, "keep").click();
  odd.remove();
  // a member whose link isn't mine to see is only a name
  const other = document.body.appendChild(document.createElement("a-member"));
  other.setAttribute("data-name", "Luke");
  await drawn();
  expect(part<HTMLButtonElement>(other, "words").disabled).toBe(true);
  other.remove();
  head.remove();
});

test("a store from before an item could hold a file is brought forward", async () => {
  const file = `${tmpdir()}/catboat-lists-old-${process.pid}.sqlite`;
  const old = new Database(file);
  old.run(`create table list (id integer primary key, name, maker integer)`);
  old.run(`insert into list (id, name, maker) values (1, 'Shopping', 1)`);
  old.run(`create table item (id integer primary key, list integer, text, done integer default 0)`);
  old.run(`insert into item (list, text) values (1, 'milk')`);
  old.close();
  const again = lists(file, 0, "foo", "a key", folder(dir));
  expect(again.db.query(`select text, file from item`).all()).toEqual([{ text: "milk", file: null }]);
  await again.server.stop(true);
  again.db.close();
  rmSync(file, { force: true });

  // upgrading a legacy lists store whose item points at an unkept file refuses before altering `item`
  const bad = `${tmpdir()}/catboat-lists-unkept-${process.pid}.sqlite`;
  const badDb = new Database(bad);
  badDb.run(`create table list (id integer primary key, name, maker integer)`);
  badDb.run(`insert into list (id, name, maker) values (1, 'Shopping', 1)`);
  badDb.run(`create table item (id integer primary key, list integer, text, done integer default 0, file)`);
  badDb.run(`insert into item (list, text, file) values (1, 'milk', 'file:ghost.png')`);
  badDb.close();
  try {
    expect(() => lists(bad, 0, "foo", "a key", folder(dir))).toThrow(
      "items hold unkept files (file:ghost.png): clear or keep them before upgrading",
    );
  } finally {
    rmSync(bad, { force: true });
  }
});

test("my own link replaced by me, the browser goes in by the new one", async () => {
  const go = spyOn(location, "assign").mockImplementation(() => {});
  const members = $<CatboatDoc>("#members");
  const hear = (id: number, me: number, path: string | null) =>
    members.hear({
      doc: "members",
      kind: "a-member",
      key: id,
      fields: path ? { name: `M${id}`, by: "Sam", me, path } : null,
    });
  // told as it is, and told again: nowhere to go
  hear(8, 1, "/in/old");
  await drawn();
  hear(8, 1, "/in/old");
  await drawn();
  expect(go).not.toHaveBeenCalled();
  hear(8, 1, "/in/new");
  await drawn();
  expect(go.mock.calls).toEqual([["/in/new"]]);
  // another's link, replaced by me, is theirs to go in by
  hear(9, 0, "/in/old");
  await drawn();
  hear(9, 0, "/in/new");
  await drawn();
  expect(go.mock.calls.length).toBe(1);
  hear(8, 1, null);
  hear(9, 0, null);
  go.mockRestore();
});
