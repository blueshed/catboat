// The headcount, written into the blank page through the door from its files (`examples/assemblies/headcount/`),
// approved, and opened at /headcount in happy-dom against the real server: set up from Needs, as its needs file says;
// what the member brings, everyone's together worked out by the member's own formula, and kept up again once its
// socket is back.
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
});
afterAll(async () => {
  await leave();
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}.sqlite${end}`, { force: true });
});

test("not set up yet, it says so, and Set it up opens Needs, where it is set up as the headcount says it", async () => {
  await until(() => $("unset")?.hidden === false, "not set up");
  expect([total(), $("set-up").hidden]).toEqual(["…", false]);
  $("set-up").click();
  const needs = $("needs").shadowRoot!;
  expect(needs.querySelector<HTMLDialogElement>(`[part~="panel"]`)!.open).toBe(true);
  await until(() => !needs.querySelector<HTMLElement>("#add")!.hidden, "the rest to set up");
  needs.querySelector<HTMLElement>("#add")!.click();
  await until(() => total() === "0" && $("unset").hidden, "the headcount");
  needs.querySelector<HTMLDialogElement>(`[part~="panel"]`)!.close();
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

test("the socket lost and back, after a try that found no server, the page is heard again", async () => {
  const tried = sockets.length;
  browser.down = true;
  sockets.at(-1)!.close();
  // tried again where nothing answers, before the socket is in
  await until(() => sockets.length > tried, "a try that found no server");
  browser.down = false;
  await until(() => [...document.querySelectorAll("catboat-doc")].every((d) => states.get(d)?.has("in")), "back");
  say("guests", "4");
  await until(() => total() === "4", "heard again");
});
