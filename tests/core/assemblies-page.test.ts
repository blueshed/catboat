// `catboat/code` and `catboat/an-assembly`, in happy-dom with no server: styles, native ES module loading,
// hot-append vs reload, assembly rows, the Agent popover, and Preview's CSP-locked frame.
import { afterAll, beforeAll, expect, jest, mock, setSystemTime, spyOn, test } from "bun:test";

import { drawn, enter, leave, part } from "../dom.ts";
import { approve } from "./assemblies-harness.ts";

let doc: HTMLElement;
const said: string[] = [];
const asked: unknown[] = [];
/** Each is a thing of its kind, by its name, as `code` says it. */
const KIND = { css: "a-style", js: "a-component", sql: "a-migration" } as const;
const CODE = Object.values(KIND).join(", ");
/** The scripts' own doc: a script run stays on the page, as the plan names it, while the styles beside it come and go. */
let scripts: HTMLElement;
/** Mock module server for ES module imports in happy-dom (todos 248, 289). */
const modules = new Map<string, string>();
let modServer: ReturnType<typeof Bun.serve>;
let lastModPath = "";
/** What the plan names, in order: each script put, after those before it, its code from assembly 1. */
const plan: string[] = [];
const planned = (...names: string[]) => {
  plan.push(...names.filter((n) => !plan.includes(n)));
  const it = scripts.querySelector("a-plan") ?? scripts.appendChild(document.createElement("a-plan"));
  it.setAttribute("data-version", "1");
  it.setAttribute("data-approved", "2026-12-23T15:40:09Z");
  it.setAttribute("data-scripts", JSON.stringify(plan.map((n) => [n, 1])));
};
const put = (name: string, code: string) => {
  if (name.endsWith(".js")) {
    modules.set(name, code);
    planned(name);
    return scripts.querySelector("a-plan")!;
  }
  const it = doc.appendChild(document.createElement(KIND[name.split(".").pop() as keyof typeof KIND]));
  it.setAttribute("key", name);
  it.setAttribute("data-code", code);
  return it;
};

beforeAll(async () => {
  modServer = Bun.serve({
    port: 0,
    fetch(req) {
      lastModPath = new URL(req.url).pathname;
      const name = lastModPath.split("/").pop()!;
      const body = modules.get(name);
      if (body == null) return new Response("not found", { status: 404 });
      return new Response(body, { headers: { "content-type": "text/javascript; charset=utf-8" } });
    },
  });
  enter(`http://localhost:${modServer.port}/`);
  const { resetCode } = await import("catboat/code");
  resetCode();
  await import("catboat/an-assembly");
  document.body.innerHTML = `<catboat-doc></catboat-doc><footer></footer>`;
  doc = document.querySelector("catboat-doc")!;
  scripts = document.head.appendChild(document.createElement("catboat-doc"));
  addEventListener("no", (e) => said.push((e as CustomEvent).detail));
  addEventListener("write", (e) => asked.push((e as CustomEvent).detail));
});
afterAll(async () => {
  await leave();
  await modServer.stop(true);
});

test("code is drawn as its name says: a style as its look, a web component run, the page a web component's; a migration, not at all", async () => {
  const { ready } = await import("catboat/code");
  const css = put("lists.css", `nav { color: red }`);
  // the page's own element is placed before the doc, for a web component to draw, taking no place of its own; a
  // style's sheet is inside it (review 041)
  expect(document.body.innerHTML).toBe(
    `<home-page data-catboat-page=""></home-page><catboat-doc>` +
      `<a-style key="lists.css" data-code="nav { color: red }"><style>nav { color: red }</style></a-style></catboat-doc>` +
      `<footer></footer>`,
  );
  // changed, what it made is made again; told the same, it isn't
  const style = document.querySelector("style");
  css.setAttribute("data-code", `nav { color: red }`);
  expect(document.querySelector("style")).toBe(style);
  css.setAttribute("data-code", `nav { color: blue }`);
  expect([...document.querySelectorAll("style")].map((s) => s.textContent)).toEqual(["nav { color: blue }"]);
  // changed, a style stays where it stood among the others, as the doc orders them (review 019)
  const after = put("more.css", `nav { color: green }`);
  css.setAttribute("data-code", `nav { color: red }`);
  const sheets = () => [...document.querySelectorAll("style")].map((s) => s.textContent);
  expect(sheets()).toEqual(["nav { color: red }", "nav { color: green }"]);
  expect(document.querySelector("style")).toBe(style);
  // moved in the doc, its sheet moves with it, not drawn again (review 041)
  doc.prepend(after);
  expect([sheets(), css.querySelector("style")]).toEqual([["nav { color: green }", "nav { color: red }"], style]);
  after.remove();
  // the web component that defines it draws what the page holds (as a native ES module)
  put(
    "home-page.js",
    `import { define } from "catboat/thing";
     define("home-page", class extends HTMLElement { connectedCallback() { this.innerHTML = "<main>home</main>"; } });`,
  );
  await Bun.sleep(0);
  await ready();
  expect(document.querySelector("home-page > main")).not.toBeNull();
  document.querySelector("main")!.remove();
  const sql = put("lists.sql", `<b>not drawn</b>`);
  expect(document.querySelector("b")).toBeNull();
  // gone, what it put in the page goes with it; the page's element is the page's
  for (const it of [css, sql]) it.remove();
  expect(document.querySelector("style")).toBeNull();
  document.querySelector("home-page")!.remove();

  // at /customer, the page is `customer-page`
  history.pushState({}, "", "/customer");
  const look = put("a.css", `p { color: red }`);
  expect([document.querySelector("customer-page"), document.querySelector("home-page")]).toEqual([
    expect.anything(),
    null,
  ]);
  look.remove();
  document.querySelector("customer-page")!.remove();
  history.pushState({}, "", "/");
  // a page element already present in HTML is marked with `data-catboat-page` too (review 073, finding 2)
  const existing = document.createElement("home-page");
  doc.before(existing);
  const marked = put("b.css", `p { color: green }`);
  expect(existing.hasAttribute("data-catboat-page")).toBe(true);
  marked.remove();
  existing.remove();
  // a frame trying an assembly is told the page it tries, whatever its own address; a path that names no element
  // places none
  document.documentElement.dataset.page = "/guest";
  look.setAttribute("key", "b.css");
  doc.append(look);
  expect(document.querySelector("guest-page")).not.toBeNull();
  look.remove();
  document.querySelector("guest-page")!.remove();
  // a page's name may be words joined, as an element's is (review 019)
  document.documentElement.dataset.page = "/my-orders";
  doc.append(look);
  expect(document.querySelector("my-orders-page")).not.toBeNull();
  look.remove();
  document.querySelector("my-orders-page")!.remove();
  document.documentElement.dataset.page = "/a/b";
  doc.append(look);
  expect(document.body.innerHTML).toStartWith("<catboat-doc>");
  look.remove();
  delete document.documentElement.dataset.page;
  expect(document.body.innerHTML).toBe("<catboat-doc></catboat-doc><footer></footer>");
});

