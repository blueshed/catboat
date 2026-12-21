// The member's credentials, compute and needs on the blank page, in happy-dom against the real server: each opened
// from the avatar's panel (`the-members`, `slot="mine"`), which closes, as the library's own element
// (`catboat/the-credentials`, `catboat/the-cells`, `catboat/the-needs`), with none yet; a credential given there is kept
// by the server and told without its value, and one the app needs is asked for in Credentials. What each element does
// is its own test's (`tests/core/the-credentials.test.ts`, `tests/core/the-cells.test.ts`,
// `tests/core/the-needs.test.ts`).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";

import { blank } from "../../examples/blank/server.ts";
import { browser, enter, leave, until } from "../dom.ts";

const dir = `${tmpdir()}/catboat-blank-credentials-${process.pid}`;
const { db, server } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir) });
const at = `http://localhost:${server.port}`;
const KEY = "test-not-a-real-key";
const panel = () => document.getElementById("credentials")!.shadowRoot!;
const $ = <T extends HTMLElement = HTMLElement>(id: string) => panel().querySelector<T>(`#${id}`)!;

beforeAll(async () => {
  browser.link = "foo";
  enter(`${at}/`);
  const html = await (await fetch(`${at}/`, { headers: { cookie: "link=foo" } })).text();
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

test("Credentials, in the avatar's panel, opens the member's credentials over the page, and the panel closes", async () => {
  // happy-dom draws no popover: that the panel is shut, as a link of the page's own shuts it, is asked of it
  const members = document.getElementById("shell-members")!;
  let shut = 0;
  members.shadowRoot!.querySelector<HTMLElement>(`[part~="panel"]`)!.hidePopover = () => void shut++;
  const credentials = document.getElementById("credentials-btn")!;
  expect([credentials.getAttribute("slot"), credentials.textContent]).toEqual(["mine", "Credentials"]);
  // a panel's code is loaded the first time it is opened, not with the page
  expect(["the-cells", "the-credentials", "the-needs"].map((name) => customElements.get(name))).toEqual([
    undefined,
    undefined,
    undefined,
  ]);
  credentials.click();
  expect(shut).toBe(1);
  await until(() => panel()?.querySelector<HTMLDialogElement>(`[part~="panel"]`)?.open, "Credentials, opened");
  expect(customElements.get("the-cells")).toBeUndefined();
  await until(() => !$("none").hidden, "none yet");
});

test("one given there is kept by the server for the member, and told without its value", async () => {
  $("add").click();
  for (const [id, value] of Object.entries({
    name: "finnhub",
    host: "finnhub.io",
    place: "X-Finnhub-Token",
    value: KEY,
  }))
    $<HTMLInputElement>(id).value = value;
  $<HTMLFormElement>("give").requestSubmit();
  await until(() => panel().querySelector("#kept li"), "listed");
  expect(panel().querySelector("#kept li > span")!.textContent).toBe(
    "finnhub to finnhub.io, in the header X-Finnhub-Token",
  );
  expect(db.query(`select who, name, host, header from catboat_compute_credential`).all()).toEqual([
    { who: "1", name: "finnhub", host: "finnhub.io", header: "X-Finnhub-Token" },
  ]);
  expect(panel().innerHTML).not.toContain(KEY);
  // given again by Add, with the name one has, it is refused, and says so: the one kept is as it was
  $("add").click();
  for (const [id, value] of Object.entries({ name: "finnhub", host: "elsewhere.example", place: "X-K", value: "v" }))
    $<HTMLInputElement>(id).value = value;
  $<HTMLFormElement>("give").requestSubmit();
  await until(() => $("giving-said").textContent !== "", "the refusal");
  expect($("giving-said").textContent).toBe("there is a credential called finnhub: change it");
  $<HTMLDialogElement>("giving").close();
  expect(db.query(`select host from catboat_compute_credential`).all()).toEqual([{ host: "finnhub.io" }]);
});

test("a panel whose code can't be loaded says so on the page, and opens once it can be", async () => {
  // the server can't give the cells' code, this once
  const real = globalThis.fetch;
  globalThis.fetch = Object.assign(
    (url: string | URL | Request, init?: RequestInit) =>
      typeof url === "string" && url.endsWith("/_catboat/the-cells.js")
        ? Promise.resolve(new Response("", { status: 503 }))
        : real(url, init),
    real,
  );
  const line = document.getElementById("no")!;
  line.textContent = "";
  document.getElementById("compute-btn")!.click();
  await until(() => line.textContent, "said");
  globalThis.fetch = real;
  expect(document.getElementById("no")!.textContent).toBe(
    `It couldn’t be opened: HTTP 503 loading ${at}/_catboat/the-cells.js`,
  );
  expect(customElements.get("the-cells")).toBeUndefined();
});

test("Compute, beside it, opens the member's cells over the page; each opens by its icon and name", async () => {
  const members = document.getElementById("shell-members")!;
  let shut = 0;
  members.shadowRoot!.querySelector<HTMLElement>(`[part~="panel"]`)!.hidePopover = () => void shut++;
  const mine = [...members.querySelectorAll<HTMLButtonElement>(`:scope > [slot="mine"]`)];
  expect(mine.map((b) => [b.textContent, b.querySelector("svg")?.getAttribute("aria-hidden")])).toEqual([
    ["Compute", "true"],
    ["Credentials", "true"],
    ["Needs", "true"],
  ]);
  // side by side, sharing the panel's width: the row they stand in is the page's to draw (`::part(mine)`)
  expect(members.shadowRoot!.querySelector(`slot[name="mine"]`)!.getAttribute("part")).toBe("mine");
  mine[0]!.click();
  expect(shut).toBe(1);
  await until(() => document.getElementById("cells")!.shadowRoot, "Compute's code");
  const cells = document.getElementById("cells")!.shadowRoot!;
  await until(() => cells.querySelector<HTMLDialogElement>(`[part~="panel"]`)!.open, "Compute, opened");
  await until(() => !cells.querySelector<HTMLElement>("#none")!.hidden, "none yet");
  cells.querySelector<HTMLDialogElement>(`[part~="panel"]`)!.close();
  // Needs, beside them, opens what the app needs; a credential it asks for opens in Credentials, filled in
  mine[2]!.click();
  const needs = document.getElementById("needs")!;
  await until(() => needs.shadowRoot?.querySelector<HTMLDialogElement>(`[part~="panel"]`)?.open, "Needs, opened");
  await until(() => !needs.shadowRoot!.querySelector<HTMLElement>("#none")!.hidden, "nothing needed");
  needs.dispatchEvent(
    new CustomEvent("credential", {
      bubbles: true,
      detail: { name: "weather", host: "api.example.com", query: "key" },
    }),
  );
  const credentials = document.getElementById("credentials")!.shadowRoot!;
  await until(() => credentials.querySelector<HTMLDialogElement>("#giving")!.open, "asked for in Credentials");
  expect([
    credentials.querySelector<HTMLDialogElement>("#giving")!.open,
    credentials.querySelector("#giving-title")!.textContent,
  ]).toEqual([true, "Give weather"]);
  credentials.querySelector<HTMLDialogElement>("#giving")!.close();
});
