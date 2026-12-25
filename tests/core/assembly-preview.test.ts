// A page's Preview as both databases hold it, over a store that says what each asks of it. What each makes is tested in
// `assemblies-page.test.ts` and `postgres-assemblies.test.ts`.
import { expect, test } from "bun:test";

import { previewing, type Trying } from "../../src/assembly-preview.ts";
import { soon } from "../../src/step.ts";

test("a page that goes as its Preview is made is told so, and its copy is taken away", async () => {
  const told: unknown[] = [];
  const ws = { readyState: WebSocket.OPEN as number, send: (said: string) => void told.push(JSON.parse(said)) };
  const made: string[] = [];
  const dropped: string[] = [];
  const { trial, trying } = previewing({
    waiting: () => ({ draft: 1, tested: "It runs on a copy of the store", fails: 0 }),
    files: () => [],
    async make({ id }) {
      made.push(id);
      ws.readyState = WebSocket.CLOSED;
      return { id, t: { store: {}, readAsync: () => [] } } as unknown as Trying;
    },
    lasts: () => true,
    drop: ({ id }) => void dropped.push(id),
    seen: () => {},
    goes: () => true,
  });
  await soon(trial(ws as never, { try: 1, open: "lists" }, 1));
  expect([made.length, dropped, trying.size]).toEqual([1, made, 0]);
  expect(told).toEqual([
    { try: 1, doc: "lists", no: "the page has gone" },
    { try: 1, doc: "lists", opened: 1 },
  ]);
});