test("the last assembly approved says what it does as a notice, once in a browser, for the page to show (todo 51)", () => {
  localStorage.clear();
  const notices: string[] = [];
  const hear = (e: Event) => notices.push((e as CustomEvent).detail);
  addEventListener("said", hear);
  const change = doc.appendChild(document.createElement("a-change"));
  change.setAttribute("key", "3");
  change.setAttribute("data-says", "Items go in aisles");
  change.remove();
  // made with its words before it is put on the page, or drawn from the page's own text, it says them once it is
  // there, and once: moved, it doesn't again (review 023)
  const made = document.createElement("a-change");
  made.setAttribute("data-says", "Steps wait on steps");
  doc.append(made);
  doc.append(made);
  made.remove();
  doc.innerHTML = `<a-change key="5" data-says="Orders ring in"></a-change>`;
  doc.replaceChildren();
  // told it in this browser, it isn't told again: the page loaded again, or another page
  doc.innerHTML = `<a-change key="5" data-says="Orders ring in"></a-change>`;
  doc.replaceChildren();
  // a frame of no origin of its own has no storage, and is refused it: there, it is said each time it is drawn
  const storage = Object.getOwnPropertyDescriptor(globalThis, "localStorage")!;
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    get: () => {
      throw new DOMException("The document is sandboxed", "SecurityError");
    },
  });
  doc.innerHTML = `<a-change key="5" data-says="Orders ring in"></a-change>`;
  doc.replaceChildren();
  Object.defineProperty(globalThis, "localStorage", storage);
  removeEventListener("said", hear);
  expect(notices).toEqual(["Items go in aisles", "Steps wait on steps", "Orders ring in", "Orders ring in"]);
});

test("what is run is run once as a native ES module, with no global catboat", async () => {
  const { ready } = await import("catboat/code");
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  put(
    "a-thing.js",
    `import { Thing, define, template } from "catboat/thing";
     globalThis.__hasGlobalCatboat = "catboat" in globalThis;
     define("a-thing", class extends Thing { constructor() { super(template("<b part='words'>drawn</b>")); } });`,
  );
  await Bun.sleep(0);
  await ready();
  const thing = doc.appendChild(document.createElement("a-thing"));
  expect([
    part(thing, "words").textContent,
    (globalThis as { __hasGlobalCatboat?: boolean }).__hasGlobalCatboat,
  ]).toEqual(["drawn", false]);
  // told the same plan again, it isn't run again nor reloaded
  planned("a-thing.js");
  await Bun.sleep(0);
  await ready();
  expect(reload).not.toHaveBeenCalled();
  reload.mockRestore();

  // one that fails says so, under its name; throwing a non-Error value reports it cleanly without stopping others
  // in the same batch; appending onto a failed prefix reloads coherently (review 056, finding 2)
  const { resetCode } = await import("catboat/code");
  const error = spyOn(console, "error").mockImplementation(() => {});
  put("broken.js", `nothing.here()`);
  await Bun.sleep(0);
  await ready();
  expect(said).toEqual([expect.stringContaining("broken.js:")]);
  expect(error.mock.calls[0]![0]).toBe("broken.js");
  // appending after a failed module triggers a coherent reload rather than skipping the broken prefix
  const reloadFailed = spyOn(location, "reload").mockImplementation(() => {});
  modules.set("after-broken.js", "globalThis.__afterBroken = true;");
  planned("after-broken.js");
  await Bun.sleep(0);
  await ready();
  expect([reloadFailed.mock.calls.length, (globalThis as { __afterBroken?: boolean }).__afterBroken]).toEqual([
    1,
    undefined,
  ]);
  reloadFailed.mockRestore();
  // reset for independent non-Error throw + native import() fallback assertions
  resetCode();
  plan.length = 0;
  said.length = 0;
  modules.set("null-throw.js", "throw null;");
  modules.set("after-null.js", "globalThis.__afterNull = true;");
  planned("null-throw.js", "after-null.js");
  await Bun.sleep(0);
  await ready();
  expect([said, (globalThis as { __afterNull?: boolean }).__afterNull]).toEqual([["null-throw.js: null"], true]);
  resetCode();
  plan.length = 0;
  // native import() fallback when __catboatImport hook is absent (real browser path)
  const savedImport = (globalThis as { __catboatImport?: unknown }).__catboatImport;
  delete (globalThis as { __catboatImport?: unknown }).__catboatImport;
  try {
    said.length = 0;
    planned("native-fallback.js");
    await Bun.sleep(0);
    await ready();
    expect(said).toEqual([expect.stringContaining("native-fallback.js:")]);
  } finally {
    (globalThis as { __catboatImport?: unknown }).__catboatImport = savedImport;
  }
  resetCode();
  plan.length = 0;
  error.mockRestore();
});

test("a web component imports from catboat and from the scripts beside it (named, default, namespace, re-export) in ES module order", async () => {
  said.length = 0;
  const { order, ready } = await import("catboat/code");
  const before = order().length;
  modules.set("routed.js", `import { route, mark } from "catboat/route";\nexport default [typeof route, typeof mark];`);
  modules.set(
    "fields.js",
    `import { Thing as Base } from "catboat/thing";
export class Fields extends Base {}
const money = (cents) => "$" + (cents / 100).toFixed(2);
export { money };`,
  );
  modules.set(
    "an-entry.js",
    `import { define, template } from "catboat/thing";
import * as F from "./fields.js";
import routed from "./routed.js";
globalThis.__routedTypes = routed;
define("an-entry", class extends F.Fields { constructor() { super(template("<b part='words'></b>")); this.$("words").textContent = F.money(250); } });`,
  );
  planned("routed.js", "an-entry.js", "fields.js");
  await Bun.sleep(0);
  await ready();
  const entry = doc.appendChild(document.createElement("an-entry"));
  expect([part(entry, "words").textContent, (globalThis as { __routedTypes?: string[] }).__routedTypes]).toEqual([
    "$2.50",
    ["function", "function"],
  ]);
  expect(order().slice(before)).toEqual(["routed.js", "an-entry.js", "fields.js"]);

  // a failing module or missing relative import is reported under its name without stopping independent scripts
  const { resetCode } = await import("catboat/code");
  const error = spyOn(console, "error").mockImplementation(() => {});
  modules.set("fails.js", `export const it = nothing.here;`);
  modules.set("lost.js", `import "./gone.js";`);
  planned("fails.js", "lost.js");
  await Bun.sleep(0);
  await ready();
  expect(said).toEqual([expect.stringContaining("fails.js:"), expect.stringContaining("lost.js:")]);
  error.mockRestore();
  resetCode();
  plan.length = 0;

  // native ES module evaluation order: shared dependency runs once before every importer
  const runs = ((globalThis as { runs?: string[] }).runs = [] as string[]);
  modules.set("three.js", `globalThis.runs.push("three");`);
  modules.set("one.js", `import "./three.js";\nglobalThis.runs.push("one");`);
  modules.set("two.js", `import "./three.js";\nglobalThis.runs.push("two");`);
  planned("one.js", "two.js", "three.js");
  await Bun.sleep(0);
  await ready();
  expect(runs).toEqual(["three", "one", "two"]);

  // guest ?link= page awaits codePass and requests /code/p/<pass>/v/<version>/<name> (todo 289)
  history.pushState({}, "", "/?link=guest-tok");
  modules.set("guest-mod.js", `globalThis.__guestLoaded = true;`);
  planned("guest-mod.js");
  await Bun.sleep(5);
  expect((globalThis as { __guestLoaded?: boolean }).__guestLoaded).toBeUndefined();
  document.documentElement.dataset.codePass = "live-code-pass";
  dispatchEvent(new Event("code-pass"));
  await ready();
  expect([(globalThis as { __guestLoaded?: boolean }).__guestLoaded, lastModPath]).toEqual([
    true,
    "/code/p/live-code-pass/v/1-20261223154009/guest-mod.js",
  ]);
  // a subsequent guest module reuses the already-stored codePass immediately
  modules.set("guest-mod2.js", `globalThis.__guestLoaded2 = true;`);
  planned("guest-mod2.js");
  await Bun.sleep(0);
  await ready();
  expect((globalThis as { __guestLoaded2?: boolean }).__guestLoaded2).toBe(true);
  // reconnecting with a rotated codePass triggers a coherent reload rather than splitting module identity (review 056, finding 2)
  const guestReload = spyOn(location, "reload").mockImplementation(() => {});
  document.documentElement.dataset.codePass = "rotated-code-pass";
  modules.set("guest-mod3.js", `globalThis.__guestLoaded3 = true;`);
  planned("guest-mod3.js");
  await Bun.sleep(0);
  await ready();
  expect([guestReload.mock.calls.length, (globalThis as { __guestLoaded3?: boolean }).__guestLoaded3]).toEqual([
    1,
    undefined,
  ]);
  guestReload.mockRestore();
  delete document.documentElement.dataset.codePass;
  history.pushState({}, "", "/");
  resetCode();
  plan.length = 0;

  for (const it of doc.querySelectorAll(CODE)) it.remove();
});

