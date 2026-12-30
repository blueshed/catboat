// The doc element, in happy-dom, against a real server: a page of nothing but `<catboat-doc>`s (the things
// in them are plain elements), walked in order. Lost, back, what it's told and asks and leaves, lost again, out.
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, jest, spyOn, test } from "bun:test";

import type { Asked, CatboatDoc } from "catboat/doc";

import { browser, enter, leave, sockets, states, until } from "../../dom.ts";
import { alone, linked } from "../core/alone.ts";

// lists, each a doc of its own with its items, and who may read them
const db = new Database(":memory:");
/** The links that open the page. */
const links = new Set(["foo"]);
const s = alone(
  db,
  `create table list (id integer primary key, name);
  create table item (id integer primary key, list integer, text);
  insert into list values (1, 'Food');
  insert into item values (1, 1, 'milk');
  create view doc_lists (who, doc, kind, key, fields) as
    select m.id, 'lists', 'a-list', l.id, json_object('name', l.name) from member m, list l;
  create view doc_members (who, doc, kind, key, fields) as
    select m.id, 'members', 'a-member', p.id, json_object('name', p.name) from member m, member p;
  create view doc_list (who, doc, kind, key, fields) as
    select m.id, 'list/' || l.id, 'the-list', l.id, json_object('name', l.name) from member m, list l
    union all
    select m.id, 'list/' || i.list, 'an-item', i.id, json_object('text', i.text) from member m, item i;
  create trigger edit_item instead of update on doc_list when new.kind = 'an-item' begin
    select raise(abort, 'an item needs words') where new.fields ->> 'text' = '';
    update item set text = new.fields ->> 'text' where id = new.key;
  end;`,
  { auth: linked((link) => (links.has(link) ? 1 : null)) },
);
const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const all = (q: string) => [...document.querySelectorAll(q)];
const said = () => $("#no").textContent;
/** How a doc says the page stands: `in`, `lost` or `out` (`:state(…)`), or none yet; and, with
 * a `!`, that nothing in it can be used. */
const stands = (doc: string | Element) => {
  const d = typeof doc === "string" ? $(doc) : (doc as HTMLElement);
  return [...states.get(d)!].join() + (d.inert ? "!" : "");
};
const things = (doc: string) =>
  all(`${doc} > *`).map((t) => `${t.localName}:${t.getAttribute("data-name") ?? t.getAttribute("data-text")}`);
const closed = (ws: WebSocket) =>
  ws.readyState === WebSocket.CLOSED
    ? Promise.resolve()
    : new Promise<void>((resolve) => ws.addEventListener("close", () => resolve(), { once: true }));

beforeAll(async () => {
  enter(`http://localhost:${server.port}/`);
  document.body.innerHTML =
    `<catboat-doc id="lists" doc="lists"></catboat-doc><catboat-doc id="members" doc="members"></catboat-doc>` +
    `<main><catboat-doc id="list" doc="list/1"></catboat-doc></main><p id="no"></p>`;
  // a page says a doc's refusal where it likes: here, in its one line
  addEventListener("no", (e) => ($("#no").textContent = (e as CustomEvent).detail));
});
afterAll(async () => {
  jest.useRealTimers();
  await leave();
  await server.stop(true);
});

