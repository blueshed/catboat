// Happy-DOM page smoke & interaction tests for the six Blank patterns not rendered in `patterns.test.ts` or
// `dungeon.test.ts` (`inbox`, `poll`, `board`, `bookings`, `reminders`, `search`), plus generated assembly CSS check.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { written as japanWritten } from "../../examples/assemblies/japan.ts";
import { written as listsWritten } from "../../examples/assemblies/lists.ts";
import { written as northwindWritten } from "../../examples/assemblies/northwind.ts";
import { write } from "../../examples/assemblies/patterns.ts";
import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, part, states, type, until } from "../dom.ts";

const SIX = ["inbox", "poll", "board", "bookings", "reminders", "search"] as const;
const TAGS = [
  "inbox-page",
  "the-inbox",
  "a-letter",
  "poll-page",
  "a-poll",
  "the-poll",
  "a-choice",
  "board-page",
  "my-score",
  "a-player",
  "bookings-page",
  "a-space",
  "the-space",
  "a-booking",
  "reminders-page",
  "a-reminder",
  "search-page",
  "the-search",
  "a-note",
] as const;

const dir = `${tmpdir()}/catboat-blank-pattern-pages-${process.pid}`;
const { db, server, s, writer } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) });
const at = `http://localhost:${server.port}`;
let sam = 0;

const tested = (key: number) =>
  db.query<{ tested: string }, [number]>(`select tested from catboat_assembly where id = ?`).get(key);

/** Track `hashchange` listeners added by the active pattern page so `mountPage` removes them between routes. */
const hashListeners: EventListenerOrEventListenerObject[] = [];
const mounted: Element[] = [];

function unmountPage() {
  for (const fn of hashListeners.splice(0)) window.removeEventListener("hashchange", fn);
  for (const el of mounted.splice(0)) el.remove();
  location.hash = "";
}

function mountPage(tag: string) {
  unmountPage();
  const code = document.getElementById("code")!;
  const page = document.createElement(tag);
  code.before(page);
  mounted.push(page);
}

beforeAll(async () => {
  for (const name of SIX) {
    const { key } = (JSON.parse(await write(`${at}${writer}`, name)) as { key: number }[])[0]!;
    await until(() => tested(key)?.tested, `${name} tested`);
    const { version } = s.read(1, "assemblies").find((t) => t.key === key)!.fields as { version: number };
    s.write(1, { doc: "assemblies", kind: "an-assembly", key, fields: { approve: { draft: 1, version } } });
  }
  s.close(1, ["assemblies"]);
  s.write(1, { doc: "members", kind: "a-member", key: 1, fields: { name: "Peter" } });
  s.write(1, { doc: "members", kind: "a-member", fields: { name: "Sam" } });
  sam = db.query<{ id: number }, []>(`select id from member where name = 'Sam'`).get()!.id;

  browser.link = "foo";
  enter(`${at}/inbox`);
  if (!("Option" in globalThis)) {
    Object.defineProperty(globalThis, "Option", {
      configurable: true,
      writable: true,
      value: function Option() {
        return document.createElement("option");
      },
    });
  }
  const nativeAdd = window.addEventListener.bind(window);
  window.addEventListener = ((
    type: string,
    listener: EventListenerOrEventListenerObject,
    opts?: boolean | AddEventListenerOptions,
  ) => {
    if (type === "hashchange") hashListeners.push(listener);
    return nativeAdd(type, listener, opts);
  }) as typeof window.addEventListener;

  const html = await (await fetch(`${at}/`, { headers: { cookie: "link=foo" } })).text();
  document.body.innerHTML = html.slice(html.indexOf(">", html.indexOf("<body")) + 1, html.indexOf("</body>"));
  await import("../../examples/blank/page.ts");
  await until(
    () => TAGS.every((tag) => customElements.get(tag) !== undefined),
    "all 6 pattern custom elements defined",
  );
  await until(() => document.querySelectorAll("#members > a-member").length === 2, "members doc loaded");
});