test("an open page told a new plan runs only what follows what ran, unchanged; else it is loaded again, once, running none of it first (todo 224)", async () => {
  const { ready } = await import("catboat/code");
  const runs = ((globalThis as { runs?: string[] }).runs = [] as string[]);
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  // what is new after what ran, unchanged, runs: what it imports first, with no reload
  modules.set("five.js", `globalThis.runs.push("five");`);
  modules.set("four.js", `import "./five.js";\nglobalThis.runs.push("four");`);
  planned("four.js", "five.js");
  await Bun.sleep(0);
  await ready();
  expect([runs, reload.mock.calls.length]).toEqual([["five", "four"], 0]);
  // a plan naming a script replaced, from another assembly, and one new after it: reloads once and never loads six.js
  modules.set("six.js", `globalThis.runs.push("six");`);
  const told = scripts.querySelector("a-plan")!;
  told.setAttribute("data-scripts", JSON.stringify([...plan.map((n) => [n, n === "four.js" ? 2 : 1]), ["six.js", 1]]));
  told.setAttribute("data-version", "2");
  await Bun.sleep(0);
  await ready();
  expect([runs, reload.mock.calls.length]).toEqual([["five", "four"], 1]);
  told.setAttribute("data-scripts", JSON.stringify([["six.js", 1]]));
  await Bun.sleep(0);
  expect(reload).toHaveBeenCalledTimes(1);
  reload.mockRestore();
  // the change that came with it is said by the page loaded again, not kept as told by this one (review 024)
  localStorage.clear();
  const notices: string[] = [];
  const hear = (e: Event) => notices.push((e as CustomEvent).detail);
  addEventListener("said", hear);
  doc.insertAdjacentHTML("beforeend", `<a-change key="7" data-says="A thing, drawn again"></a-change>`);
  removeEventListener("said", hear);
  expect([notices, localStorage.getItem("catboat-said")]).toEqual([[], null]);
  doc.querySelector("a-change")!.remove();
  document.querySelector("home-page")?.remove();
  // the page is being loaded again: its scripts' doc goes
  scripts.remove();
});

test("an assembly's row: what it says, whose it is, what it did on a copy, and what it asks", async () => {
  document.body.innerHTML = `<an-assembly key="4" data-says="Ticks are green." data-by="Peter" data-via="claude" data-draft="3"
    data-tested="It runs.
Not tried yet: its page." data-fails="0" data-code='{"an-item.js":"1 + 1","old.css":""}' data-mine="1" data-against="0" data-version="0"></an-assembly>
    <an-assembly key="5" data-by="Sam" data-code="not json" data-against="0"></an-assembly>`;
  const [mine, sams] = [...document.querySelectorAll("an-assembly")];
  await drawn();
  const shown = (d: Element | undefined) =>
    ["words", "whose", "tested", "lines", "asked"].map((p) => part(d, p).textContent);
  expect(shown(mine)).toEqual([
    "Ticks are green.",
    "Peter, by claude",
    "It runs.",
    "── an-item.js\n1 + 1\n\n── old.css\n(it is taken away)",
    "Not tried yet: its page.",
  ]);
  expect(shown(sams)).toEqual(["", "Sam", "", "", ""]);
  // pending row has list Approve disabled until its store trial passes (todo 258; review 056)
  expect(part<HTMLButtonElement>(sams, "approve").disabled).toBe(true);
  // one that fails says why where whoever approves it looks, on as many lines as it takes
  sams!.setAttribute("data-tested", "It fails on a copy: a job needs words\nsay them in `words`");
  sams!.setAttribute("data-fails", "1");
  await drawn();
  expect(shown(sams)).toEqual(["", "Sam", "It fails on a copy: a job needs words\nsay them in `words`", "", ""]);
  expect(part<HTMLButtonElement>(sams, "approve").disabled).toBe(true);
  sams!.setAttribute("data-tested", "It runs.");
  sams!.setAttribute("data-fails", "0");
  await drawn();
  expect(part<HTMLButtonElement>(sams, "approve").disabled).toBe(false);
  // an edited draft (draft > 1) is previewed before it is approved, as its Approve says, until seen on the current
  // version (todo 299)
  expect([
    part<HTMLButtonElement>(mine, "approve").disabled,
    part(mine, "approve").textContent,
    part(mine, "version").textContent,
    part(mine, "version").hidden,
  ]).toEqual([false, "Preview to approve", "Edited — preview before approving.", false]);
  mine!.setAttribute("data-seen", "0");
  await drawn();
  expect([
    part<HTMLButtonElement>(mine, "approve").disabled,
    part(mine, "approve").textContent,
    part(mine, "version").textContent,
  ]).toEqual([false, "Approve", "You have previewed it on the app as it is."]);
  part(mine, "approve").click();
  part(sams, "approve").click();
  // × is tapped twice: the first asks, in its own words, and writes nothing; the second takes it away
  const drop = part(mine, "drop");
  drop.click();
  expect([drop.textContent, drop.getAttribute("aria-label"), asked.length]).toEqual(["Remove?", "Remove?", 2]);
  drop.click();
  expect([drop.textContent, drop.getAttribute("aria-label")]).toEqual(["×", "Remove this assembly"]);
  expect(asked.splice(0)).toEqual([approve(3, 0), approve(1, 0), null]);
});

