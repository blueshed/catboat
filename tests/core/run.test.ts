// What a run of the tests says of the files none of them loaded (`tests/run.ts`).
import { expect, test } from "bun:test";

import { failed, untried } from "../run.ts";
import { databaseOf } from "../worker.ts";

const FILES: Record<string, string> = {
  "src/a.ts": "export const a = 1;",
  "src/types.ts": "export type A = { a: number };",
  "src/new.ts": "export const b = 2;",
  "src/store/postgres/read.ts": "export const c = 3;",
  "src/app/to-postgres/rows.ts": "export const d = 4;",
  "src/building/trial/trial-process.ts": "await run();",
};

test("a file no test loaded is said, PostgreSQL's apart, and one with nothing to run isn't", async () => {
  const read = (path: string) => Promise.resolve(FILES[path]!);
  expect(await untried("TN:\nSF:src/a.ts\nLF:1\n", Object.keys(FILES), read)).toEqual({
    postgres: ["src/store/postgres/read.ts", "src/app/to-postgres/rows.ts"],
    others: ["src/new.ts"],
  });
});

test("each worker has a database beside the one it is given", () => {
  expect(databaseOf("postgres://me:pw@here:5432/catboat?a=1", 3)).toBe(
    "postgres://me:pw@here:5432/catboat_worker_3?a=1",
  );
});

test("what failed is named, by its file, and what passed or was skipped isn't", () => {
  const xml = `<testsuite name="a.test.ts">
    <testcase name="passes" file="a.test.ts" line="1" />
    <testcase name="skipped" file="a.test.ts" line="2">
      <skipped />
    </testcase>
    <testcase name="a &lt;b&gt; isn&apos;t &quot;c&quot;" classname="d" file="a.test.ts" line="3">
      <failure type="AssertionError" />
    </testcase>
  </testsuite>`;
  expect(failed(xml)).toEqual([`a.test.ts: a <b> isn't "c"`]);
});