afterAll(async () => {
  unmountPage();
  await leave();
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("inbox pattern UI renders letters, toggles read state, and sends a reply", async () => {
  s.write(sam, { doc: "inbox", kind: "a-letter", fields: { to: "Peter", text: "Keys are on the hook" } });
  mountPage("inbox-page");
  await until(() => document.querySelector("a-letter"), "incoming letter rendered");
  expect(part(document.querySelector("the-inbox"), "unread").textContent).toBe("1 unread");
  const letter = document.querySelector("a-letter")!;
  expect([part(letter, "from").textContent, part(letter, "text").textContent]).toEqual(["Sam", "Keys are on the hook"]);

  part(letter, "toggle").click();
  await until(
    () => part(document.querySelector("the-inbox"), "unread").textContent === "Nothing unread",
    "marked read",
  );

  const to = document.getElementById("to") as HTMLInputElement;
  const text = document.getElementById("text") as HTMLInputElement;
  to.dispatchEvent(new Event("focus"));
  expect([...document.querySelectorAll("#people option")].map((o) => (o as HTMLOptionElement).value)).toEqual(["Sam"]);
  to.value = "Sam";
  text.value = "Thanks!";
  document.getElementById("send")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await until(
    () => s.read(sam, "inbox").some((t) => t.kind === "a-letter" && t.fields?.text === "Thanks!"),
    "reply sent",
  );
});

test("poll pattern UI creates a poll, adds choices, and casts a vote with live bar update", async () => {
  mountPage("poll-page");
  await until(() => states.get(document.getElementById("list")!)?.has("in"), "polls doc open");
  const newPoll = document.getElementById("new-poll") as HTMLInputElement;
  newPoll.value = "Where for lunch?";
  document.getElementById("add-poll")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await until(() => document.querySelector("#list > a-poll"), "poll row rendered");
  expect(part(document.querySelector("#list > a-poll"), "words").textContent).toBe("Where for lunch?");

  location.hash = "#/poll/1";
  window.dispatchEvent(new Event("hashchange"));
  await until(() => document.querySelector("#here > the-poll"), "poll detail opened");
  expect(part(document.querySelector("#here > the-poll"), "words").textContent).toBe("Where for lunch?");

  const newChoice = document.getElementById("new-choice") as HTMLInputElement;
  for (const label of ["Tacos", "Ramen"]) {
    newChoice.value = label;
    document.getElementById("add-choice")!.dispatchEvent(new Event("submit", { cancelable: true }));
    await until(
      () => [...document.querySelectorAll("#here > a-choice")].some((c) => part(c, "text").textContent === label),
      `choice ${label} rendered`,
    );
  }
  const tacos = document.querySelector("#here > a-choice")!;
  part(tacos, "toggle").click();
  await until(() => part(tacos, "toggle").getAttribute("aria-pressed") === "true", "vote recorded");
  expect(part(tacos, "bar").style.inlineSize).toBe("100%");
  expect(part(document.querySelector("#here > the-poll"), "votes").textContent).toBe("1 vote, yours among them");
});

test("board pattern UI updates personal score and renders leaderboard places", async () => {
  mountPage("board-page");
  await until(() => document.querySelector("#board > my-score"), "my-score rendered");
  const mine = document.querySelector("#board > my-score")!;
  expect(part(mine, "place").textContent).toBe("You have no score yet");

  part(mine, "more").click();
  await until(() => document.querySelector("#board > a-player"), "player ranked on board");
  expect(part(mine, "place").textContent).toBe("You're number 1, the top");
  const player = document.querySelector("#board > a-player")!;
  expect([
    part(player, "place").textContent,
    part(player, "words").textContent,
    part(player, "points").textContent,
  ]).toEqual(["1", "Peter", "1"]);

  part(mine, "less").click();
  await until(() => mine.getAttribute("data-points") === "0", "score decremented");
});

test("bookings pattern UI adds a space, opens it, and creates a booking", async () => {
  mountPage("bookings-page");
  await until(() => states.get(document.getElementById("list")!)?.has("in"), "spaces doc open");
  const newSpace = document.getElementById("new-space") as HTMLInputElement;
  newSpace.value = "Studio";
  document.getElementById("add-space")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await until(() => document.querySelector("#list > a-space"), "space rendered");
  expect(part(document.querySelector("#list > a-space"), "words").textContent).toBe("Studio");

  location.hash = "#/space/1";
  window.dispatchEvent(new Event("hashchange"));
  await until(() => document.querySelector("#here > the-space"), "space detail opened");
  expect(part(document.querySelector("#here > the-space"), "words").textContent).toBe("Studio");

  (document.getElementById("starts") as HTMLInputElement).value = "2027-03-01T10:00";
  (document.getElementById("ends") as HTMLInputElement).value = "2027-03-01T11:30";
  document.getElementById("book")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await until(() => document.querySelector("#here > a-booking"), "booking rendered");
  const booking = document.querySelector("#here > a-booking")!;
  expect(part(booking, "by").textContent).toBe("Peter");
  expect(part(booking, "when").textContent).toContain("–");
});

test("reminders pattern UI adds and formats a reminder", async () => {
  mountPage("reminders-page");
  await until(() => states.get(document.getElementById("reminders")!)?.has("in"), "reminders doc open");
  (document.getElementById("text") as HTMLInputElement).value = "Buy coffee";
  (document.getElementById("due") as HTMLInputElement).value = "2027-04-01T09:30";
  document.getElementById("remind")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await until(() => document.querySelector("#reminders > a-reminder"), "reminder rendered");
  const rem = document.querySelector("#reminders > a-reminder")!;
  expect(part(rem, "words").textContent).toBe("Buy coffee");
  expect(part(rem, "when").textContent.length).toBeGreaterThan(4);
});

test("search pattern UI adds notes and filters results live via the-search", async () => {
  mountPage("search-page");
  await until(() => document.querySelector("#search > the-search"), "the-search rendered");
  const search = document.querySelector("#search > the-search")!;
  const noteInput = document.getElementById("new-note") as HTMLInputElement;
  noteInput.value = "Sourdough starter";
  document.getElementById("add-note")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await until(() => part(search, "notes").textContent === "1 note in all", "first note counted");
  noteInput.value = "Bicycle pump";
  document.getElementById("add-note")!.dispatchEvent(new Event("submit", { cancelable: true }));
  await until(() => part(search, "notes").textContent === "2 notes in all", "second note counted");
  expect(document.querySelectorAll("#search > a-note")).toHaveLength(0);

  const query = part<HTMLInputElement>(search, "name");
  type(query, "sourdough");
  query.dispatchEvent(new Event("change"));
  await until(() => document.querySelectorAll("#search > a-note").length === 1, "filtered to matching note");
  expect(part(document.querySelector("#search > a-note"), "words").textContent).toBe("Sourdough starter");
});

test("generated Blank assemblies (lists, northwind, japan) resolve all fallback-free CSS custom properties", async () => {
  const root = new URL("../..", import.meta.url).pathname;
  const cssDefs = (css: string) => new Set([...css.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]!));
  const bareRefs = (css: string) => [
    ...new Set([...css.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)\s*\)/g)].map((m) => m[1]!)),
  ];
  const base = new Set([
    ...cssDefs(await Bun.file(`${root}src/page.css`).text()),
    ...cssDefs(await Bun.file(`${root}examples/blank/blank.css`).text()),
  ]);
  const missing: string[] = [];
  for (const [name, written] of [
    ["lists", await listsWritten()],
    ["northwind", await northwindWritten()],
    ["japan", await japanWritten()],
  ] as const) {
    const styles = Object.entries(written.code).filter(([file]) => file.endsWith(".css"));
    // an assembly's stylesheets are on the page together: what one says, another may use
    const defs = cssDefs(styles.map(([, code]) => code).join("\n"));
    for (const [file, code] of styles) {
      for (const v of bareRefs(code)) if (!base.has(v) && !defs.has(v)) missing.push(`${name}/${file}: ${v}`);
    }
  }
  expect(missing).toEqual([]);
});
