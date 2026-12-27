// A browser tells an element already in the page its attributes before it tells it that it is connected. So a
// doc's first socket is asked for while nothing yet says the page is there: it must still go where a
// carried link goes. (happy-dom tells them the other way round, so the order is made here by hand.)
import { afterAll, beforeAll, expect, test } from "bun:test";

import { cafe } from "../../../../examples/cafe/server.ts";
import { enter, leave, sockets, until } from "../../../dom.ts";

// the café has a page whose link is carried (`/order`); `abc` opens nothing there
const { server } = cafe(":memory:", 0, "foo");

beforeAll(async () => {
  enter(`http://localhost:${server.port}/order?link=abc`);
  await import("catboat/doc");
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

test("a carried page's first socket goes by its own address, whichever the browser tells it first", async () => {
  const doc = document.createElement("catboat-doc");
  doc.setAttribute("guest", "");
  // in the page, and not yet told so
  Object.defineProperty(doc, "isConnected", { value: true, configurable: true });
  doc.setAttribute("doc", "order");
  await until(() => sockets.length === 1, "its socket");
  const to = new URL(sockets[0]!.url);
  expect(to.pathname + to.search).toBe("/_live/order?link=abc");
  // and is told there that its link opens nothing: out, and no more is tried
  await until(() => sockets[0]!.readyState === WebSocket.CLOSED, "the socket to close");
});
