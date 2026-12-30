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

import { spread } from "../../dom.ts";
import { approve, assembly, edit, settled } from "../assemblies/assemblies-harness.ts";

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
  await t.write(1, cell("guests", { json: "1" }));
  await t.write(1, cell("seats", { formula: "{~/guests} * 2" }));
  const key = "test-not-a-real-key";
  await t.write(1, {
    doc: "credentials",
    kind: "a-credential",
    fields: { name: "k", host: "k.io", header: "X-K", value: key },
  });
  await t.write(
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
  await t.websocket.message(ws, JSON.stringify({ try: 1, open: "cells" }));
  const tried = Object.fromEntries(
    sent.filter((m) => m.doc === "cells" && m.key != null).map((m) => [m.key, JSON.parse(m.fields.json)]),
  );
  expect(tried).toEqual({ guests: 3, seats: 6, seen: "" });
  await t.websocket.message(ws, JSON.stringify({ try: 1, shut: 1 }));
  // approved, the live cells are worked out in the write that approves it
  await t.write(1, edit(1, approve(1, 0)));
  const live = Object.fromEntries((await t.read(1, "cells")).map((c: any) => [c.key, JSON.parse(c.fields.json)]));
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
  await t.write(1, assembly({ "home-page.js": "/* guests */" }, "A page of guests"));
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
  const tried = async () => {
    sent.length = 0;
    await say({ try: 1, open: "cells" });
    return Object.fromEntries(
      sent.filter((m) => m.doc === "cells" && m.key != null).map((m) => [m.key, JSON.parse(m.fields.json)]),
    );
  };
  const cell = (name: string, fields: object) => ({
    doc: "cells",
    kind: "a-cell",
    fields: { name, shared: [], ...fields },
  });
  await t.write(1, cell("guests", { json: "3" }));
  expect(await tried()).toEqual({ guests: 3 });
  await say({ try: 1, ...cell("seats", { formula: "{~/guests} * 2" }) });
  await say({ try: 1, doc: "cells", kind: "a-cell", key: "guests", fields: { json: "5" } });
  expect(await tried()).toEqual({ guests: 5, seats: 10 });
  // the live member's are as they were
  expect((await t.read(1, "cells")).map((c) => c.key)).toEqual(["guests"]);
  // shut, the copy goes; the next Preview begins again from the live cells
  await say({ try: 1, shut: 1 });
  expect(await tried()).toEqual({ guests: 3 });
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
  await t.write(1, assembly({ "home-page.js": "/* guests */" }, "A page of guests"));
  await settled(on);
  const sent: Record<string, any>[] = [];
  const ws = {
    data: { link: "foo", who: 1, docs: [] },
    send: (text: string) => sent.push(...spread(JSON.parse(text))),
    subscribe() {},
    unsubscribe() {},
  } as unknown as Parameters<typeof t.websocket.message>[0];
  const say = (m: object) => t.websocket.message(ws, JSON.stringify(m));
  const tried = async () => {
    sent.length = 0;
    await say({ try: 1, open: "cells" });
    return Object.fromEntries(
      sent.filter((m) => m.doc === "cells" && m.key != null).map((m) => [m.key, JSON.parse(m.fields.json)]),
    );
  };
  const step = async (which: string) => {
    sent.length = 0;
    await say({ try: 1, doc: "undo", kind: "the-undo", fields: { step: which } });
    return sent.find((m) => m.no)?.no ?? "";
  };
  await t.write(1, { doc: "cells", kind: "a-cell", fields: { name: "guests", json: "3", shared: [] } });
  await say({ try: 1, doc: "cells", kind: "a-cell", fields: { name: "seats", formula: "{~/guests} * 2", shared: [] } });
  expect(await tried()).toEqual({ guests: 3, seats: 6 });
  expect([await step("undo"), await tried()]).toEqual(["", { guests: 3 }]);
  expect([await step("redo"), await tried()]).toEqual(["", { guests: 3, seats: 6 }]);
  await t.drain();
});

