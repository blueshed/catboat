// The trail beside assemblies: an approval is kept with what it made or not at all, and its code by its names.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { assemblies } from "catboat/assemblies";
import { trail } from "catboat/trail";

import { entries } from "../features/history/trail/entries.ts";
import { household } from "../features/people/household.ts";

test("atomic with assemblies approval and rollback; summarizes assembly code blobs", async () => {
  const db = new Database(":memory:");
  const a = assemblies(db, `create view approvers (member) as select 1;`);
  const t = trail(db, a.sql);
  const { s, remake } = household(t.sql, { db });
  a.serve(s, remake);
  t.serve(s);

  // write an assembly with a large code object
  await s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    fields: {
      says: "Add jots",
      code: {
        "jots.migration.sql": `create table if not exists jot (id integer primary key, body);`,
        "a-jot.js": `export const x = 1;`,
      },
    },
  });
  const written = entries(db).at(-1)!;
  expect(JSON.parse(written.fields!)).toEqual({ says: "Add jots", code: ["jots.migration.sql", "a-jot.js"] });

  // mark it tested and approve it: approval is logged inside made()'s transaction
  const id = db.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!.id;
  db.run(`update catboat_assembly set tested = 'It runs.', fails = 0 where id = ?`, [id]);
  await s.write(1, { doc: "assemblies", kind: "an-assembly", key: id, fields: { approve: { draft: 1, version: 0 } } });
  expect(entries(db).at(-1)!.fields).toBe('{"approve":{"draft":1,"version":0}}');

  // an approval whose migration fails rolls back both the approval and the trail entry
  await s.write(1, {
    doc: "assemblies",
    kind: "an-assembly",
    fields: {
      says: "Bad migration",
      code: { "bad.migration.sql": `insert into nonexistent_table values (1);` },
    },
  });
  const badId = db.query<{ id: number }, []>(`select max(id) id from catboat_assembly`).get()!.id;
  db.run(`update catboat_assembly set tested = 'It runs.', fails = 0 where id = ?`, [badId]);
  const countBefore = entries(db).length;
  await expect(
    s.write(1, { doc: "assemblies", kind: "an-assembly", key: badId, fields: { approve: { draft: 1, version: 1 } } }),
  ).rejects.toThrow("bad.migration.sql: no such table: nonexistent_table");
  expect(entries(db).length).toBe(countBefore);
  await Bun.sleep(5);
  db.close();
});
