// The page inside a frame trying an assembly (`src/frame.ts`), in happy-dom: its socket is the page that holds it
// (`src/relay.ts`), here the window itself, and once its docs are said whole and all planned ES modules settle, it
// reports whether it runs, what failed (including an undefined page element, todo 271), and the order its scripts
// loaded in.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import { enter, leave, until } from "../dom.ts";

/** What the frame says to the page that holds it. */
const heard: Record<string, unknown>[] = [];
/** What the page that holds it says back; and what another says, which isn't heard. */
const say = (said: object, source: unknown = parent, draw = "draw-1") =>
  dispatchEvent(new MessageEvent("message", { source: source as Window, data: { draw, said } }));

const modules = new Map<string, string>();
let modServer: ReturnType<typeof Bun.serve>;

beforeAll(async () => {
  modServer = Bun.serve({
    port: 0,
    fetch(req) {
      const name = new URL(req.url).pathname.split("/").pop()!;
      const body = modules.get(name);
      if (body == null) return new Response("not found", { status: 404 });
      return new Response(body, { headers: { "content-type": "text/javascript; charset=utf-8" } });
    },
  });
  enter(`http://localhost:${modServer.port}/`);
  document.documentElement.dataset.origin = `http://localhost:${modServer.port}`;
  document.documentElement.dataset.draw = "draw-1";
  document.body.innerHTML = `<catboat-doc id="code" doc="code"></catboat-doc><a href="#/list/1">a list</a>
    <a href="/away">away</a>`;
  spyOn(parent, "postMessage").mockImplementation((data: Record<string, unknown>) => void heard.push(data));
  await import("../../src/frame.ts");
});
afterAll(async () => {
  document.body.replaceChildren();
  await leave();
  await modServer.stop(true);
});

test("what it asks is said to the page that holds it, bound to its draw nonce, and mismatched draws are ignored (review 056, finding 7)", async () => {
  await until(() => heard.length >= 2, "booted and the doc asked for");
  expect(heard.splice(0)).toEqual([
    { draw: "draw-1", booted: 1 },
    { draw: "draw-1", say: { open: "code" } },
  ]);
  say({ pass: "not this" }, null);
  say({ pass: "wrong-draw" }, parent, "other-draw");
  expect(document.documentElement.dataset.pass).toBeUndefined();
  say({ pass: "a-pass" });
  expect(document.documentElement.dataset.pass).toBe("a-pass");
});

const told = (kind: string, key: string, fields: object) => say({ doc: "code", kind, key, fields });
// the code doc told whole, as a trial tells it, and after that a thing at a time
const plan = (...names: string[]) =>
  say({
    doc: "code",
    things: [
      { kind: "a-plan", key: "scripts", fields: { scripts: JSON.stringify(names.map((n) => [n, 1])), version: 1 } },
    ],
  });
const runs = ((globalThis as { runs?: string[] }).runs = [] as string[]);
const putMod = (name: string, code: string) =>
  modules.set(name, `${code}\nglobalThis.runs.push(${JSON.stringify(name)});`);

test("once its docs (including slow docs opened during module evaluation) settle, it reports faults (including undefined page element) and module order (todo 271; review 056, findings 5 & 9)", async () => {
  const error = spyOn(console, "error").mockImplementation(() => {});
  // a.js imports c.js (so c.js runs before a.js); b.js imports missing d.js; main.js opens a slow doc AND forgets to
  // define <home-page> (catches non-*-page.js filenames too, review 056 finding 9)
  putMod("a.js", `import "./c.js";`);
  putMod("b.js", `import "./d.js";`);
  putMod("c.js", "");
  putMod(
    "main.js",
    `const extra = document.createElement("catboat-doc"); extra.setAttribute("doc", "slow"); document.body.append(extra);`,
  );
  plan("a.js", "b.js", "c.js", "main.js");
  await until(() => runs.length === 3, "a, c, main loaded");
  expect(runs).toEqual(["c.js", "a.js", "main.js"]);
  error.mockRestore();
  dispatchEvent(
    new ErrorEvent("error", { message: "Uncaught x is not defined", filename: "http://localhost/an-item.js" }),
  );
  dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("refused") }));
  // slow doc was opened by main.js; initial code doc opening must NOT post premature success before slow doc answers!
  await until(() => heard.some((m) => (m.say as { open?: string })?.open === "slow"), "slow doc requested");
  heard.length = 0;
  say({ doc: "code", opened: 1 });
  await Bun.sleep(25);
  expect(heard).toEqual([]);
  // now the slow doc refuses and closes out pendingOpens -> final report includes the slow doc's refusal!
  say({ doc: "slow", no: "another assembly has been approved since: try it again" });
  say({ doc: "slow", opened: 1 });
  await until(() => heard.length, "what ran");
  const report = heard.splice(0)[0] as { draw: string; ran: string[]; order: string[] };
  expect(report.draw).toBe("draw-1");
  expect(report.order).toEqual(["a.js", "c.js", "main.js"]);
  expect(report.ran).toEqual([
    expect.stringContaining("b.js:"),
    "an-item.js: x is not defined",
    "refused",
    "another assembly has been approved since: try it again",
    "nothing defined <home-page> for this page",
  ]);
});

test("told a plan that what ran isn't how it begins, the page is loaded again, once, and runs none of it first (todo 224)", async () => {
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  // Replacing a.js (assembly 2) triggers reload once; appending e.js after reload doesn't run e.js
  told("a-plan", "scripts", {
    scripts: JSON.stringify([
      ["a.js", 2],
      ["b.js", 1],
      ["c.js", 1],
      ["main.js", 1],
      ["e.js", 2],
    ]),
    version: 2,
  });
  await until(() => reload.mock.calls.length === 1, "reload triggered");
  putMod("e.js", "");
  told("a-plan", "scripts", { scripts: JSON.stringify([["e.js", 2]]), version: 3 });
  await Bun.sleep(10);
  expect([reload.mock.calls.length, runs]).toEqual([1, ["c.js", "a.js", "main.js"]]);
  reload.mockRestore();
});

test("left for another page, it says so to the page that holds it", () => {
  heard.length = 0;
  dispatchEvent(new Event("pagehide"));
  expect(heard.splice(0)).toEqual([{ draw: "draw-1", left: 1 }]);
});

test("a link to a place in the page moves within the frame; another is left to the frame", () => {
  const [inside, away] = [...document.querySelectorAll("a")];
  const click = (a: Element) => {
    const e = new MouseEvent("click", { bubbles: true, cancelable: true });
    a.dispatchEvent(e);
    return e.defaultPrevented;
  };
  expect([click(inside!), location.hash, click(away!)]).toEqual([true, "#/list/1", false]);
});
