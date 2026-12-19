// Where each style and script stands (todo 222, review 040): in the order its name came in, by name within a turn, so a
// page opened fresh and a page open through the approvals draw the same styles in the same order, and run the same
// scripts in the same order; scripts run as modules do, what each imports first (todo 223); and a page open
// through an approval runs only what follows what it ran, or is loaded again (todo 224). Approved into the blank page
// and opened in happy-dom against the real server.
import { afterAll, beforeAll, expect, jest, spyOn, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, loaded, sockets, states, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-blank-order-${process.pid}`;
const { db, server, s } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) });
const at = `http://localhost:${server.port}`;
const page = `${import.meta.dir}/../../examples/blank/page.ts`;
const ran = ((globalThis as { ran?: string[] }).ran = [] as string[]);

/** An assembly written and approved by the first member, as at their page: on the version the page shows. */
async function approved(code: Record<string, string>, tick?: () => void) {
  s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { code } });
  const key = db.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!.id;
  const ready = () => db.query(`select 1 from catboat_assembly where id = ? and tested is not null`).get(key);
  if (tick) {
    tick();
    const stop = Bun.nanoseconds() + 2_000_000_000;
    while (!ready()) {
      if (Bun.nanoseconds() > stop) throw new Error("never so: tested");
      await new Promise((resolve) => setImmediate(resolve));
    }
  } else await until(ready, "tested");
  const { draft, version } = s.read(1, "assemblies").find((t) => t.key === key)!.fields as Record<string, number>;
  s.write(1, { doc: "assemblies", kind: "an-assembly", key, fields: { approve: { draft, version } } });
}
const style = (colour: string) => `p.said-by { color: ${colour} }`;
const script = (name: string) => `globalThis.ran.push(${JSON.stringify(name)});`;
/** The styles the page has drawn, in its order, by what each says; and the doc's own order, as a fresh page has it. */
const drawn = () => [...document.querySelectorAll("style")].map((el) => el.textContent.match(/color: (\w+)/)?.[1]);
const told = (kind: string) =>
  s
    .read(1, "code")
    .filter((t) => t.kind === kind)
    .map((t) => t.key);
const colour = () => getComputedStyle(document.querySelector("p.said-by")!).color;

