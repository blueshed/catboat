// Compute in an app that grows by assemblies: left off where the app has a doc that compute has too.
import { afterEach, expect, spyOn, test } from "bun:test";

import { app, database } from "catboat/app";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

test("beside assemblies, compute is left off an app with a doc of its own that compute has too, and the log says why", async () => {
  const db = database(":memory:");
  const view = (name: string) =>
    `create view doc_${name} (who, doc, kind, key, fields) as select who, '${name}', 'a-room', 1, json_object() from asks`;
  const warned = spyOn(console, "warn").mockImplementation(() => {});
  const off = app(db, view("cells"), { root: "alice", compute: true, assemblies: true });
  expect(warned.mock.calls).toEqual([
    [
      "Compute is off: the app has a doc of its own called cells, which compute has too. Rename the app's doc (its view doc_cells), and the next start has compute.",
    ],
  ]);
  const needs = app(database(":memory:"), view("needs"), { root: "alice", compute: true, assemblies: true });
  warned.mockRestore();
  expect([off.compute, needs.compute]).toEqual([false, false]);
  expect(await off.s.read(1, "cells")).toMatchObject([{ kind: "a-room" }]);
  expect(db.query(`select name from sqlite_master where name glob 'catboat_c*'`).all()).toEqual([]);
  // with none, it is on
  const on = app(db, view("rooms"), { root: "alice", compute: true, assemblies: true });
  stops.push(() => on.s.drain());
  expect([on.compute, await on.s.read(1, "cells")]).toEqual([true, []]);
});

test("beside assemblies, compute goes by what the app's migrations have left the store with, whichever are said", async () => {
  const db = database(":memory:");
  const view = (name: string) =>
    `create view doc_${name} (who, doc, kind, key, fields) as select who, '${name}', 'a-room', 1, json_object() from asks`;
  const rooms = view("cells");
  const renamed = `drop view doc_cells; ${view("rooms")}`;
  const warned = spyOn(console, "warn").mockImplementation(() => {});
  const started = [];
  for (const once of [{}, { rooms }, {}, { rooms, renamed }, { rooms }, {}] as Record<string, string>[]) {
    const { s, compute } = app(db, once, { root: "alice", compute: true, assemblies: true });
    stops.push(() => s.drain());
    started.push([compute, (await s.read(1, "cells")).length, (await s.read(1, "rooms")).length]);
  }
  warned.mockRestore();
  expect(started.slice(1)).toEqual([
    [false, 1, 0],
    [false, 1, 0],
    [true, 0, 1],
    [true, 0, 1],
    [true, 0, 1],
  ]);
});
