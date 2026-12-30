// The features that an app may ask for, in the one order that they are made in. `makeFeatures` has tests of its own
// (`tests/core/core/make-features.test.ts`).
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { app } from "catboat/app";

import { FEATURES } from "../../../src/app/features.ts";

test("the features are made in this order, and assemblies are served last", () => {
  expect(FEATURES.map(({ name }) => name)).toEqual(["assemblies", "compute", "trail", "undo", "files", "mcp"]);
  // assemblies try what waits as soon as they are served, so what any other feature refuses has to be refused before them
  expect(FEATURES.flatMap((one) => ("isServedLast" in one ? one.name : []))).toEqual(["assemblies"]);
});

test("where files are kept is asked once, as the app starts", async () => {
  let asked = 0;
  const kept = new Map<string, unknown>();
  const store = {
    file: (key: string) => ({ exists: async () => kept.has(key), write: async (what: unknown) => kept.set(key, what) }),
  };
  const files = {
    get store() {
      asked++;
      return store as never;
    },
  };
  const { s } = app(new Database(":memory:"), "", { root: "foo", secret: "", files });
  expect(asked).toBe(1);
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  const put = await fetch(`${server.url}file/a.txt`, { method: "PUT", headers: { cookie: "link=foo" }, body: "x" });
  expect([put.status, kept.size, asked]).toEqual([201, 1, 1]);
  await server.stop(true);
});
