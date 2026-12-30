// A page's Preview as both databases hold it, over a store that says what each asks of it. What each makes is tested in
// `../assemblies/assemblies-page.test.ts` and `../assemblies/assemblies.pg.test.ts`.
import { expect, spyOn, test } from "bun:test";

import { moduleRoutes } from "../../../src/assemblies/routes.ts";
import type { Rows } from "../../../src/core/in-write.ts";
import type { Catboat } from "../../../src/core/loop.ts";
import { createPreviews, type Preview } from "../../../src/preview/preview.ts";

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

/** Previews of an assembly that stays as it is, each on a copy of the app that `app` is, and a page of theirs. */
function previewsOn(app: object, during = () => {}) {
  const told: Record<string, unknown>[] = [];
  const ws = { readyState: WebSocket.OPEN, send: (said: string) => void told.push(JSON.parse(said)) };
  const previews = createPreviews({
    rows: (() => [{ draft: 1, tested: "It runs on a copy of the store", fails: 0, version: 0 }]) as Rows,
    async make({ id, assembly, tell }) {
      Object.assign(app, { tell });
      during();
      return { id, assembly, draft: 1, version: 0, expiresAt: 1, pass: "p", app: { store: {}, ...app } } as never;
    },
    hasTimeLeft: async () => true,
    drop: () => {},
    recordSeen: async () => {},
    isServerUp: () => true,
  });
  return { ...previews, told, ask: (message: object) => previews.handle(ws as never, { try: 1, ...message }, 1) };
}

test("a Preview isn't opened where all were ended as it was made, though its assembly reads the same", async () => {
  const { endAll, ask, told, open } = previewsOn({ read: () => [] }, () => endAll());
  await ask({ open: "lists" });
  expect([told[0]!.no, open.size]).toEqual(["it changed while its Preview was made: try it again", 0]);
});

test("a page is given a doc of its Preview whole before what changes in it", async () => {
  const app = {
    tell: (_: object) => {},
    read: () => [],
    async open(_me: number, doc: string, onOpened: (things: object[]) => void) {
      onOpened([{ key: 1 }]);
      app.tell({ who: 1, doc, key: 2 });
      return [];
    },
  };
  const { ask, told } = previewsOn(app);
  await ask({ open: "lists" });
  expect(told.slice(1)).toEqual([
    { try: 1, doc: "lists", things: [{ key: 1 }] },
    { try: 1, doc: "lists", key: 2 },
    { try: 1, doc: "lists", opened: 1 },
  ]);
});

test("a Preview that is ended as it is used says so, and not what its closed copy did", async () => {
  const { endAll, ask, told } = previewsOn({
    read: () => [],
    write() {
      endAll();
      throw new Error("Cannot use a closed database");
    },
  });
  await ask({ doc: "lists", kind: "a-list", fields: {}, mark: 7 });
  expect(told).toEqual([
    { try: 1, doc: "lists", no: "another assembly has been approved since: try it again", mark: 7 },
  ]);
});

test("a file of a Preview that ends as its copy is read is refused as one that has ended", async () => {
  const failed = new Error('relation "catboat_assembly_live" does not exist');
  let reads = 0;
  const previewFiles = async () => (reads < 2 ? () => (reads++, Promise.reject(failed)) : undefined);
  const s = { unavailable: () => false } as Catboat;
  const routes = moduleRoutes(s, { isCodePass: async () => false, fileAt: async () => undefined, previewFiles });
  const ask = async () => routes["/code/try/:pass/:name"]({ params: { pass: "p", name: "a.js" } } as never);
  await expect(ask()).rejects.toThrow(failed); // it is open still, so this is a fault to be seen
  expect((await ask()).status).toBe(401);
});