test("with no server to be had, the page says it's lost, tries again more slowly each time, and recovers when it's back", async () => {
  jest.useFakeTimers();
  try {
    browser.link = "foo";
    browser.down = true;
    await import("catboat/doc");
    expect(stands("#lists")).toBe(""); // not yet tried
    const first = closed(sockets[0]!);
    // a write made before the first socket is in waits for it; that try lost, it is refused then, not when a socket
    // comes, and never sent late
    const early = $<CatboatDoc>("#list").write("an-item", null, { text: "early" });
    await first;
    expect(await early).toBe("That wasn’t sent: try again in a moment.");
    expect(said()).toBe("That wasn’t sent: try again in a moment.");
    $("#no").textContent = "";
    // lost: nothing in a doc can be used, and nothing is said in words (the stylesheet says it)
    expect([stands("#lists"), stands("#members"), stands("#list"), said()]).toEqual(["lost!", "lost!", "lost!", ""]);
    // backoff doubles each time: 1000ms, 2000ms, 4000ms
    jest.advanceTimersByTime(999);
    expect(sockets.length).toBe(1);
    jest.advanceTimersByTime(1);
    expect(sockets.length).toBe(2);
    await closed(sockets[1]!);
    jest.advanceTimersByTime(1999);
    expect(sockets.length).toBe(2);
    jest.advanceTimersByTime(1);
    expect(sockets.length).toBe(3);
    await closed(sockets[2]!);
    jest.advanceTimersByTime(3999);
    expect(sockets.length).toBe(3);
    // the server back, the 4th try opens what the page names and draws each thing
    browser.down = false;
    jest.advanceTimersByTime(1);
    expect(sockets.length).toBe(4);
  } finally {
    jest.useRealTimers();
  }
  await until(() => $("#members > a-member"), "the first member");
  expect(things("#members")).toEqual(["a-member:p1"]);
  expect([stands("#lists"), stands("#members"), stands("#list")]).toEqual(["in", "in", "in"]);
  // each thing is an element named by its kind, its body as attributes, its id as `key`
  await until(() => $("#list > an-item"), "the list's item");
  expect([things("#lists"), things("#list")]).toEqual([["a-list:Food"], ["the-list:Food", "an-item:milk"]]);
  expect($("#list > an-item").getAttribute("key")).toBe("1");
  expect(db.query(`select count(*) n from item where text = 'early'`).get()).toEqual({ n: 0 });
});

test("the document element: what it's told, what it asks, and what it leaves", async () => {
  const doc = $<CatboatDoc>("#list");
  // a field a body no longer has is taken off; `key` is the thing's id, and a `key` field becomes `data-key`
  doc.hear({ doc: doc.doc, kind: "an-item", key: 9, fields: { text: "tea", done: 1, key: "x", note: "hot" } });
  const tea = all("#list > an-item").at(-1)!;
  expect([tea.getAttribute("key"), tea.getAttribute("data-key"), tea.getAttribute("data-note")]).toEqual([
    "9",
    "x",
    "hot",
  ]);
  doc.hear({ doc: doc.doc, kind: "an-item", key: 9, fields: { text: "tea", done: null } });
  expect([tea.hasAttribute("data-note"), tea.hasAttribute("data-done"), tea.getAttribute("data-text")]).toEqual([
    false,
    false,
    "tea",
  ]);
  // gone is said to the page, whether or not the thing was here
  const gone: object[] = [];
  doc.addEventListener("gone", (e) => gone.push((e as CustomEvent).detail));
  doc.hear({ doc: doc.doc, kind: "an-item", key: 9, fields: null });
  doc.hear({ doc: doc.doc, kind: "an-item", key: 10, fields: null });
  expect(gone).toEqual([
    { kind: "an-item", key: 9 },
    { kind: "an-item", key: 10 },
  ]);
  expect(tea.isConnected).toBe(false);

  // a thing asks to be changed, and its doc writes it: the thing hears it back
  const milk = $("#list > an-item");
  milk.dispatchEvent(new CustomEvent("write", { detail: { text: "oat milk" }, bubbles: true }));
  await until(() => milk.getAttribute("data-text") === "oat milk", "the item to be changed");
  // a write is answered: "" once done (what changed heard first), or why not, said on the thing that asked
  const nos: [EventTarget | null, string][] = [];
  const no = (e: Event) => nos.push([e.target, (e as CustomEvent).detail]);
  addEventListener("no", no);
  // and each says it is made (`wrote`), by whatever asked: the page's own write, or a thing's
  const wrote: (EventTarget | null)[] = [];
  const made = (e: Event) => wrote.push(e.target);
  addEventListener("wrote", made);
  expect(await doc.write("an-item", milk.getAttribute("key"), { text: "soy milk" })).toBe("");
  expect(milk.getAttribute("data-text")).toBe("soy milk");
  const refused: Asked = new CustomEvent("write", { detail: { text: "" }, bubbles: true });
  milk.dispatchEvent(refused);
  expect([await refused.answered, nos]).toEqual(["an item needs words", [[milk, "an item needs words"]]]);
  expect(wrote).toEqual([doc, milk]);
  removeEventListener("no", no);
  removeEventListener("wrote", made);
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
  const loose = document.createElement("catboat-doc");
  loose.setAttribute("doc", "lists");
  await Bun.sleep(10);
  expect(sent.mock.calls.length).toBe(2);
  sent.mockRestore();
});

