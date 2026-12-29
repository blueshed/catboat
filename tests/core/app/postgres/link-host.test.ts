// A `LINK_HOST` that can't be stops the start of an app before anything of it is changed, on each kind of store.
import { afterEach, beforeEach, expect, test } from "bun:test";

import type { ObjectStore } from "catboat/snapshot";

import { app, database, snapshotApp } from "../../../../src/app/app.ts";
import { loadPg, onPostgres, pgTest } from "../../../pg.ts";

const { sql, fresh } = onPostgres();
const REFUSED = "LINK_HOST isn't a host name: say the name alone, with no http:// and no port";
const options = { root: "root-host" };
const was = process.env.LINK_HOST;
beforeEach(() => void (process.env.LINK_HOST = "mac.local:3430"));
afterEach(() => {
  if (was === undefined) delete process.env.LINK_HOST;
  else process.env.LINK_HOST = was;
});

test("on SQLite nothing is made in the store", () => {
  const db = database(":memory:");
  expect(() => app(db, { first: "create table first (i integer)" }, options)).toThrow(REFUSED);
  expect(db.query(`select name from sqlite_master`).all()).toEqual([]);
  db.close();
});

test("in a bucket nothing is asked for, nor kept", async () => {
  const asked: string[] = [];
  const objects = new Proxy({} as ObjectStore, {
    get: (_, name) => async () => {
      asked.push(String(name));
      return null;
    },
  });
  await expect(snapshotApp(objects, "", { ...options, signals: false })).rejects.toThrow(REFUSED);
  expect(asked).toEqual([]);
});

pgTest("on PostgreSQL nothing is made in the store, nor listened to", async () => {
  const { postgresApp } = await loadPg();
  const schema = fresh();
  let heard = 0;
  const listening = new Proxy(sql, {
    get(on, name) {
      if (name === "listen") heard++;
      const value = Reflect.get(on, name) as unknown;
      return typeof value === "function" ? value.bind(on) : value;
    },
  });
  await expect(postgresApp(listening, "", { ...options, schema })).rejects.toThrow(REFUSED);
  expect(await sql`select 1 from pg_namespace where nspname = ${schema}`).toHaveLength(0);
  expect(heard).toBe(0);
});
