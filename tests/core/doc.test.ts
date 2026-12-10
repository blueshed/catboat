// The document element, in happy-dom, against a real server: a page of nothing but `<lightsail-doc>`s (the things
// in them are plain elements), walked in order. Lost, back, what it's told and asks and leaves, lost again, out.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import type { LightsailDoc } from "lightsail/doc";
import { folder } from "lightsail/files";

import { lists } from "../../examples/lists/server.ts";
import { browser, enter, leave, sockets, states, until } from "../dom.ts";

const dir = `${tmpdir()}/lightsail-doc-${process.pid}`;
const { db, server } = lists(":memory:", 0, "foo", "a key", folder(dir));
db.run(`insert into list (id, name, maker) values (1, 'Food', 1)`);
db.run(`insert into item (list, text) values (1, 'milk')`);
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const all = (q: string) => [...document.querySelectorAll(q)];
const said = () => $("#no").textContent;
/** How a document says the page stands: `in`, `lost` or `out` (`:state(…)`), or none yet; and, with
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
  document.body.innerHTML =
    `<lightsail-doc id="lists" doc="lists"></lightsail-doc><lightsail-doc id="members" doc="members"></lightsail-doc>` +
    `<main><lightsail-doc id="list" doc="list/1"></lightsail-doc></main><p id="no"></p>`;
  // a page says a document's refusal where it likes: here, in its one line
  addEventListener("no", (e) => ($("#no").textContent = (e as CustomEvent).detail));
});
afterAll(async () => {
  await leave();
  server.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

test("with no server to be had, the page says it's lost, and tries again more slowly each time", async () => {
  waiting = spyOn(globalThis, "setTimeout").mockImplementation(((run: () => void, ms: number) =>
    waits.push({ ms, run })) as never);
  browser.link = "foo";
  browser.down = true;
  await import("lightsail/doc");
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
  expect([stands("#lists"), stands("#members"), stands("#list")]).toEqual(["in", "in", "in"]);
  // each thing is an element named by its kind, its body as attributes, its id as `key`
  await until(() => $("#list > an-item"), "the list's item");
  expect([things("#lists"), things("#list")]).toEqual([["a-list:Food"], ["the-list:Food", "an-item:milk"]]);
  expect($("#list > an-item").getAttribute("key")).toBe("1");
});

test("the document element: what it's told, what it asks, and what it leaves", async () => {
  const doc = $<LightsailDoc>("#list");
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

  // a thing asks to be changed, and its document writes it: the thing hears it back
  const milk = $("#list > an-item");
  milk.dispatchEvent(new CustomEvent("write", { detail: { text: "oat milk" }, bubbles: true }));
  await until(() => milk.getAttribute("text") === "oat milk", "the item to be changed");
  // but only from its own things: one further in isn't its to write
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
  const loose = document.createElement("lightsail-doc");
  loose.setAttribute("doc", "lists");
  await Bun.sleep(10);
  expect(sent.mock.calls.length).toBe(2);
  sent.mockRestore();
});

test("a document keeps a file for a thing to hold, and says where it's read from", async () => {
  const list = $<LightsailDoc>("#list");
  const name = await list.keep(new File([new Uint8Array([137, 80, 78, 71])], "milk.png"));
  // its name is what's in it
  expect(name).toBe(
    `file:${new Bun.CryptoHasher("sha256").update(new Uint8Array([137, 80, 78, 71])).digest("hex")}.png`,
  );
  expect(list.href(name!)).toBe(`/file/${name!.slice(5)}?doc=list%2F1`);
  // held by a thing in it, it is read from there
  db.run(`update item set file = ? where list = 1`, [name!]);
  const read = await fetch(new URL(list.href(name!), location.origin));
  expect([read.status, read.headers.get("content-type")]).toEqual([200, "image/png"]);
  // what has no name of its own (a picture pasted, as it might be) is a file all the same
  expect(await list.keep(new Blob(["words"]))).toMatch(/^file:[0-9a-f]{64}\.bin$/);
  // refused, nothing is answered, and the document says why
  expect(await list.keep(new File([], "nothing.png"))).toBeUndefined();
  expect(said()).toBe("there is nothing in that file");
  $("#no").textContent = "";
  // not sent at all (no server to be had), it is said, and nothing is thrown
  const real = globalThis.fetch;
  globalThis.fetch = (() => Promise.reject(new Error("no server"))) as unknown as typeof fetch;
  expect(await list.keep(new File(["x"], "x.txt"))).toBeUndefined();
  globalThis.fetch = real;
  expect(said()).toBe("That file wasn’t kept: try again in a moment.");
  $("#no").textContent = "";
});

test("a socket lost is opened again, and every document with it", async () => {
  const lost = sockets.at(-1)!;
  // a write while it closes is not sent, and the page says so; what's open is opened again by the next
  const sent = spyOn(lost, "send");
  lost.close();
  $<LightsailDoc>("#lists").write("a-list", null, { name: "Lost" });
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
  $<LightsailDoc>("#members").open();
  const stray = document.body.appendChild(document.createElement("lightsail-doc")) as LightsailDoc;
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
  expect([stands("#lists"), stands("#members"), stands("#list")]).toEqual(["in", "in", "in"]);
  expect(db.query(`select doc, n from heard order by doc`).all()).toEqual([
    { doc: "list/1", n: 1 },
    { doc: "lists", n: 1 },
    { doc: "members", n: 1 },
  ]);
}, 10_000);

test("its link replaced, the page is emptied, says so once, and tries no more", async () => {
  // as when whoever gave the link replaces it
  db.run(`update member_link set token = seal('bar') where token = seal('foo')`);
  const tries = sockets.length;
  let nos = 0;
  addEventListener("no", () => nos++);
  $<LightsailDoc>("#lists").write("a-list", null, { name: "Mine still?" });
  await until(() => said() === "That link opens nothing.", "the page to say so");
  // out, not lost: it isn't trying, and nothing can be used
  expect([things("#members"), nos, stands("#members"), stands("#lists")]).toEqual([[], 1, "out!", "out!"]);
  // what's written after is not sent, and the page goes on saying why
  $("#no").textContent = "";
  $<LightsailDoc>("#lists").write("a-list", null, { name: "And now?" });
  await until(() => said() === "That link opens nothing.", "the page to say so again");
  await Bun.sleep(1100);
  expect(sockets.length).toBe(tries);
  // neither was written: there is still the one list
  expect(db.query(`select count(*) n from list`).get()).toEqual({ n: 1 });
});