beforeAll(async () => {
  // z before a: by name a would come first; by when it came in, z does
  await approved({ "z.css": style("red"), "z.js": script("z") });
  await approved({ "a.css": style("blue"), "a.js": script("a") });
  browser.link = "foo";
  enter(`${at}/`);
  const html = await (await fetch(`${at}/`, { headers: { cookie: "link=foo" } })).text();
  document.body.innerHTML = html.slice(html.indexOf(">", html.indexOf("<body")) + 1, html.indexOf("</body>"));
  document.body.insertAdjacentHTML("afterbegin", `<p class="said-by">which sheet decides</p>`);
  await import("../../examples/blank/page.ts");
  await until(() => [...document.querySelectorAll("catboat-doc")].every((d) => states.get(d)?.has("in")), "its docs");
  await until(() => ran.length === 2, "its scripts");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("a page opened fresh draws styles and runs scripts in the order their names came in", () => {
  expect([told("a-style"), told("a-component")]).toEqual([
    ["z.css", "a.css"],
    ["z.js", "a.js"],
  ]);
  expect([drawn(), ran]).toEqual([
    ["red", "blue"],
    ["z", "a"],
  ]);
  // of two declarations alike, the later sheet decides
  expect(colour()).toBe("blue");
});

test("a page open through an approval puts what is new where a fresh page would: after the rest", async () => {
  // m by name stands between a and z; it came in last
  await approved({ "m.css": style("green"), "m.js": script("m") });
  await until(() => ran.length === 3, "m.js run");
  await until(() => drawn().length === 3, "m.css drawn");
  expect([drawn(), ran, told("a-style"), told("a-component")]).toEqual([
    ["red", "blue", "green"],
    ["z", "a", "m"],
    ["z.css", "a.css", "m.css"],
    ["z.js", "a.js", "m.js"],
  ]);
  expect(colour()).toBe("green");
});

test("replaced, a style keeps its place; taken away and written again, it comes in last", async () => {
  await approved({ "z.css": style("orange") });
  await until(() => drawn()[0] === "orange", "z.css replaced");
  expect([drawn(), told("a-style"), colour()]).toEqual([
    ["orange", "blue", "green"],
    ["z.css", "a.css", "m.css"],
    "green",
  ]);
  await approved({ "z.css": "" });
  await until(() => drawn().length === 2, "z.css gone");
  await approved({ "z.css": style("purple") });
  await until(() => drawn().length === 3, "z.css again");
  expect([drawn(), told("a-style"), colour()]).toEqual([
    ["blue", "green", "purple"],
    ["a.css", "m.css", "z.css"],
    "purple",
  ]);
});

test("a page away while a style is taken away and written again comes back with it last, as a fresh page has it", async () => {
  // its socket lost, and its trying again held until both are approved (review 041, finding 2)
  const lost = sockets.at(-1)!;
  const tries = sockets.length;
  jest.useFakeTimers();
  try {
    const closed = new Promise<void>((resolve) =>
      lost.readyState === WebSocket.CLOSED
        ? resolve()
        : lost.addEventListener("close", () => resolve(), { once: true }),
    );
    lost.close();
    await closed;
    // advance 1ms per approval to fire the 0ms trial scheduler without triggering the 1000ms reconnect
    let ticked = 0;
    const tick = () => {
      ticked += 1;
      jest.advanceTimersByTime(1);
    };
    await approved({ "a.css": "" }, tick);
    await approved({ "a.css": style("blue") }, tick);
    expect(sockets.length).toBe(tries);
    // advance the remainder of the 1000ms reconnect and flush the idle scheduler timer from the second approve
    jest.advanceTimersByTime(1000 - ticked);
    expect(sockets.length).toBe(tries + 1);
  } finally {
    jest.useRealTimers();
  }
  await until(() => drawn().at(-1) === "blue", "a.css last");
  expect([drawn(), told("a-style"), colour()]).toEqual([
    ["green", "purple", "blue"],
    ["m.css", "z.css", "a.css"],
    "blue",
  ]);
});

test("scripts run as modules do, what each imports first, in the order it says them: on a page open through the approval and on a page loaded fresh (todo 223)", async () => {
  // in their places p.js, q.js, r.js; p.js and q.js import r.js, which runs once, before both
  await approved({
    "p.js": `import "./r.js";\n${script("p")}`,
    "q.js": `import "./r.js";\n${script("q")}`,
    "r.js": script("r"),
  });
  await until(() => ran.length === 6, "p.js, q.js and r.js run");
  expect([ran, told("a-component")]).toEqual([
    ["z", "a", "m", "r", "p", "q"],
    ["z.js", "a.js", "m.js", "p.js", "q.js", "r.js"],
  ]);
  ran.length = 0;
  await loaded(`${at}/`, page);
  await until(() => ran.length === 6, "every script, run again");
  expect(ran).toEqual(["z", "a", "m", "r", "p", "q"]);
});

test("a script taken away loads an open page again, once, and nothing of what came with it runs there first (todo 224)", async () => {
  const reload = spyOn(location, "reload").mockImplementation(() => {});
  await approved({ "q.js": "", "s.js": script("s") });
  await until(() => reload.mock.calls.length, "the page, loaded again");
  // what came with it doesn't run, whatever comes after
  await Bun.sleep(20);
  expect([reload.mock.calls.length, ran]).toEqual([1, ["z", "a", "m", "r", "p", "q"]]);
  reload.mockRestore();
  ran.length = 0;
  await loaded(`${at}/`, page);
  await until(() => ran.length === 6, "every script, run again");
  expect(ran).toEqual(["z", "a", "m", "r", "p", "s"]);
});
