// The page inside a frame trying an assembly (`src/frame.ts`), in happy-dom: its socket is the page that holds it
// (`src/relay.ts`), here the window itself, and once its docs are said whole and all planned ES modules settle, it
// reports whether it runs, what failed (including an undefined page element, todo 271), and the order its scripts
// loaded in.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import { enter, leave, until } from "../dom.ts";

/** What the frame says to the page that holds it. */
const heard: Record<string, unknown>[] = [];
/** What the page that holds it says back; and what another says, which isn't heard. */
const say = (said: object, source: unknown = parent) =>
  dispatchEvent(new MessageEvent("message", { source: source as Window, data: { said } }));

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
  document.body.innerHTML = `<catboat-doc id="code" doc="code"></catboat-doc><a href="#/list/1">a list</a>
    <a href="/away">away</a>`;
  spyOn(parent, "postMessage").mockImplementation((data: Record<string, unknown>) => void heard.push(data));
  await import("../../src/frame.ts");
});
afterAll(async () => {
  document.body.replaceChildren();
  await leave();
  modServer.stop(true);
});

test("what it asks is said to the page that holds it, and what that says back is its socket's", async () => {
  await until(() => heard.length, "the doc asked for");
  expect(heard.splice(0)).toEqual([{ say: { open: "code" } }]);
  say({ pass: "not this" }, null);
  say({ pass: "a-pass" });
  expect(document.documentElement.dataset.pass).toBe("a-pass");
});

const told = (kind: string, key: string, fields: object) => say({ doc: "code", kind, key, fields });
const plan = (...names: string[]) =>
  told("a-plan", "scripts", { scripts: JSON.stringify(names.map((n) => [n, 1])), version: 1 });
const runs = ((globalThis as { runs?: string[] }).runs = [] as string[]);
const putMod = (name: string, code: string) =>
  modules.set(name, `${code}\nglobalThis.runs.push(${JSON.stringify(name)});`);

test("once its docs are said whole and modules settle, it reports faults (including undefined page element) and module order", async () => {
  const error = spyOn(console, "error").mockImplementation(() => {});
  // a.js imports c.js (so c.js runs before a.js); b.js imports missing d.js; home-page.js forgets to define <home-page> (todo 271)
  putMod("a.js", `import "./c.js";`);
  putMod("b.js", `import "./d.js";`);
  putMod("c.js", "");
  putMod("home-page.js", `// forgot customElements.define("home-page", ...)`);
  plan("a.js", "b.js", "c.js", "home-page.js");
  await until(() => runs.length === 3, "a, c, home-page loaded");
  expect(runs).toEqual(["c.js", "a.js", "home-page.js"]);
  error.mockRestore();
  dispatchEvent(
    new ErrorEvent("error", { message: "Uncaught x is not defined", filename: "http://localhost/an-item.js" }),
  );
  dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("refused") }));
  // its copy gone, its doc is refused: an empty frame is no page that runs
  say({ doc: "code", no: "another assembly has been approved since: try it again" });
  say({ doc: "code", opened: 1 });
  await until(() => heard.length, "what ran");
  const report = heard.splice(0)[0] as { ran: string[]; order: string[] };
  expect(report.order).toEqual(["a.js", "c.js", "home-page.js"]);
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
      ["home-page.js", 1],
      ["e.js", 2],
    ]),
    version: 2,
  });
  await until(() => reload.mock.calls.length === 1, "reload triggered");
  putMod("e.js", "");
  told("a-plan", "scripts", { scripts: JSON.stringify([["e.js", 2]]), version: 3 });
  await Bun.sleep(10);
  expect([reload.mock.calls.length, runs]).toEqual([1, ["c.js", "a.js", "home-page.js"]]);
  reload.mockRestore();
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
