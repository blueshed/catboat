// The spec's picture keeps up with the spec and the todos: drawn again by `bun run phases`.
import { expect, test } from "bun:test";

import { drawn, phases } from "../../docs/spec.ts";

test("the spec's picture is drawn from the spec and the todos as they are now (bun run phases)", async () => {
  expect(await drawn()).toBe(await Bun.file(new URL("../../docs/spec.svg", import.meta.url)).text());
});

test("the picture's phases are the spec's own, in order, and every todo names one the spec says", async () => {
  const spec = await Bun.file(new URL("../../docs/spec.md", import.meta.url)).text();
  const { loop, beside } = phases(spec);
  expect(loop.map((b) => b.n)).toEqual(loop.map((_, i) => i + 1));
  const said = new Set([...loop, ...beside].flatMap((b) => b.slugs));
  const todos = (await Bun.file(new URL("../../todo.jsonl", import.meta.url)).text()).split("\n").filter(Boolean);
  expect(todos.map((l) => JSON.parse(l).phase).filter((p: string) => !said.has(p))).toEqual([]);
});
