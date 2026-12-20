// A page whose visitor isn't a member is told so by compute, from its first hello (`catboat/the-compute`).
import { Database } from "bun:sqlite";
import { afterAll, beforeAll, expect, test } from "bun:test";

import { catboat } from "catboat";
import { compute as serveCompute } from "catboat/compute";
import { members } from "catboat/members";

import { browser, enter, leave } from "../dom.ts";

const db = new Database(":memory:");
members(db, "", { root: "first" });
const s = catboat(db, undefined, { cookie: "link", who: () => "visitor" });
serveCompute(s);
const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });

beforeAll(() => {
  browser.link = "anything";
  enter(`http://localhost:${server.port}/`);
  document.body.innerHTML = `<catboat-doc></catboat-doc>`;
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

test("a visitor who isn't a member is told compute is a member's, and may ask again", async () => {
  const { compute } = await import("catboat/the-compute");
  await expect(compute()).rejects.toThrow("compute is a member's");
  await expect(compute()).rejects.toThrow("compute is a member's");
});
