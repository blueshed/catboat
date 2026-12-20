// A member's compute from a page, over its own socket (`catboat/the-compute`), against the real server.
import { afterAll, beforeAll, expect, test } from "bun:test";

import { app, database } from "catboat/app";

import { browser, enter, leave, sockets, until } from "../dom.ts";

const db = database(":memory:");
const { s } = app(db, "", { root: "alice", compute: true });
const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });

beforeAll(() => {
  browser.link = "alice";
  enter(`http://localhost:${server.port}/`);
});
afterAll(async () => {
  await leave();
  await server.stop(true);
});

test("a page with no <catboat-doc> has no socket to speak by, and says so", async () => {
  const { compute } = await import("catboat/the-compute");
  await expect(compute()).rejects.toThrow("this page has no <catboat-doc>");
});

test("a page's compute is its member, the same each time, and told what it watches as it changes", async () => {
  document.body.innerHTML = `<catboat-doc></catboat-doc>`;
  const { compute } = await import("catboat/the-compute");
  expect(compute()).toBe(compute());
  const me = await compute();
  expect(me.name).toBe("1");
  await me.set("~/invites", ["Dan", "Eve"]);
  await me.def("~/headcount", "{./invites}.length");
  expect(await me.get("~/headcount")).toBe(2);
  const told: unknown[] = [];
  const stop = await me.watch("~/headcount", (n) => told.push(n));
  await me.set("~/invites/-", "Fran");
  await until(() => told.length, "the watch told");
  expect(told).toEqual([3]);
  await stop();
  await me.set("~/invites/-", "Gus");
  expect(await me.get("~/headcount")).toBe(4);
  expect(told).toEqual([3]);
  // a watch the server refuses is refused here, with why
  await expect(me.watch("nowhere", () => {})).rejects.toThrow();
});

test("another copy of the-compute on the page shares its member, and its hello changes nothing here", async () => {
  const { compute } = await import("catboat/the-compute");
  const me = await compute();
  // a page bundled with its own copy, and an app's code importing /_catboat/the-compute.js, find the one member
  const held = (globalThis as unknown as Record<symbol, { met?: Promise<unknown> }>)[Symbol.for("catboat.compute")];
  expect(await held!.met).toBe(me);
  const told: unknown[] = [];
  const stop = await me.watch(
    "~/headcount",
    (n) => told.push(n),
    (why) => told.push(why),
  );
  // a hello said on the socket by another, answered: this member speaks on as it was, its watches as they were
  await document.querySelector<HTMLElement & { say(m: object): Promise<boolean> }>("catboat-doc")!.say({
    compute: "hello",
  });
  await Bun.sleep(50);
  await me.set("~/headcount", 6);
  await until(() => told.length, "the change heard");
  expect(told).toEqual([6]);
  await stop();
  await me.set("~/headcount", 4);
});

test("the socket lost tells each watch why; back, the same member sets each up again, told what it is now", async () => {
  const { compute } = await import("catboat/the-compute");
  const me = await compute();
  const told: unknown[] = [];
  const stop = await me.watch(
    "~/headcount",
    (n) => told.push(n),
    (why) => told.push(why),
  );
  const gone = await me.watch("~/headcount", () => told.push("let go of"));
  sockets.at(-1)!.close();
  await until(() => told.length, "the watch told");
  expect(told).toEqual(["the page's socket was lost"]);
  await expect(me.get("~/headcount")).rejects.toThrow("the page's socket was lost");
  await expect(me.credentials()).rejects.toThrow("the page's socket was lost");
  // one let go of while it is lost isn't set up again
  await gone();
  // compute() asked meanwhile gives the same member once the socket is back, and each watch hears again
  expect(await compute()).toBe(me);
  await until(() => told.length === 2, "told again");
  expect(told).toEqual(["the page's socket was lost", 4]);
  await me.set("~/headcount", 5);
  await until(() => told.length === 3, "a change heard");
  expect(told).toEqual(["the page's socket was lost", 4, 5]);
  // lost again as its watches are set up again, they wait for the next socket
  sockets.at(-1)!.close();
  await until(() => told.length === 4, "told it is lost");
  expect(await compute()).toBe(me);
  sockets.at(-1)!.close();
  await until(() => told.length === 5, "told it is lost again");
  expect(await compute()).toBe(me);
  await until(() => told.length === 6, "told again");
  expect(told.slice(3)).toEqual(["the page's socket was lost", "the page's socket was lost", 5]);
  await stop();
  await me.set("~/headcount", 4);
});

test("watches more than compute takes in a second as the socket comes back: those refused are let go of, and say why", async () => {
  const { compute } = await import("catboat/the-compute");
  await Bun.sleep(1000); // a second of its own
  const me = await compute();
  const why: string[] = [];
  const stops = await Promise.all(
    Array.from({ length: 60 }, () =>
      me.watch(
        "~/headcount",
        () => undefined,
        (said) => why.push(said),
      ),
    ),
  );
  sockets.at(-1)!.close();
  await until(() => why.length === 60, "each told it is lost");
  await compute();
  await until(() => why.length > 60, "refused");
  expect(why.at(-1)).toBe("too many requests: at most 100 a second");
  await Bun.sleep(1000);
  for (const stop of stops) await stop();
});

test("a page keeps the member's credentials, tells them without their values, and forgets one", async () => {
  const { compute } = await import("catboat/the-compute");
  const me = await compute();
  await me.credential("finnhub", { host: "finnhub.io", header: "X-Finnhub-Token", value: "test-not-a-real-key" });
  expect(await me.credentials()).toEqual([{ name: "finnhub", host: "finnhub.io", header: "X-Finnhub-Token" }]);
  await expect(me.credential("bad name", { host: "x.io", query: "k", value: "v" })).rejects.toThrow(
    "a credential's name is letters, digits, - or _",
  );
  // tried, it is refused before it reaches anything but its own host
  await expect(me.check("finnhub", "https://evil.example/")).rejects.toThrow("finnhub goes only to https://finnhub.io");
  await me.forget("finnhub");
  expect(await me.credentials()).toEqual([]);
  // one asked as the socket goes fails with why
  const asked = me.credentials();
  sockets.at(-1)!.close();
  await expect(asked).rejects.toThrow("the page's socket was lost");
});

test("a page shut out says compute's hello wasn't sent", async () => {
  const { compute } = await import("catboat/the-compute");
  await compute();
  db.run(`delete from catboat_link where member = 1`);
  s.changed();
  await until(() => sockets.at(-1)!.readyState === WebSocket.CLOSED, "the socket shut");
  await expect(compute()).rejects.toThrow(/socket/);
});
