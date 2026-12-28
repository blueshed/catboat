import { Database } from "bun:sqlite";
// How the features of an app join a copy of it (`src/runtime/feature.ts`).
import { expect, test } from "bun:test";

import { joinCopy, onCopy } from "../../../src/runtime/feature.ts";
import { loop } from "../../../src/runtime/loop.ts";
import { sqliteDocStore } from "../../../src/store/sqlite/sqlite.ts";

test("features join each copy of an app in the order that they joined it, one done before the next", async () => {
  const app = () => loop(sqliteDocStore(new Database(":memory:")));
  const [s, one, another] = [app(), app(), app()];
  const joined: unknown[] = [];
  onCopy(s, async (copy) => {
    await Bun.sleep(1);
    joined.push(["first", copy]);
  });
  onCopy(s, (copy) => void joined.push(["second", copy]));
  await joinCopy(s, one);
  await joinCopy(s, another);
  await joinCopy(another, one);
  expect(joined.map((each) => (each as unknown[])[0])).toEqual(["first", "second", "first", "second"]);
  expect(joined.map((each) => (each as unknown[])[1] === one)).toEqual([true, true, false, false]);
});
