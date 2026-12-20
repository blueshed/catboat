// The headcount, written into the blank page through the door from its files (`examples/assemblies/headcount/`),
// approved, and opened at /headcount in happy-dom against the real server: what the member brings, everyone's
// together worked out by the member's own formula, and the page started again once its socket is back.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { write } from "../../examples/assemblies/carry.ts";
import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, sockets, states, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-blank-headcount-${process.pid}`;
const { db, server, s, writer } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) });
const at = `http://localhost:${server.port}`;
const $ = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const total = () => document.getElementById("total")?.textContent;
const why = () => document.getElementById("why")?.textContent;
/** Said as a person says it: the value, then the form's change, as leaving the field or Enter gives it. */
function say(id: "guests" | "formula", value: string) {
  $<HTMLInputElement>(id).value = value;
  if (id === "guests") $(id).dispatchEvent(new Event("change", { bubbles: true }));
  else $<HTMLFormElement>("working").requestSubmit();
}

beforeAll(async () => {
  const told = await write(`${at}${writer}`, new URL("../../examples/assemblies/headcount", import.meta.url).pathname);
  const { key } = (JSON.parse(told) as { key: number }[])[0]!;
  await until(() => db.query(`select 1 from catboat_assembly where id = ? and tested is not null`).get(key), "tested");
  s.write(1, { doc: "assemblies", kind: "an-assembly", key, fields: { approve: { draft: 1, version: 0 } } });
  s.close(1, ["assemblies"]);
  browser.link = "foo";
  enter(`${at}/headcount`);
  const html = await (await fetch(`${at}/headcount`, { headers: { cookie: "link=foo" } })).text();
  document.body.innerHTML = html.slice(html.indexOf(">", html.indexOf("<body")) + 1, html.indexOf("</body>"));
  await import("../../examples/blank/page.ts");
  await until(() => total() === "0", "the headcount");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("what I bring is everyone's together, by a formula of my own", async () => {
  say("guests", "3");
  await until(() => total() === "3", "the total follows");
  say("formula", "{~/guests} + 10");
  await until(() => total() === "13", "my formula");
  expect(why()).toBe("");
});

test("a formula refused says why, and the total stays", async () => {
  say("formula", "process.env");
  await until(() => why() === "process is not defined", "why");
  expect(total()).toBe("13");
  say("formula", "Object.values({/*/guests}).reduce((a, n) => a + n, 0)");
  await until(() => total() === "3" && why() === "", "everyone's again");
});

test("the socket lost, the page says so; back, after a try that found no server, it starts again and is heard", async () => {
  let lost = 0;
  const stands = (e: Event) => (e as CustomEvent<string>).detail === "lost" && lost++;
  addEventListener("stands", stands);
  browser.down = true;
  sockets.at(-1)!.close();
  await until(() => why() === "the page's socket was lost", "lost");
  // tried again where nothing answers: lost is said again before the socket is in
  await until(() => lost >= 2, "a try that found no server");
  browser.down = false;
  removeEventListener("stands", stands);
  await until(() => [...document.querySelectorAll("catboat-doc")].every((d) => states.get(d)?.has("in")), "back");
  await until(() => why() === "", "started again");
  say("guests", "4");
  await until(() => total() === "4", "heard again");
});
