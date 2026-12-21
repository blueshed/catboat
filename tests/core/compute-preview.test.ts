// Compute in Preview: a draft's page reads and writes the member's `cells` in its trial's copy of the store, which has
// them as they were and works its formulas out as the app does; what it writes there goes with the copy
// (`catboat/assemblies`, `attachCompute` in `catboat/compute`).
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { catboat } from "catboat";
import { assemblies } from "catboat/assemblies";
import { compute, computeSql, computeTables } from "catboat/compute";
import { members } from "catboat/members";
import { undo } from "catboat/undo";

import { spread } from "../dom.ts";
import { approve, assembly, edit, settled } from "./assemblies-harness.ts";

test("what an assembly's migration changes of the cells is worked out with it, in Preview and approved; and a copy holds no credential's value", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  computeTables(on);
  const w = assemblies(on, "");
  const r = members(on, computeSql(w.sql), { root: "foo" });
  const t = catboat(on);
  compute(t);
  w.serve(t, r);
  const cell = (name: string, fields: object) => ({
    doc: "cells",
    kind: "a-cell",
    fields: { name, shared: [], ...fields },
  });
  t.write(1, cell("guests", { json: "1" }));
  t.write(1, cell("seats", { formula: "{~/guests} * 2" }));
  const key = "test-not-a-real-key";
  t.write(1, {
    doc: "credentials",
    kind: "a-credential",
    fields: { name: "k", host: "k.io", header: "X-K", value: key },
  });
  t.write(
    1,
    assembly(
      {
        "more.migration.sql": `update catboat_cell set value = '3' where path = 'guests';
          insert into catboat_cell (member, path, value) select 1, 'seen', json_quote(value) from catboat_compute_credential`,
      },
      "Three guests",
    ),
  );
  await settled(on);
  const sent: Record<string, any>[] = [];
  const ws = {
    data: { link: "foo", who: 1, docs: [] },
    send: (text: string) => sent.push(...spread(JSON.parse(text))),
    subscribe() {},
    unsubscribe() {},
  } as unknown as Parameters<typeof t.websocket.message>[0];
  sent.length = 0;
  t.websocket.message(ws, JSON.stringify({ try: 1, open: "cells" }));
  const tried = Object.fromEntries(
    sent.filter((m) => m.doc === "cells" && m.key != null).map((m) => [m.key, JSON.parse(m.fields.json)]),
  );
  expect(tried).toEqual({ guests: 3, seats: 6, seen: "" });
  t.websocket.message(ws, JSON.stringify({ try: 1, shut: 1 }));
  // approved, the live cells are worked out in the write that approves it
  t.write(1, edit(1, approve(1, 0)));
  const live = Object.fromEntries(t.read(1, "cells").map((c: any) => [c.key, JSON.parse(c.fields.json)]));
  expect([live.guests, live.seats]).toEqual([3, 6]);
  await t.drain();
});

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
    send: (text: string) => sent.push(...spread(JSON.parse(text))),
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

test("in Preview, a formula added is undone and redone as the app undoes it", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  computeTables(on);
  const w = assemblies(on, "");
  const u = undo(on, computeSql(w.sql));
  const r = members(on, u.sql, { root: "foo" });
  const t = catboat(on);
  compute(t);
  u.serve(t);
  w.serve(t, r);
  t.write(1, assembly({ "home-page.js": "/* guests */" }, "A page of guests"));
  await settled(on);
  const sent: Record<string, any>[] = [];
  const ws = {
    data: { link: "foo", who: 1, docs: [] },
    send: (text: string) => sent.push(...spread(JSON.parse(text))),
    subscribe() {},
    unsubscribe() {},
  } as unknown as Parameters<typeof t.websocket.message>[0];
  const say = (m: object) => t.websocket.message(ws, JSON.stringify(m));
  const tried = () => {
    sent.length = 0;
    say({ try: 1, open: "cells" });
    return Object.fromEntries(
      sent.filter((m) => m.doc === "cells" && m.key != null).map((m) => [m.key, JSON.parse(m.fields.json)]),
    );
  };
  const step = (which: string) => {
    sent.length = 0;
    say({ try: 1, doc: "undo", kind: "the-undo", fields: { step: which } });
    return sent.find((m) => m.no)?.no ?? "";
  };
  t.write(1, { doc: "cells", kind: "a-cell", fields: { name: "guests", json: "3", shared: [] } });
  say({ try: 1, doc: "cells", kind: "a-cell", fields: { name: "seats", formula: "{~/guests} * 2", shared: [] } });
  expect(tried()).toEqual({ guests: 3, seats: 6 });
  expect([step("undo"), tried()]).toEqual(["", { guests: 3 }]);
  expect([step("redo"), tried()]).toEqual(["", { guests: 3, seats: 6 }]);
  await t.drain();
});
