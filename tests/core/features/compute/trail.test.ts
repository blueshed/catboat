// The trail beside compute: what a member's cell holds is theirs, and isn't kept in it.
import { expect, test } from "bun:test";

import { entries } from "../history/trail/entries.ts";
import { computing } from "./computing.ts";

test("a cell written by a patch, as undo writes one, is kept by how many changes it was, never what it holds", async () => {
  const { db, s } = computing("", { trail: true, undo: true });
  await s.write(1, { doc: "cells", kind: "a-cell", fields: { name: "pin", json: "4321", shared: [] } });
  await s.write(1, { doc: "cells", kind: "a-cell", key: "pin", fields: { json: "8765" } });
  await s.write(1, { doc: "undo", kind: "the-undo", fields: { step: "undo" } });
  expect((await s.read(1, "cells")).find((t) => t.key === "pin")!.fields!.json).toBe("4321");
  expect(entries(db).map((e) => [e.op, JSON.parse(e.fields!)])).toEqual([
    ["add", { name: "pin", shared: [] }],
    ["edit", {}],
    ["edit", { ops: expect.any(Number) }],
  ]);
  await s.drain();
  db.close();
});
