// A page's Preview as both databases hold it, over a store that says what each asks of it. What each makes is tested in
// `assemblies-page.test.ts` and `postgres-assemblies.test.ts`.
import { expect, spyOn, test } from "bun:test";

import { createPreviews, type Preview } from "../../../src/building/preview.ts";
import type { Rows } from "../../../src/store/in-write.ts";

test("a page that goes as its Preview is made is told so, and its copy is taken away", async () => {
  const told: unknown[] = [];
  const ws = { readyState: WebSocket.OPEN as number, send: (said: string) => void told.push(JSON.parse(said)) };
  const made: string[] = [];
  const dropped: string[] = [];
  const { handle, open } = createPreviews({
    rows: (() => [{ draft: 1, tested: "It runs on a copy of the store", fails: 0, version: 0 }]) as Rows,
    async make({ id }) {
      made.push(id);
      ws.readyState = WebSocket.CLOSED;
      return { id, app: { store: {}, read: () => [] } } as unknown as Preview;
    },
    hasTimeLeft: async () => true,
    drop: ({ id }) => void dropped.push(id),
    recordSeen: async () => {},
    isServerUp: () => true,
  });
  await handle(ws as never, { try: 1, open: "lists" }, 1);
  expect([made.length, dropped, open.size]).toEqual([1, made, 0]);
  expect(told).toEqual([
    { try: 1, doc: "lists", no: "the page has gone" },
    { try: 1, doc: "lists", opened: 1 },
  ]);
});

test("a Preview made as another assembly is approved isn't opened, as the app it shows is no longer", async () => {
  const told: { no?: string }[] = [];
  const ws = { readyState: WebSocket.OPEN, send: (said: string) => void told.push(JSON.parse(said)) };
  let version = 0;
  const dropped: string[] = [];
  const { handle, open, endAll } = createPreviews({
    // what is asked about one version of the app finds nothing at another
    rows: ((_sql: string, _assembly: number, _draft?: number, on = version) =>
      on === version ? [{ draft: 1, tested: "It runs on a copy of the store", fails: 0, version }] : []) as Rows,
    async make({ id }) {
      version++;
      endAll();
      return { id, app: { store: {}, read: () => [] } } as unknown as Preview;
    },
    hasTimeLeft: async () => true,
    drop: ({ id }) => void dropped.push(id),
    recordSeen: async () => {},
    isServerUp: () => true,
  });
  await handle(ws as never, { try: 1, open: "lists" }, 1);
  expect([dropped.length, open.size]).toEqual([1, 0]);
  expect(told[0]!.no).toBe("it changed while its Preview was made: try it again");
});

test("a Preview the store fails at is refused in catboat's words, and what failed is in the server's log", async () => {
  const told: unknown[] = [];
  const ws = { readyState: WebSocket.OPEN, send: (said: string) => void told.push(JSON.parse(said)) };
  const failed = new Error('relation "catboat_preview" is read-only');
  const { handle } = createPreviews({
    rows: (() => [{ draft: 1, tested: "It runs on a copy of the store", fails: 0, version: 0 }]) as Rows,
    make: () => Promise.reject(failed),
    hasTimeLeft: async () => true,
    drop: () => {},
    recordSeen: async () => {},
    isServerUp: () => true,
  });
  const logged = spyOn(console, "error").mockImplementation(() => {});
  try {
    await handle(ws as never, { try: 1, open: "lists" }, 1);
    expect(logged.mock.calls).toEqual([["opening a preview failed:", failed.stack]]);
  } finally {
    logged.mockRestore();
  }
  expect(told[0]).toEqual({ try: 1, doc: "lists", no: "the preview couldn't be opened: try again" });
});
