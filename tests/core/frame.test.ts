// The page inside a frame trying an assembly (`src/frame.ts`), in happy-dom: its socket is the page that holds it
// (`src/relay.ts`), here the window itself, and once its docs are said whole it says whether it runs, or what failed.
import { afterAll, beforeAll, expect, spyOn, test } from "bun:test";

import { enter, leave, until } from "../dom.ts";

/** What the frame says to the page that holds it. */
const heard: Record<string, unknown>[] = [];
/** What the page that holds it says back; and what another says, which isn't heard. */
const say = (said: object, source: unknown = parent) =>
  dispatchEvent(new MessageEvent("message", { source: source as Window, data: { said } }));

beforeAll(async () => {
  enter("http://localhost/");
  document.body.innerHTML = `<catboat-doc id="code" doc="code"></catboat-doc><a href="#/list/1">a list</a>
    <a href="/away">away</a>`;
  spyOn(parent, "postMessage").mockImplementation((data: Record<string, unknown>) => void heard.push(data));
  await import("../../src/frame.ts");
});
afterAll(async () => {
  // its doc closed while there is a page to say so to
  document.body.replaceChildren();
  await leave();
});

test("what it asks is said to the page that holds it, and what that says back is its socket's", async () => {
  await until(() => heard.length, "the doc asked for");
  expect(heard.splice(0)).toEqual([{ say: { open: "code" } }]);
  say({ pass: "not this" }, null);
  say({ pass: "a pass" });
  expect(document.documentElement.dataset.pass).toBe("a pass");
});

/** A thing of the code doc, told to the frame as its socket tells it. */
const told = (kind: string, key: string, fields: object) => say({ doc: "code", kind, key, fields });
const plan = (...names: string[]) =>
  told("a-plan", "scripts", { scripts: JSON.stringify(names.map((n) => [n, 1])), turn: 1 });
const runs = ((globalThis as { runs?: string[] }).runs = [] as string[]);
const script = (name: string, code: string) =>
  told("a-component", name, { code: `${code}\nglobalThis.runs.push(${JSON.stringify(name)});`, assembly: 1 });

test("once its docs are said whole, it says what failed: a script, a promise, a doc refused (review 041); and the order its scripts ran in, imports first (todo 223)", async () => {
  // in the plan's order, a.js imports c.js, then b.js, then c.js: c.js runs first; b.js imports one that isn't there
  const error = spyOn(console, "error").mockImplementation(() => {});
  plan("a.js", "b.js", "c.js");
  script("a.js", `import "./c.js";`);
  script("b.js", `import "./d.js";`);
  expect(runs).toEqual([]);
  script("c.js", "");
  expect(runs).toEqual(["c.js", "a.js"]);
  error.mockRestore();
  dispatchEvent(
    new ErrorEvent("error", { message: "Uncaught x is not defined", filename: "http://localhost/an-item.js" }),
  );
  dispatchEvent(Object.assign(new Event("unhandledrejection"), { reason: new Error("refused") }));
  // its copy gone, its doc is refused: an empty frame is no page that runs
  say({ doc: "code", no: "another assembly has been approved since: try it again" });
  say({ doc: "code", opened: 1 });
  await until(() => heard.length, "what ran");
  expect(heard.splice(0)).toEqual([
    {
      ran: [
        "b.js: it imports from d.js, and there is no such web component",
        "an-item.js: x is not defined",
        "refused",
        "another assembly has been approved since: try it again",
      ],
      order: ["c.js", "a.js"],
    },
  ]);
});

test("told a plan that what ran isn't how it begins, the page is loaded again, once, and runs none of it first (todo 224)", () => {
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  // d.js comes: b.js imports it, so it runs before b.js, where b.js ran (and failed) before
  plan("a.js", "b.js", "c.js", "d.js");
  expect(reload).not.toHaveBeenCalled();
  script("d.js", "");
  plan("a.js", "b.js", "c.js", "d.js", "e.js");
  script("e.js", "");
  expect([reload.mock.calls.length, runs]).toEqual([1, ["c.js", "a.js"]]);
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
