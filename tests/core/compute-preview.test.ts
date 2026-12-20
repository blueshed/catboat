// Compute in Preview: a draft's page reads and writes the member's `cells` in its trial's copy of the store, which has
// them as they were and works its formulas out as the app does; what it writes there goes with the copy
// (`catboat/assemblies`, `attachCompute` in `catboat/compute`).
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { catboat } from "catboat";
import { assemblies } from "catboat/assemblies";
import { compute, computeSql, computeTables } from "catboat/compute";
import { members } from "catboat/members";

import { assembly, settled } from "./assemblies-harness.ts";

test("a draft in Preview has the member's cells as they were, works its formulas out, and keeps its changes in the copy alone", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  computeTables(on);
  const w = assemblies(on, "");
  const r = members(on, computeSql(w.sql), { root: "foo" });
  const t = catboat(on);
  compute(t);
  w.serve(t, r);
  t.write(1, assembly({ "home-page.js": "/* guests */" }, "A page of guests"));
  await settled(on);
  const sent: Record<string, any>[] = [];
  const ws = {
    data: { link: "foo", who: 1, docs: [] },
    send: (text: string) => sent.push(JSON.parse(text)),
    subscribe() {},
    unsubscribe() {},
  } as unknown as Parameters<typeof t.websocket.message>[0];
  const say = (m: object) => t.websocket.message(ws, JSON.stringify(m));
  /** The draft's cells as its frame is told them, once it opens them. */
  const tried = () => {
    sent.length = 0;
    say({ try: 1, open: "cells" });
    return Object.fromEntries(
      sent.filter((m) => m.doc === "cells" && m.key != null).map((m) => [m.key, JSON.parse(m.fields.json)]),
    );
  };
  const cell = (name: string, fields: object) => ({
    doc: "cells",
    kind: "a-cell",
    fields: { name, shared: [], ...fields },
  });
  t.write(1, cell("guests", { json: "3" }));
  expect(tried()).toEqual({ guests: 3 });
  say({ try: 1, ...cell("seats", { formula: "{~/guests} * 2" }) });
  say({ try: 1, doc: "cells", kind: "a-cell", key: "guests", fields: { json: "5" } });
  expect(tried()).toEqual({ guests: 5, seats: 10 });
  // the live member's are as they were
  expect(t.read(1, "cells").map((c) => c.key)).toEqual(["guests"]);
  // shut, the copy goes; the next Preview begins again from the live cells
  say({ try: 1, shut: 1 });
  expect(tried()).toEqual({ guests: 3 });
  await t.drain();
});