test("Preview sets up what the draft needs, and shows each source's example as one; nothing of it is live", async () => {
  const on = new Database(":memory:");
  on.run(`pragma foreign_keys = on`);
  computeTables(on);
  const w = assemblies(on, "");
  const r = members(on, computeSql(w.sql), { root: "foo" });
  const t = catboat(on);
  compute(t);
  w.serve(t, r);
  const source = (into: string) => ({ kind: "fetch", url: "https://api.example.com/wind", every: 600_000, into });
  // the member has 16 sources of 20: the fifth needed is refused as it is set up, and the rest goes on
  for (let n = 0; n < 16; n++)
    await t.write(1, {
      doc: "cells",
      kind: "a-cell",
      fields: { name: `sources/n${n}`, json: `{"kind":"cron","at":"0 9 * * 1","into":"~/n${n}"}`, shared: [] },
    });
  await t.write(1, { doc: "cells", kind: "a-cell", fields: { name: "wind/kept", json: '"mine"', shared: [] } });
  // one that is live needs a cell that the draft does too
  const limit = { "wind/limit": { json: 18 } };
  await t.write(1, assembly({ "a.needs.json": JSON.stringify({ cells: limit }) }));
  await settled(on);
  await t.write(1, edit(1, approve(1, 0)));
  await t.write(
    1,
    assembly({
      "wind.needs.json": JSON.stringify({
        cells: {
          ...limit,
          "wind/knots": { formula: "{./now}?.knots" },
          "wind/spare": { json: 1, optional: true },
          "sources/wind": { json: source("~/wind/now"), example: { knots: 12 } },
          "sources/words": { json: source("~/wind/words"), example: "fair" },
          "sources/kept": { json: source("~/wind/kept"), example: "shown" },
          "sources/none": { json: source("~/wind/none") },
          "sources/zz": { json: source("~/wind/zz"), example: 1 },
        },
        credentials: { wind: { host: "api.example.com", query: "key" } },
      }),
    }),
  );
  await settled(on);
  const sent: Record<string, any>[] = [];
  const ws = {
    data: { link: "foo", who: 1, docs: [] },
    send: (text: string) => sent.push(...spread(JSON.parse(text))),
    subscribe() {},
    unsubscribe() {},
  } as unknown as Parameters<typeof t.websocket.message>[0];
  await t.websocket.message(ws, JSON.stringify({ try: 2, open: "cells" }));
  const tried = Object.fromEntries(
    sent.filter((m) => m.doc === "cells" && m.key != null).map((m) => [m.key, m.fields]),
  );
  const shown = (key: string) => [tried[key]?.json, tried[key]?.type, tried[key]?.trouble].map((v) => v ?? null);
  expect(shown("wind/limit")[0]).toBe("18");
  expect(shown("wind/now")).toEqual([
    '{"knots":12}',
    "application/json",
    "sources/wind: an example, as Preview runs no source",
  ]);
  // what is worked out from it says so too
  expect(shown("wind/knots")).toEqual(["12", null, "sources/wind: an example, as Preview runs no source"]);
  expect(shown("wind/words").slice(0, 2)).toEqual(['"fair"', "text/plain"]);
  expect([!!tried["sources/words"], tried["sources/zz"], tried["wind/zz"]]).toEqual([true, undefined, undefined]);
  // what the member has is theirs, and what gives no example shows none
  expect([shown("wind/kept"), tried["wind/none"], tried["wind/spare"]]).toEqual([
    ['"mine"', null, null],
    undefined,
    undefined,
  ]);
  expect((await t.read(1, "cells")).map((c: any) => c.key).filter((k: string) => !/^sources\/n\d/.test(k))).toEqual([
    "wind/kept",
  ]);
  await t.websocket.message(ws, JSON.stringify({ try: 2, shut: 1 }));
  await t.drain();
});
