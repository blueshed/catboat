// A doc's page keeps a file for a thing to hold (`doc.keep`), and says where it is read from (`doc.href`).
import { afterAll, beforeAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import type { CatboatDoc } from "catboat/doc";
import { files, folder } from "catboat/files";

import { browser, enter, leave, until } from "../../../dom.ts";
import { holding } from "./held.ts";

const dir = `${tmpdir()}/catboat-kept-${process.pid}`;
const { db, s } = holding({ secret: "a key" });
const carried = s.page("/carry", () => new Response("a guest's page"), { guest: true });
const server = Bun.serve({
  port: 0,
  routes: { ...s.routes, ...files(s, folder(dir)), ...carried },
  websocket: s.websocket,
});
db.run(`insert into item (list, text) values (1, 'milk')`);
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;
const said = () => $("#no").textContent;

beforeAll(async () => {
  browser.link = "foo";
  enter(`http://localhost:${server.port}/`);
  document.body.innerHTML = `<catboat-doc id="list" doc="list/1"></catboat-doc><p id="no"></p>`;
  addEventListener("no", (e) => ($("#no").textContent = (e as CustomEvent).detail));
  await import("catboat/doc");
  await until(() => $("#list > an-item"), "the list's item");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
  rmSync(dir, { recursive: true, force: true });
});

test("a document keeps a file for a thing to hold, and says where it's read from", async () => {
  const list = $<CatboatDoc>("#list");
  const name = await list.keep(new File([new Uint8Array([137, 80, 78, 71])], "milk.png"));
  // its name is what's in it
  expect(name).toBe(
    `file:${new Bun.CryptoHasher("sha256").update(new Uint8Array([137, 80, 78, 71])).digest("hex")}.png`,
  );
  expect(list.href(name!)).toBe(`/file/${name!}?doc=list%2F1`);
  // held by a thing in it, it is read from there
  db.run(`update item set file = ? where list = 1`, [name!]);
  const read = await fetch(new URL(list.href(name!), location.origin));
  expect([read.status, read.headers.get("content-type")]).toEqual([200, "image/png"]);
  // what has no name of its own (a picture pasted, as it might be) is a file all the same
  expect(await list.keep(new Blob(["words"]))).toMatch(/^file:[0-9a-f]{64}\.bin$/);
  // refused, nothing is answered, and the doc says why
  expect(await list.keep(new File([], "nothing.png"))).toBeUndefined();
  expect(said()).toBe("there is nothing in that file");
  $("#no").textContent = "";
  // not sent at all (no server to be had), it is said, and nothing is thrown
  const real = globalThis.fetch;
  globalThis.fetch = (() => Promise.reject(new Error("no server"))) as unknown as typeof fetch;
  expect(await list.keep(new File(["x"], "x.txt"))).toBeUndefined();
  globalThis.fetch = real;
  expect(said()).toBe("That file wasn’t kept: try again in a moment.");
  $("#no").textContent = "";
  // in a frame trying an assembly (its pass on the page), none is kept: it is said, and nothing is sent
  globalThis.fetch = (() => Promise.reject(new Error("sent"))) as unknown as typeof fetch;
  document.documentElement.dataset.pass = "p";
  expect(await list.keep(new File(["x"], "x.txt"))).toBeUndefined();
  delete document.documentElement.dataset.pass;
  globalThis.fetch = real;
  expect(said()).toBe("a file isn't kept while an assembly is tried");
  $("#no").textContent = "";
});

test("a page that carries a link keeps its files by it", async () => {
  browser.link = "";
  history.replaceState(null, "", "/carry?link=foo");
  document.body.innerHTML = `<catboat-doc doc="list/1" guest></catboat-doc>`;
  const name = await $<CatboatDoc>("catboat-doc").keep(new File(["a note"], "note.txt"));
  expect(name).toMatch(/^file:[0-9a-f]{64}\.txt$/);
  expect(db.query(`select who from catboat_file where name = ?`).get(name!)).toEqual({ who: 1 });
});