test("doc.say sends a custom message on the shared page socket", async () => {
  const ws = sockets.at(-1)!;
  const sent = spyOn(ws, "send");
  try {
    expect(await $<CatboatDoc>("#lists").say({ ping: 1 })).toBe(true);
    expect(sent).toHaveBeenCalledWith(JSON.stringify({ ping: 1 }));
  } finally {
    sent.mockRestore();
  }
});

test("a doc asked for afresh waits for its whole: a thing told before it was meant for one of that name open before", async () => {
  // the page has the list open; another of its docs asks for it too, and a change to the list, said to the page's
  // first, comes before the second's whole
  const doc = document.createElement("catboat-doc") as CatboatDoc;
  doc.id = "again";
  doc.setAttribute("doc", "list/1");
  document.body.append(doc);
  try {
    await doc.open(); // asked for, as the page's socket is in
    doc.hear({ kind: "an-item", key: 99, fields: { text: "told before" } } as never);
    expect(things("#again")).toEqual([]);
    await until(() => things("#again").length > 0, "the whole");
    expect(things("#again")).toEqual(things("#list"));
    // whole, what it is told goes in
    doc.hear({ kind: "an-item", key: 99, fields: { text: "told after" } } as never);
    expect(things("#again").at(-1)).toBe("an-item:told after");
  } finally {
    doc.remove();
  }
});

test("a guest page told its code pass keeps it, for its code's addresses, and says so", () => {
  let told = 0;
  const hear = () => told++;
  addEventListener("code-pass", hear);
  try {
    const ws = sockets.at(-1)!;
    ws.onmessage!.call(ws, new MessageEvent("message", { data: JSON.stringify({ codePass: "a-pass" }) }));
    expect([document.documentElement.dataset.codePass, told]).toEqual(["a-pass", 1]);
  } finally {
    removeEventListener("code-pass", hear);
    delete document.documentElement.dataset.codePass;
  }
});

test("a socket lost is opened again, and every document with it", async () => {
  const lost = sockets.at(-1)!;
  const food = $("#lists > a-list");
  jest.useFakeTimers();
  let tries: number;
  try {
    // a write while it closes is not sent, and the page says so; what's open is opened again by the next
    const sent = spyOn(lost, "send");
    const closed = new Promise<void>((resolve) => lost.addEventListener("close", () => resolve(), { once: true }));
    lost.close();
    expect(await $<CatboatDoc>("#lists").write("a-list", null, { name: "Lost" })).toBe(
      "That wasn’t sent: try again in a moment.",
    );
    expect(said()).toBe("That wasn’t sent: try again in a moment.");
    expect(sent).not.toHaveBeenCalled();
    // while it waits to try again, nothing asked of it opens a socket early: it waits for the one to come
    await closed;
    tries = sockets.length;
    // the store changes while the page is away, as by another's write it wasn't there to hear
    db.run(`insert into list (name) values ('Away')`);
    // a doc named anew meanwhile is emptied at once: what it showed was the other's, and a thing left
    // there could be written through the new name. Named as it was again, it is opened when the socket comes
    expect(things("#list").length).toBeGreaterThan(0);
    $("#list").setAttribute("doc", "list/9");
    expect(things("#list")).toEqual([]);
    $("#list").setAttribute("doc", "list/1");
    // every doc says it's lost, and nothing in one can be used; one put on the page meanwhile is the same
    expect([stands("#lists"), stands("#members"), stands("#list")]).toEqual(["lost!", "lost!", "lost!"]);
    void $<CatboatDoc>("#members").open();
    const stray = document.body.appendChild(document.createElement("catboat-doc")) as CatboatDoc;
    stray.setAttribute("doc", "lists");
    expect(stands(stray)).toBe("lost!");
    // a write made meanwhile isn't kept to be sent late: it isn't sent, and its doc says so
    $("#no").textContent = "";
    expect(await stray.write("a-list", null, { name: "Late" })).toBe("That wasn’t sent: try again in a moment.");
    expect(said()).toBe("That wasn’t sent: try again in a moment.");
    stray.remove();
    // just before the reconnect delay, no socket has opened yet; at the delay it opens
    jest.advanceTimersByTime(999);
    expect(sockets.length).toBe(tries);
    jest.advanceTimersByTime(1);
  } finally {
    jest.useRealTimers();
  }
  await until(
    () => sockets.at(-1) !== lost && $("#list > the-list") && $("#members > a-member"),
    "the page to come back",
  );
  // come back, each doc is put right where it stands, never emptied: the same elements, and what changed
  await until(() => things("#lists").length === 2, "the list made while away");
  expect([things("#lists"), $("#lists > a-list")]).toEqual([["a-list:Food", "a-list:Away"], food]);
  // one socket came, and each doc is open on it once
  expect(sockets.length).toBe(tries + 1);
  expect([stands("#lists"), stands("#members"), stands("#list")]).toEqual(["in", "in", "in"]);
  expect(
    s
      .heard()
      .map(({ doc, n }) => ({ doc, n }))
      .sort((a, b) => a.doc.localeCompare(b.doc)),
  ).toEqual([
    { doc: "list/1", n: 1 },
    { doc: "lists", n: 1 },
    { doc: "members", n: 1 },
  ]);
});

