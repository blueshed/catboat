// Shared helpers for `catboat/assemblies` tests (excluded from coverage under `tests/**`).
import { Database } from "bun:sqlite";
import { expect } from "bun:test";

import { catboat, type Who } from "catboat";
import { assemblies } from "catboat/assemblies";
import { computeSql, computeTables } from "catboat/compute";
import { members } from "catboat/members";

import type { Migrations } from "../../../src/core/store.ts";
import { until } from "../../until.ts";

export const assembly = (code: Record<string, string>, says?: string) => ({
  doc: "assemblies",
  kind: "an-assembly",
  fields: { says, code },
});

export const edit = (id: number, body: object | null) => ({
  doc: "assemblies",
  kind: "an-assembly",
  key: id,
  fields: body,
});

export const approve = (draft: number, ver: number) => ({ approve: { draft, version: ver } });

export const no = async (write: () => unknown) => {
  try {
    await write();
  } catch (e) {
    return (e as Error).message;
  }
};

/** The files of the app an agent is shown whole, each under its name, as `src/assemblies/assemblies.md` has them. */
export const shown = (words: string) =>
  Object.fromEntries(
    [...words.matchAll(/^`([a-z][\w.-]*)`[^\n]*:\n\n```\w+\n([\s\S]*?)```/gm)].map((m) => [m[1]!, m[2]!]),
  );

export const RUNS = "It runs on a copy of the store, and a start after it.";

const UNTRIED = "This tried neither its page nor what each member may write: Preview is where both are.";

/** What a trial says of an assembly that changes no doc view: its words, and what wasn't tried. */
export const ran = (words: string) => `${RUNS} ${words}\n${UNTRIED}`;

/** What a trial says of one that changes a doc view: then how those it changes are asked, too (`health`). */
export const ranWithViews = (words: string) =>
  expect.stringContaining(`${RUNS} ${words}\n${UNTRIED} Its doc views, as asked for one doc: `);

/** The app's version, as a store's `assemblies` doc shows it to the root: what a page approving one sends. */
export const version = async (t: {
  read: (me: Who, doc: string) => Promise<{ fields?: Record<string, unknown> | null }[]>;
}) => ((await t.read(1, "assemblies"))[0]?.fields?.version as number) ?? 0;

/** An assembly written is tried in a worker after its write is answered: a test waits for it. */
export const settled = async (on: Database) => {
  await Bun.sleep(5);
  await until(
    () => !on.query(`select 1 from catboat_assembly where tested is null and approved is null`).get(),
    "each assembly waiting, tried",
  );
};

/** An app of these migrations that grows by assemblies, started on `db`, again at each call. */
export function growing(db: Database, once: Migrations) {
  const a = assemblies(db, "");
  const remake = members(db, a.sql, { root: "foo", migrations: { ...a.migrations, ...once } });
  const s = catboat(db);
  a.serve(s, remake);
  return s;
}

/** A fresh in-memory assemblies store with root `foo`, with compute where asked, plus convenience readers. */
export function makeAssemblyStore(sql = "", compute = false) {
  const db = new Database(":memory:");
  db.run(`pragma foreign_keys = on`);
  const a = assemblies(db, sql);
  if (compute) computeTables(db);
  const remake = members(db, compute ? computeSql(a.sql) : a.sql, { root: "foo" });
  const s = catboat(db);
  const routes = a.serve(s, remake);
  const read = async (me: Who, doc: string) => {
    const things = await s.open(me, doc);
    s.close(me, [doc]);
    return things.map((t) => ({ key: t.key, ...t.fields }) as Record<string, any>);
  };
  const page = async (me: Who) => (await read(me, "code")).filter((t) => t.code != null).map((t) => t.key);
  const last = async (me: Who = 1) => (await read(me, "assemblies")).at(-1)!;
  return { db, a, remake, s, routes, read, page, last, settled: (on: Database = db) => settled(on) };
}