test("the Agent panel: offered while there is a trial ID, which its words and its button copy; shut with the ID, and by a click in the frame (review 067)", async () => {
  document.body.innerHTML = `<an-assembly key="6" data-says="A desk." data-draft="1" data-version="0" data-tested="It runs." data-fails="0"></an-assembly>`;
  await drawn();
  const row = document.querySelector("an-assembly") as HTMLElement & { show(): void; hide(): void };
  const [toggle, panel] = [part<HTMLButtonElement>(row, "agent-toggle"), part(row, "agent")];
  const [id, copy, says] = [part(row, "trial"), part<HTMLButtonElement>(row, "trial-copy"), part(row, "copied")];
  // happy-dom has no popover: open or not is as the test says, and it is shut as the browser would be asked to
  let open = false;
  const shut = mock(() => void (open = false));
  panel.matches = ((q: string) => q === ":popover-open" && open) as typeof panel.matches;
  panel.hidePopover = shut;
  row.show();
  // Agent is offered only while there is an ID to give; its panel is no menu, and its button is named for what it
  // does (findings 1 and 2)
  expect([toggle.hidden, toggle.hasAttribute("aria-haspopup"), copy.getAttribute("aria-label")]).toEqual([
    true,
    false,
    "Copy the trial ID",
  ]);
  const told = (detail: object) => dispatchEvent(new CustomEvent("try", { detail: { try: 6, ...detail } }));
  told({ trial: "t-1" });
  expect([toggle.hidden, id.textContent]).toEqual([false, "t-1"]);
  // a click on the ID's words copies it, as one on its button does, and the panel says so
  const copied: string[] = [];
  const clipboard = spyOn(navigator.clipboard, "writeText").mockImplementation(async (t) => void copied.push(t));
  // the clipboard answers in turns of the same task: a wait by the clock would let happy-dom's frame load again, which
  // Preview takes for the draft leaving (review 060), and shuts
  const answered = async () => {
    for (let turn = 0; turn < 4; turn++) await Promise.resolve();
  };
  id.dispatchEvent(new MouseEvent("click", { bubbles: true }));
  await answered();
  expect([copied.splice(0), says.textContent]).toEqual([["t-1"], "Copied: paste it to your agent"]);
  // opened or closed again, the panel says nothing of the last copy
  panel.dispatchEvent(new Event("toggle"));
  expect(says.textContent).toBe("");
  // a browser that refuses says so, as one with no clipboard does
  clipboard.mockImplementation(() => Promise.reject(new Error("not allowed")));
  copy.click();
  await answered();
  expect(says.textContent).toBe("It couldn’t be copied here: select it, and copy it");
  clipboard.mockRestore();
  // the window's keys lost to another window leave the panel open, to paste the ID where the agent is; lost to the
  // frame, by a click in it, they shut it (finding 3)
  open = true;
  dispatchEvent(new Event("blur"));
  expect([shut.mock.calls.length, open]).toEqual([0, true]);
  const frame = part<HTMLIFrameElement>(row, "page");
  Object.defineProperty(row.shadowRoot, "activeElement", { configurable: true, get: () => frame });
  dispatchEvent(new Event("blur"));
  expect([shut.mock.calls.length, open]).toEqual([1, false]);
  // the copy ended: its ID is no longer given, nor what was said of copying it, and the panel is shut (finding 1)
  open = true;
  told({ expired: 1 });
  expect([toggle.hidden, id.textContent, says.textContent, open]).toEqual([true, "", "", false]);
  row.hide();
});

test("a row says what the assembly needs of each member: its sources, cells and credentials, by name", async () => {
  const needs = {
    cells: {
      "sources/harbour-weather": { json: {} },
      "sources/ask": {
        json: {
          kind: "post",
          url: "https://api.anthropic.com/v1/messages",
          from: "~/ask",
          into: "~/answer",
          credential: "claude",
        },
      },
      "harbour/max_wind": { json: 18 },
      "harbour/notes": { json: "", optional: true },
    },
    credentials: {
      weather: { host: "api.example.com", query: "key" },
      claude: { host: "api.anthropic.com", header: "x-api-key", posts: true, optional: true },
    },
  };
  const code = { "harbour.needs.json": JSON.stringify(needs), "broken.needs.json": "{ nope", "harbour.css": "p {}" };
  document.body.innerHTML = `<an-assembly key="7" data-says="A harbour." data-draft="1" data-against="0" data-version="0"
    data-tested="It runs." data-fails="0"></an-assembly>`;
  const row = document.querySelector<HTMLElement>("an-assembly")!;
  row.dataset.code = JSON.stringify(code);
  await drawn();
  // one that can't be read says nothing here: its trial says why
  expect(part(row, "account").textContent).toBe(
    "Adds harbour.needs.json; broken.needs.json; harbour.css. Needs of each member: sources harbour-weather, " +
      "ask (posts ask to api.anthropic.com with their credential claude, each time it changes, into answer); " +
      "cells harbour/max_wind, harbour/notes (optional); " +
      "credentials weather (for api.example.com), claude (for api.anthropic.com, to post with; optional).",
  );
  row.dataset.code = JSON.stringify({ "harbour.css": "p {}" });
  await drawn();
  expect(part(row, "account").textContent).toBe("Adds harbour.css.");
  // SQL that reaches past what each member is shown says what it can reach; one that only speaks of it doesn't
  row.dataset.code = JSON.stringify({
    "all.sql": "create view doc_all as select * from catboat_cell;",
    "keys.sql": "create view doc_keys as select decrypt(value) from catboat_compute_credential;",
    "none.sql": "-- not catboat_cell\n/* nor decrypt\n */ create view doc_none as select 1;",
    // what is quoted is read as it is: a '--' in a string comments out nothing after it
    "quoted.sql": "create view doc_q as select json_object('x', '--', 'v', c.value) from catboat_cell c;",
    "links.sql": "create view doc_l as select token from catboat_link;",
    "open.sql": "select 'never closed catboat_cell",
    // what undoes a change holds what was there, whatever doc it was in
    "steps.sql": "create view doc_s as select undo_data from catboat_undo;",
  });
  await drawn();
  expect(part(row, "account").textContent).toBe(
    "Adds all.sql; keys.sql; none.sql; quoted.sql; links.sql; open.sql; steps.sql. Its SQL can read every member's cells, " +
      "shared or not: all.sql, quoted.sql, open.sql. Its SQL can read what members changed, in every doc, and what it was " +
      "before: steps.sql. Its SQL can open members' credentials and sign-in links: keys.sql, links.sql.",
  );
});