test("its link replaced, the page is emptied, says so once, and tries no more", async () => {
  // as when whoever gave the link replaces it
  links.clear();
  const ws = sockets.at(-1)!;
  const tries = sockets.length;
  let nos = 0;
  let cleared = 0;
  addEventListener("no", () => nos++);
  $("#members").addEventListener("changed", () => cleared++);
  jest.useFakeTimers();
  try {
    const closed = new Promise<void>((resolve) =>
      ws.readyState === WebSocket.CLOSED ? resolve() : ws.addEventListener("close", () => resolve(), { once: true }),
    );
    // a write sent as it's shut out is answered why, and that is said once, by the page
    const mine = $<CatboatDoc>("#lists").write("a-list", null, { name: "Mine still?" });
    expect(await mine).toBe("That link opens nothing.");
    await closed;
    expect(said()).toBe("That link opens nothing.");
    // out, not lost: it isn't trying, and nothing can be used
    expect([things("#members"), nos, cleared, stands("#members"), stands("#lists")]).toEqual([
      [],
      1,
      1,
      "out!",
      "out!",
    ]);
    // what's written after is not sent, and the page goes on saying why
    $("#no").textContent = "";
    expect(await $<CatboatDoc>("#lists").write("a-list", null, { name: "And now?" })).toBe("That link opens nothing.");
    expect(said()).toBe("That link opens nothing.");
    // advance well past any backoff window: no reconnect is ever attempted
    jest.advanceTimersByTime(60_000);
    expect(sockets.length).toBe(tries);
    // neither was written: there are still the two lists
    expect(db.query(`select count(*) n from list`).get()).toEqual({ n: 2 });
  } finally {
    jest.useRealTimers();
  }
});

test("catboat-doc dispatches a non-bubbling changed event on whole fill, patch, deletion, and doc switch", async () => {
  const doc = document.createElement("catboat-doc") as CatboatDoc;
  doc.setAttribute("doc", "lists");
  document.body.append(doc);
  let docEvents = 0;
  let bubbled = 0;
  const onBubble = () => bubbled++;
  doc.addEventListener("changed", () => docEvents++);
  document.body.addEventListener("changed", onBubble);
  try {
    doc.hear({ things: [{ kind: "a-list", key: 1, fields: { name: "One" } }] } as never);
    doc.hear({ kind: "a-list", key: 1, fields: { name: "Two" } } as never);
    doc.hear({ kind: "a-list", key: 1, fields: null } as never);
    doc.setAttribute("doc", "other");
    await Promise.resolve();
    expect([docEvents, bubbled]).toEqual([4, 0]);
  } finally {
    document.body.removeEventListener("changed", onBubble);
    doc.remove();
  }
});
