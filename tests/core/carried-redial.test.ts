// Todo 179: if a `<catboat-doc carried>` connects after a non-carried doc has already dialed `/live`,
// `catboat/doc` drops the `/live` socket and redials `/_live/…` cleanly so the carried link is used.
import { afterAll, beforeAll, expect, test } from "bun:test";

import { cafe } from "../../examples/cafe/server.ts";
import { browser, enter, leave, sockets, until } from "../dom.ts";

const { server } = cafe(":memory:", 0, "foo");

beforeAll(async () => {
  browser.link = "foo";
  enter(`http://localhost:${server.port}/order?link=abc`);
  await import("catboat/doc");
});
afterAll(async () => {
  await leave();
  server.stop(true);
});

test("a carried doc added after a plain doc dialed /live redials on /_live/…", async () => {
  // First doc has no `carried` attribute, so it dials `/live`
  const plain = document.createElement("catboat-doc");
  plain.setAttribute("doc", "menu");
  document.body.append(plain);
  await until(() => sockets.length === 1 && sockets[0]!.readyState === WebSocket.OPEN, "initial /live socket");
  expect(new URL(sockets[0]!.url).pathname).toBe("/live");

  // Now a carried doc connects: redials cleanly to `/_live/order?link=abc`
  const carried = document.createElement("catboat-doc");
  carried.setAttribute("carried", "");
  carried.setAttribute("doc", "order");
  document.body.append(carried);
  await until(() => sockets.length === 2, "redialed carried socket");
  const to = new URL(sockets[1]!.url);
  expect(to.pathname + to.search).toBe("/_live/order?link=abc");
  // `abc` opens nothing on `/_live/order`, so the carried socket closes with 4401
  await until(() => sockets[1]!.readyState === WebSocket.CLOSED, "carried socket closed");
});