test("review 040: a row says what it adds, replaces and takes away, and where it stands against the app's version", async () => {
  document.body.innerHTML = `<an-assembly key="6" data-says="A desk." data-draft="2" data-against="1" data-version="3"
    data-tested="It runs." data-fails="0" data-changed="home-page.js, old.css" data-replaces='{"home-page.js":"Workings.","old.css":""}'
    data-code='{"home-page.js":"1","cal.js":"2","old.css":"","dates.migration.sql":"create table d (x)"}'></an-assembly>`;
  const row = document.querySelector("an-assembly")!;
  await drawn();
  const approveBtn = part<HTMLButtonElement>(row, "approve");
  expect([part(row, "account").textContent, part(row, "trying-account").textContent]).toEqual([
    "Adds cal.js. Replaces home-page.js, from “Workings”. Takes away old.css. Runs once: dates.migration.sql.",
    "Adds cal.js. Replaces home-page.js, from “Workings”. Takes away old.css. Runs once: dates.migration.sql.",
  ]);
  // the app moved on since it was written: it is tried on the app as it is before it is approved from the list
  expect([part(row, "version").textContent, approveBtn.disabled, approveBtn.textContent]).toEqual([
    "Since it was written, the app has moved from version 1 to version 3, changing home-page.js, old.css. Preview it on the app as it is before approving it.",
    false,
    "Preview to approve",
  ]);
  row.setAttribute("data-seen", "3");
  await drawn();
  expect([part(row, "version").textContent, approveBtn.disabled]).toEqual([
    "Since it was written, the app has moved from version 1 to version 3, changing home-page.js, old.css. You have previewed it on the app as it is.",
    false,
  ]);
  approveBtn.click();
  expect(asked.splice(0)).toEqual([approve(2, 3)]);
  // written on the app as it is, it says only that it was tried by whoever asks; with nothing to say, nothing shows
  row.setAttribute("data-against", "3");
  await drawn();
  expect([part(row, "version").textContent, part(row, "version").hidden]).toEqual([
    "You have previewed it on the app as it is.",
    false,
  ]);
  row.setAttribute("data-seen", "2");
  await drawn();
  expect([part(row, "version").textContent, part(row, "version").hidden, approveBtn.textContent]).toEqual([
    "Edited — preview before approving.",
    false,
    "Preview to approve",
  ]);
  row.setAttribute("data-draft", "1");
  await drawn();
  expect([part(row, "version").hidden, approveBtn.disabled, approveBtn.textContent]).toEqual([true, false, "Approve"]);
});

test("Preview draws the page an assembly adds, wherever it is opened from, and approved there, it is gone to (review 096, finding 5)", async () => {
  document.body.innerHTML = `<catboat-doc><an-assembly key="8" data-says="Chat." data-draft="1" data-against="6" data-version="6"
    data-tested="It runs." data-fails="0" data-approves="1"
    data-code='{"chat.css":"p{}","chat-page.js":"1","old-page.js":""}'></an-assembly></catboat-doc>`;
  const doc = document.querySelector("catboat-doc") as HTMLElement & { say: (m: object) => Promise<boolean> };
  doc.say = mock(async (_m: object) => true);
  const row = document.querySelector("an-assembly")!;
  await drawn();
  expect(part(row, "account").textContent).toBe(
    "Adds chat.css; chat-page.js. Takes away old-page.js. Its page is at /chat.",
  );
  const frame = () => part<HTMLIFrameElement>(row, "page");
  const runs = () => {
    const draw = /data-draw="([^"]+)"/.exec(shown(frame()))![1];
    dispatchEvent(new MessageEvent("message", { source: frame().contentWindow, data: { draw, ran: [] } }));
    return [/data-page="([^"]+)"/.exec(shown(frame()))![1], part(row, "ran").textContent];
  };
  const gone = spyOn(location, "assign").mockImplementation(() => {});
  const approves = async () => {
    part<HTMLButtonElement>(row, "trying").querySelector<HTMLButtonElement>('[part~="approve"]')!.click();
    await drawn();
    part(row, "close").click();
    return [asked.splice(0), gone.mock.calls.splice(0)];
  };
  try {
    part(row, "try").click();
    expect(runs()).toEqual(["/chat", "It runs on the page at /chat."]);
    expect(await approves()).toEqual([[approve(1, 6)], [["/chat"]]]);
    // with this path's page among those it draws, it is this one
    row.setAttribute("data-code", '{"chat-page.js":"1","home-page.js":"2"}');
    await drawn();
    part(row, "try").click();
    expect(runs()).toEqual(["/", "It runs on the page."]);
    // the other is chosen, and drawn; chosen still as it is written again, while it draws it (review 097, finding 5)
    const at = part<HTMLSelectElement>(row, "at");
    expect([at.hidden, Array.from(at.options, (o) => o.value)]).toEqual([false, ["/chat", "/"]]);
    at.value = "/chat";
    at.dispatchEvent(new Event("change"));
    expect(runs()).toEqual(["/chat", "It runs on the page at /chat."]);
    row.setAttribute("data-code", '{"chat-page.js":"1","home-page.js":"2","log-page.js":"3"}');
    await drawn();
    expect(at.value).toBe("/chat");
    row.setAttribute("data-code", '{"home-page.js":"2"}');
    await drawn();
    expect([at.value, at.hidden]).toEqual(["/", true]);
    part(row, "again").click();
    expect(runs()).toEqual(["/", "It runs on the page."]);
    expect(await approves()).toEqual([[approve(1, 6)], []]);
    // written again with other pages while Preview is open, in one change: it draws, says and goes to one of those it
    // has now (todo 462)
    row.setAttribute("data-code", '{"chat-page.js":"1","home-page.js":"2"}');
    await drawn();
    part(row, "try").click();
    at.value = "/chat";
    at.dispatchEvent(new Event("change"));
    expect(runs()).toEqual(["/chat", "It runs on the page at /chat."]);
    row.setAttribute("data-draft", "2");
    row.setAttribute("data-code", '{"admin-page.js":"1"}');
    await drawn();
    expect(at.value).toBe("/admin");
    expect(runs()).toEqual(["/admin", "It runs on the page at /admin."]);
    // what is approved is what was drawn, whatever the choice says since
    row.setAttribute("data-code", '{"home-page.js":"2"}');
    await drawn();
    expect(await approves()).toEqual([[approve(2, 6)], [["/admin"]]]);
  } finally {
    gone.mockRestore();
  }
});

test("an Approve held back until it is previewed says so, and a tap on it opens Preview, approving nothing", async () => {
  document.body.innerHTML = `<catboat-doc><an-assembly key="7" data-says="A fix." data-draft="1" data-against="5" data-version="6"
    data-tested="It runs." data-fails="0" data-code='{"a.css":"p{}"}'></an-assembly></catboat-doc>`;
  const doc = document.querySelector("catboat-doc") as HTMLElement & { say: (m: object) => Promise<boolean> };
  doc.say = mock(async (_m: object) => true);
  const row = document.querySelector("an-assembly")!;
  await drawn();
  const listed = part<HTMLButtonElement>(row, "approve");
  expect([listed.disabled, listed.textContent, listed.title]).toEqual([
    false,
    "Preview to approve",
    "See it on the app as it is first: Approve is there",
  ]);
  listed.click();
  await drawn();
  expect(part<HTMLDialogElement>(row, "trying").open).toBe(true);
  expect(asked.splice(0)).toEqual([]);
  part(row, "close").click();
  // whoever approves has that one button to Preview; anyone else, who isn't shown Approve, has Preview
  const once = part(row, "try").hidden;
  row.setAttribute("data-approves", "1");
  await drawn();
  const held = part(row, "try").hidden;
  row.setAttribute("data-seen", "6");
  await drawn();
  expect([once, held, part(row, "try").hidden, listed.textContent]).toEqual([false, true, false, "Approve"]);
});

const didNotStart =
  "Preview didn’t start. If it doesn’t again, this browser may not let a frame reach the app: open this page in another.";
/** The page Preview shows, inside the document that holds it; "" when none is drawn. */
const shown = (frame: HTMLIFrameElement) => frame.srcdoc && holder(frame).querySelector("iframe")!.srcdoc;
const holder = (frame: HTMLIFrameElement) => new DOMParser().parseFromString(frame.srcdoc, "text/html");

