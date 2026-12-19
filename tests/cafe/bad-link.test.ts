// A bad link in a page's address closes the page as out (4401), even in Ana's browser (cookie `link=foo`).
import { afterAll, beforeAll, expect, test } from "bun:test";

import { cafe } from "../../examples/cafe/server.ts";
import { browser, enter, leave, states, until } from "../dom.ts";

const { server } = cafe(":memory:", 0, "foo");
const $ = <T extends HTMLElement = HTMLElement>(q: string) => document.querySelector(q) as T;

beforeAll(async () => {
  browser.link = "foo";
  enter(`http://localhost:${server.port}/order?link=not-a-valid-link`);
  const html = await Bun.file(new URL("../../examples/cafe/order.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf("<main>"), html.indexOf("<script"));
  await import("../../examples/cafe/order.ts");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

test("bad link in address closes as out in Ana's browser, never falling back to Ana's cookie", async () => {
  await until(() => $("#no").textContent === "That link opens nothing.", "out message");
  const doc = $("#order");
  expect([[...states.get(doc)!].join(), doc.inert, doc.children.length]).toEqual(["out", true, 0]);
});