test("Preview opens a CSP-locked frame with link stylesheets, pure-JS SHA-256 import map, per-draw nonce, and trial progress (todos 243, 258, 272; review 056)", async () => {
  // pure-JS SHA-256 matches WebCrypto/Bun.CryptoHasher so Preview works on plain HTTP LAN without crypto.subtle (review 056, finding 8)
  const { sha256Base64 } = await import("../../src/sha256.ts");
  for (const sample of ["", "abc", `{"imports":{"catboat/thing":"http://192.168.1.5:3433/_catboat/thing.js"}}`])
    expect(sha256Base64(sample)).toBe(new Bun.CryptoHasher("sha256").update(sample).digest("base64"));

  // host page's external stylesheet is forwarded as a `<link rel="stylesheet">` (todo 272)
  const linkEl = document.head.appendChild(document.createElement("link"));
  linkEl.setAttribute("rel", "stylesheet");
  linkEl.setAttribute("href", "/style.css");
  document.body.innerHTML = `<catboat-doc><an-assembly key="4" data-says="Ticks." data-draft="1" data-tested="It runs." data-fails="0" data-code="{}"></an-assembly>
    <an-assembly key="5" data-draft="1" data-code="{}"></an-assembly></catboat-doc>`;
  const doc = document.querySelector("catboat-doc") as HTMLElement & { say: (m: object) => Promise<boolean> };
  const said = mock(async (_m: object) => true);
  doc.say = said;
  type Row = HTMLElement & { draw(): void };
  const [row, pending] = [...document.querySelectorAll("an-assembly")] as [Row, Row];
  const frame = () => part<HTMLIFrameElement>(row, "page");
  const dialog = part<HTMLDialogElement>(row, "trying");
  const origin = location.origin;

  part(row, "try").click();
  await drawn();
  expect(dialog.open).toBe(true);
  expect(part(row, "trying-words").textContent).toBe("Ticks.");
  // where the page may be sent is said by the document holding it: nowhere, so a draft carries nothing out in an address.
  // The app's own page says nothing of the kind, as it may hold other sites' frames (`tests/browser/smoke.ts` tries it)
  expect(holder(frame()).querySelector("meta[http-equiv]")!.getAttribute("content")).toBe("frame-src 'none'");
  expect(holder(frame()).querySelector("iframe")!.getAttribute("sandbox")).toBe("allow-scripts allow-forms");
  // strict CSP with importmap SHA-256 hash, <link> stylesheet, import map, per-draw nonce, and /_catboat/frame.js
  expect(shown(frame())).toContain(
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src ${origin}/_catboat/ ${origin}/code/ 'sha256-`,
  );
  // a code cell's runner, whose frame takes Preview's policy as well as its own (review 087, finding 5)
  const { RUNS } = await import("../../src/series.ts");
  expect(shown(frame())).toContain(` '${RUNS}'; worker-src blob:;`);
  // a worker from a Blob alone (todo 314): the frame's origin is its own, so none starts from an address
  expect(shown(frame())).toContain(
    `'; worker-src blob:; style-src ${origin} 'unsafe-inline'; img-src ${origin}/file/ data:; media-src ${origin}/file/ data:; connect-src 'none'; form-action 'none'`,
  );
  // the trial ID for an agent is a panel over the page, opened by the bar's Agent button, as who's in is
  const agent = part(row, "agent");
  expect(part<HTMLButtonElement>(row, "agent-toggle").popoverTargetElement).toBe(agent);
  expect(agent.getAttribute("popover")).toBe("auto");
  expect(shown(frame())).toContain(`<link rel="stylesheet" href="${origin}/style.css">`);
  expect(shown(frame())).toContain(`<script type="importmap">`);
  expect(shown(frame())).toContain(`"catboat/thing":"${origin}/_catboat/thing.js"`);
  // every module an assembly may import is mapped in the frame, so a draft that imports one starts
  expect(shown(frame())).toContain(`"catboat/the-cells":"${origin}/_catboat/the-cells.js"`);
  expect(shown(frame())).toContain(`<script type="module" src="${origin}/_catboat/frame.js"></script>`);
  expect(shown(frame())).toContain(`<catboat-doc id="code" doc="code"></catboat-doc>`);
  expect(shown(frame())).toContain(
    `<the-members id="shell-members" as="avatar"><catboat-doc id="members" doc="members"></catboat-doc></the-members>`,
  );
  const drawMatch = /<html lang="en" data-page="\/" data-origin="[^"]+" data-draw="([^"]+)">/.exec(shown(frame()));
  expect(drawMatch).not.toBeNull();
  const draw1 = drawMatch![1]!;
  expect(shown(frame())).toContain(`<html lang="en" data-page="/" data-origin="${origin}" data-draw="${draw1}">`);

  // what the frame says is said as the assembly's ONLY when matching the active draw nonce (review 056, finding 7)
  const from = (source: unknown, data: unknown) =>
    dispatchEvent(new MessageEvent("message", { source: source as Window, data }));
  from(frame().contentWindow, { draw: "stale-draw", say: { open: "code" } });
  from(frame().contentWindow, { draw: draw1, say: { open: "code" } });
  from(frame().contentWindow, { draw: draw1, other: 1 });
  from(null, { draw: draw1, say: { open: "members" } });
  expect(said.mock.calls).toEqual([[{ open: "code", try: 4 }]]);
  // that it was seen, or is shut, isn't the draft's to say
  from(frame().contentWindow, { draw: draw1, say: { seen: 1, shut: 1 } });
  expect(JSON.stringify(said.mock.calls.pop())).toBe(`[{"try":4}]`);
  // the page with it, settled, says whether it runs: while it runs, it says so; stale draw reports are dropped
  expect(part(row, "ran").textContent).toBe("Running it…");
  from(frame().contentWindow, { draw: "stale-draw", ran: ["old fault"] });
  expect(part(row, "ran").textContent).toBe("Running it…");
  from(frame().contentWindow, { draw: draw1, ran: ["an-item.js: x is not defined"] });
  expect([part(row, "ran").textContent, part(row, "ran").getAttribute("part")]).toEqual([
    "It fails: an-item.js: x is not defined.",
    "ran fails",
  ]);
  from(frame().contentWindow, { draw: draw1, ran: [] });
  expect([part(row, "ran").textContent, part(row, "ran").getAttribute("part")]).toEqual([
    "It runs on the page.",
    "ran",
  ]);
  // and where its scripts loaded, in plan load order (todo 223; review 056, finding 12)
  from(frame().contentWindow, { draw: draw1, ran: [], order: ["c.js", "a.js", "b.js"] });
  expect(part(row, "ran").textContent).toBe("It runs on the page. Its scripts loaded in plan order: c.js, a.js, b.js.");
  from(frame().contentWindow, {
    draw: draw1,
    ran: ["b.js: it imports from d.js, and there is no such web component"],
    order: ["b.js"],
  });
  expect(part(row, "ran").textContent).toBe(
    "It fails: b.js: it imports from d.js, and there is no such web component. Its scripts loaded in plan order: b.js.",
  );
  // what is said back to the assembly is passed to the frame with the active draw nonce; another's, or none, isn't
  const posted = spyOn(frame().contentWindow as Window, "postMessage");
  for (const id of [4, 5])
    dispatchEvent(new CustomEvent("try", { detail: { try: id, doc: "code", kind: "a-style", key: "a.css" } }));
  expect(posted.mock.calls as unknown[]).toEqual([
    [{ draw: draw1, said: { doc: "code", kind: "a-style", key: "a.css" } }, "*"],
  ]);

  const framed = row.shadowRoot!.querySelectorAll(`[part~="approve"]`)[1] as HTMLButtonElement;
  expect(framed.disabled).toBe(true);
  // written again while open, it is drawn again with a fresh draw nonce (old draw1 messages are now ignored!)
  const drawSpy = spyOn(row, "draw");
  row.setAttribute("data-draft", "2");
  row.setAttribute("data-draft", "2");
  await drawn();
  expect([drawSpy.mock.calls.length, said.mock.calls.at(-1)]).toEqual([1, [{ try: 4, shut: 1 }]]);
  const draw2 = /data-draw="([^"]+)"/.exec(shown(frame()))![1]!;
  expect(draw2).not.toBe(draw1);
  from(frame().contentWindow, { draw: draw1, ran: ["delayed result from prior draft"] });
  expect(part(row, "ran").textContent).toBe("Running it…");
  expect(framed.disabled).toBe(true);
  framed.click();
  expect(asked.splice(0)).toEqual([]);
  from(frame().contentWindow, { draw: draw2, ran: ["boom"] });
  expect(framed.disabled).toBe(true);
  from(frame().contentWindow, { draw: draw2, ran: [] });
  expect(framed.disabled).toBe(false);
  framed.click();
  expect(asked.splice(0)).toEqual([approve(2, 0)]);
  // another approved while it is open: what it shows is an app that is no longer, and isn't approved from it, nor
  // is what it says of that app heard; tried again, it is drawn anew, its copy let go first (review 040)
  expect(part(row, "again").hidden).toBe(true);
  row.setAttribute("data-version", "1");
  await drawn();
  expect([framed.disabled, part(row, "again").hidden, part(row, "ran").textContent]).toEqual([
    true,
    false,
    "Another assembly has been approved since this was drawn. Preview again to see it on the app as it is: what you did here goes.",
  ]);
  framed.click();
  from(frame().contentWindow, { draw: draw2, ran: [] });
  expect(asked.splice(0)).toEqual([]);
  expect(part(row, "ran").textContent).toStartWith("Another");
  part(row, "again").click();
  expect(said.mock.calls.at(-1)).toEqual([{ try: 4, shut: 1 }]);
  expect(framed.disabled).toBe(true);
  const draw3 = /data-draw="([^"]+)"/.exec(shown(frame()))![1]!;
  from(frame().contentWindow, { draw: draw3, ran: [] });
  expect(framed.disabled).toBe(false);
  framed.click();
  expect(asked.splice(0)).toEqual([approve(2, 1)]);
  // expired preview: server `expired: 1` event or framed Approve after 24h disables Approve and offers Preview again (todo 301)
  dispatchEvent(new CustomEvent("try", { detail: { try: 99, expired: 1 } }));
  expect(framed.disabled).toBe(false);
  dispatchEvent(new CustomEvent("try", { detail: { try: 4, expired: 1, no: "Server says preview ended." } }));
  expect([framed.disabled, part(row, "again").hidden, part(row, "ran").textContent]).toEqual([
    true,
    false,
    "Server says preview ended.",
  ]);
  part(row, "again").click();
  expect(framed.disabled).toBe(true);
  const draw4 = /data-draw="([^"]+)"/.exec(shown(frame()))![1]!;
  from(frame().contentWindow, { draw: draw4, ran: [] });
  expect(framed.disabled).toBe(false);
  dispatchEvent(new CustomEvent("try", { detail: { try: 4, expired: 1 } }));
  expect(part(row, "ran").textContent).toBe(
    "This preview ended. Preview again from live to open a fresh copy: what you did here goes.",
  );
  part(row, "again").click();
  expect(framed.disabled).toBe(true);
  const draw5 = /data-draw="([^"]+)"/.exec(shown(frame()))![1]!;
  from(frame().contentWindow, { draw: draw5, ran: [] });
  expect(framed.disabled).toBe(false);
  try {
    const expiresAt = Date.now() + 24 * 60 * 60_000;
    dispatchEvent(new CustomEvent("try", { detail: { try: 4, trial: "t-1", expiresAt } }));
    setSystemTime(expiresAt + 1);
    framed.click();
    expect(asked.splice(0)).toEqual([]);
    expect([framed.disabled, part(row, "again").hidden, part(row, "ran").textContent]).toEqual([
      true,
      false,
      "This preview ended. Preview again from live to open a fresh copy: what you did here goes.",
    ]);
  } finally {
    setSystemTime();
  }
  part(row, "again").click();
  // so too when it is written again then: its copy let go first, it is drawn anew on the app as it is (review 041)
  row.setAttribute("data-version", "2");
  row.setAttribute("data-draft", "3");
  await drawn();
  expect([said.mock.calls.at(-1), part(row, "again").hidden, framed.disabled]).toEqual([
    [{ try: 4, shut: 1 }],
    true,
    true,
  ]);
  const draw6 = /data-draw="([^"]+)"/.exec(shown(frame()))![1]!;
  from(frame().contentWindow, { draw: draw6, ran: [] });
  expect(framed.disabled).toBe(false);
  framed.click();
  expect(asked.splice(0)).toEqual([approve(3, 2)]);
  part(row, "close").click();
  expect([dialog.open, shown(frame())]).toEqual([false, ""]);
  // closed, it says so, and the copy it was drawn from goes
  expect(said.mock.calls.at(-1)).toEqual([{ try: 4, shut: 1 }]);
  pending.setAttribute("data-draft", "2");
  await drawn();
  from(frame().contentWindow, { draw: draw2, say: { open: "again" } });
  expect(said).toHaveBeenCalledTimes(15);
  // taken off the page while it is open, it says so all the same, by the doc it was tried from (review 023)
  part(row, "try").click();
  expect(shown(frame())).toContain("/_catboat/frame.js");
  row.remove();
  expect(said.mock.calls.at(-1)).toEqual([{ try: 4, shut: 1 }]);

  // pending-trial progress UI (todo 258): opening Preview before `tested` arrives waits without drawing a broken frame
  const pFrame = () => part<HTMLIFrameElement>(pending, "page");
  const pApprove = pending.shadowRoot!.querySelectorAll(`[part~="approve"]`)[1] as HTMLButtonElement;
  part(pending, "try").click();
  await drawn();
  expect([part(pending, "ran").textContent, pApprove.disabled, shown(pFrame())]).toEqual([
    "Testing on a copy of the store…",
    true,
    "",
  ]);
  // replies dispatched while no frame is active are dropped
  dispatchEvent(new CustomEvent("try", { detail: { try: 5, doc: "code" } }));
  // failed trial arrives: shows the trial error, leaves Approve disabled and frame empty
  pending.setAttribute("data-fails", "1");
  pending.setAttribute("data-tested", "It fails on a copy of the store: bad sql");
  await drawn();
  expect([
    part(pending, "ran").textContent,
    part(pending, "ran").getAttribute("part"),
    pApprove.disabled,
    shown(pFrame()),
  ]).toEqual(["It fails on a copy of the store: bad sql", "ran fails", true, ""]);
  // redrafted & pending again, then succeeds: frame draws automatically
  pending.removeAttribute("data-tested");
  pending.removeAttribute("data-fails");
  pending.setAttribute("data-draft", "3");
  await drawn();
  expect([part(pending, "ran").textContent, pApprove.disabled, shown(pFrame())]).toEqual([
    "Testing on a copy of the store…",
    true,
    "",
  ]);
  pending.setAttribute("data-fails", "0");
  pending.setAttribute("data-tested", "It runs.");
  await drawn();
  expect([pApprove.disabled, shown(pFrame())]).toEqual([true, expect.stringContaining("/_catboat/frame.js")]);
  const pDraw = /data-draw="([^"]+)"/.exec(shown(pFrame()))![1]!;
  // Review 060 finding 3: initial srcdoc load keeps Preview open; any subsequent load (draft self-navigation) tears it down
  pFrame().dispatchEvent(new Event("load"));
  expect([pApprove.disabled, shown(pFrame())]).toEqual([true, expect.stringContaining("/_catboat/frame.js")]);
  from(pFrame().contentWindow, { draw: pDraw, ran: [] });
  expect([pApprove.disabled, shown(pFrame())]).toEqual([false, expect.stringContaining("/_catboat/frame.js")]);
  pFrame().dispatchEvent(new Event("load"));
  expect([shown(pFrame()), pApprove.disabled, part(pending, "ran").textContent, part(pending, "again").hidden]).toEqual(
    ["", true, "Preview closed: the draft navigated away.", false],
  );
  // Load while no frame is shown is ignored
  pFrame().dispatchEvent(new Event("load"));
  part(pending, "close").click();
  linkEl.remove();
});

test("Preview holds Approve until the frame reports ran, times out if it never starts, and ignores late ran after expiry (todo 315)", async () => {
  document.body.innerHTML = `<catboat-doc><an-assembly key="7" data-says="Slow." data-draft="1" data-tested="It runs." data-fails="0" data-code="{}"></an-assembly></catboat-doc>`;
  const host = document.querySelector("catboat-doc") as HTMLElement & { say: (m: object) => Promise<boolean> };
  const sent = mock(async (_m: object) => true);
  host.say = sent;
  const row = document.querySelector("an-assembly")!;
  const frame = () => part<HTMLIFrameElement>(row, "page");
  const framed = row.shadowRoot!.querySelectorAll(`[part~="approve"]`)[1] as HTMLButtonElement;
  const from = (source: unknown, data: unknown) =>
    dispatchEvent(new MessageEvent("message", { source: source as Window, data }));
  const drawOf = () => /data-draw="([^"]+)"/.exec(shown(frame()))![1]!;

  jest.useFakeTimers();
  try {
    // Frame never speaks: after 10s Preview clears the frame, keeps Approve disabled, and offers Preview again
    part(row, "try").click();
    await drawn();
    const draw1 = drawOf();
    expect([framed.disabled, part(row, "ran").textContent, part(row, "again").hidden]).toEqual([
      true,
      "Running it…",
      true,
    ]);
    jest.advanceTimersByTime(10_000);
    expect([
      shown(frame()),
      framed.disabled,
      part(row, "ran").textContent,
      part(row, "ran").getAttribute("part"),
      part(row, "again").hidden,
      sent.mock.calls.at(-1),
    ]).toEqual(["", true, didNotStart, "ran fails", false, [{ try: 7, shut: 1 }]]);
    // Late ran after timeout is ignored
    from(frame().contentWindow, { draw: draw1, ran: [] });
    expect([framed.disabled, part(row, "ran").textContent]).toEqual([true, didNotStart]);

    // Frame reports ran: [] -> cancels startup timeout, enables Approve, and records seen (todo 319)
    part(row, "again").click();
    const draw2 = drawOf();
    expect(framed.disabled).toBe(true);
    expect(sent.mock.calls.some(([m]) => (m as { seen?: number }).seen === 1)).toBe(false);
    from(frame().contentWindow, { draw: draw2, ran: [] });
    expect([framed.disabled, part(row, "ran").textContent, sent.mock.calls.at(-1)]).toEqual([
      false,
      "It runs on the page.",
      [{ try: 7, seen: 1 }],
    ]);
    jest.advanceTimersByTime(10_000);
    expect([framed.disabled, part(row, "ran").textContent, shown(frame())]).toEqual([
      false,
      "It runs on the page.",
      expect.stringContaining("/_catboat/frame.js"),
    ]);

    // Frame reports runtime errors -> keeps Approve disabled and does not send seen
    sent.mockClear();
    part(row, "again").click();
    const drawErr = drawOf();
    from(frame().contentWindow, { draw: drawErr, ran: ["boom"] });
    expect([framed.disabled, sent.mock.calls.some(([m]) => (m as { seen?: number }).seen === 1)]).toEqual([
      true,
      false,
    ]);

    // Frame boots early then takes >10s -> shows slow message without tearing down frame (todo 320)
    sent.mockClear();
    part(row, "again").click();
    const drawSlow = drawOf();
    from(frame().contentWindow, { draw: drawSlow, booted: 1 });
    jest.advanceTimersByTime(10_000);
    expect([
      framed.disabled,
      part(row, "ran").textContent,
      part(row, "ran").getAttribute("part"),
      part(row, "again").hidden,
      shown(frame()).length > 0,
    ]).toEqual([true, "Preview is taking a while…", "ran", false, true]);
    from(frame().contentWindow, { draw: drawSlow, ran: [] });
    expect([framed.disabled, part(row, "again").hidden, part(row, "ran").textContent, sent.mock.calls.at(-1)]).toEqual([
      false,
      true,
      "It runs on the page.",
      [{ try: 7, seen: 1 }],
    ]);

    // Expiry cancels startup timeout and clears #shown so a late ran: [] cannot overwrite the banner or enable Approve
    part(row, "again").click();
    const draw3 = drawOf();
    expect(framed.disabled).toBe(true);
    dispatchEvent(new CustomEvent("try", { detail: { try: 7, expired: 1, no: "Preview expired." } }));
    expect([framed.disabled, part(row, "ran").textContent, part(row, "again").hidden]).toEqual([
      true,
      "Preview expired.",
      false,
    ]);
    from(frame().contentWindow, { draw: draw3, ran: [] });
    jest.advanceTimersByTime(10_000);
    expect([framed.disabled, part(row, "ran").textContent, part(row, "ran").getAttribute("part")]).toEqual([
      true,
      "Preview expired.",
      "ran fails",
    ]);
    part(row, "close").click();

    // Late booted: 1 after #gone() does not arm a 10s timer that overwrites the stale-version banner (review 075).
    part(row, "try").click();
    const drawGone = drawOf();
    const doc = document.querySelector("catboat-doc")!;
    doc.setAttribute("data-version", "2");
    row.setAttribute("data-version", "2");
    await Promise.resolve();
    const before = part(row, "ran").textContent;
    from(frame().contentWindow, { draw: drawGone, booted: 1 });
    jest.advanceTimersByTime(10_000);
    expect(part(row, "ran").textContent).toBe(before);
    part(row, "close").click();
  } finally {
    jest.useRealTimers();
  }
});
