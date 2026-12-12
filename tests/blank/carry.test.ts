// Code carried from one store to another by files: lists written into one blank page and approved there, taken out
// to a folder (`blank:out`), and the folder written into another blank page through its door (`blank:in`), as one
// assembly, tried there and approved by its member as any other.
import { afterAll, expect, test } from "bun:test";
import { existsSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { folder } from "lightsail/files";

import { write as aisles } from "../../examples/assemblies/aisles.ts";
import { everyones, out, read, stepped, write as carried } from "../../examples/assemblies/carry.ts";
import { write } from "../../examples/assemblies/lists.ts";
import { blank } from "../../examples/blank/server.ts";

const dir = `${tmpdir()}/lightsail-blank-carry-${process.pid}`;
const page = (name: string) => {
  const p = blank(`${dir}-${name}.sqlite`, 0, "foo", folder(`${dir}-${name}`));
  return { ...p, door: `http://localhost:${p.server.port}${p.writer}` };
};
const one = page("one");
const other = page("other");
/** The assembly not yet approved, once it is tried. */
async function waiting(db: typeof one.db) {
  await Bun.sleep(5);
  return db
    .query<{ id: number; version: number; says: string; tried: string }, []>(
      `select id, version, says, tried from assembly where approved is null`,
    )
    .get()!;
}

afterAll(() => {
  for (const { server, db } of [one, other]) {
    server.stop(true);
    db.close();
  }
  for (const name of ["one", "other"]) {
    rmSync(`${dir}-${name}`, { recursive: true, force: true });
    for (const end of ["", "-wal", "-shm"]) rmSync(`${dir}-${name}.sqlite${end}`, { force: true });
  }
  rmSync(dir, { recursive: true, force: true });
});

test("what is everyone's in a store is taken out to a folder, a file for each name, and nothing else", async () => {
  expect(everyones(`${dir}-one.sqlite`)).toEqual({});
  await write(one.door);
  const { id, version } = await waiting(one.db);
  // drafted, it is nobody's yet
  expect(everyones(`${dir}-one.sqlite`)).toEqual({});
  one.s.write(1, { doc: "assemblies", kind: "an-assembly", key: id, fields: { approved: version } });
  const names = await out(`${dir}-one.sqlite`, dir);
  expect(names).toEqual(Object.keys(everyones(`${dir}-one.sqlite`)));
  expect(names).toContain("lists.sql");
  expect(await Bun.file(join(dir, "lists.sql")).text()).toBe(everyones(`${dir}-one.sqlite`)["lists.sql"]!);
});

test("a folder's code is what an assembly may hold: its SQL, scripts and looks", async () => {
  await Bun.write(join(dir, "notes.txt"), "not code");
  const code = await read(dir);
  expect(Object.keys(code)).toEqual(Object.keys(everyones(`${dir}-one.sqlite`)).sort());
  expect(code).not.toHaveProperty("notes.txt");
});

test("written into another store through its door, it is tried there, and is everyone's once approved", async () => {
  expect(() => other.s.write(1, { doc: "lists", kind: "a-list", fields: { name: "Food" } } as never)).toThrow();
  expect(JSON.parse(await carried(other.door, dir))).toMatchObject([{ kind: "an-assembly" }]);
  const { id, version, says, tried } = await waiting(other.db);
  expect(says).toBe(`${dir}, from files`);
  expect(tried).toContain("It runs on a copy of the store");
  other.s.write(1, { doc: "assemblies", kind: "an-assembly", key: id, fields: { approved: version } });
  other.s.write(1, { doc: "lists", kind: "a-list", fields: { name: "Food" } } as never);
  expect(other.s.list(1)).toContain("lists");
  expect(everyones(`${dir}-other.sqlite`)).toEqual(everyones(`${dir}-one.sqlite`));
});

test("what it says of itself is said as given", async () => {
  await carried(other.door, dir, "Lists again, from the first page.");
  expect((await waiting(other.db)).says).toBe("Lists again, from the first page.");
});

test("a store whose code was made with steps isn't taken out: each ran once, on the tables as they stood (todo 112)", async () => {
  await aisles(one.door);
  const { id, version } = await waiting(one.db);
  one.s.write(1, { doc: "assemblies", kind: "an-assembly", key: id, fields: { approved: version } });
  expect(stepped(`${dir}-one.sqlite`)).toEqual(["aisles.step.sql"]);
  const into = `${dir}-stepped`;
  await expect(out(`${dir}-one.sqlite`, into)).rejects.toThrow(
    "its code was made with steps (aisles.step.sql), each run once on the tables as they stood: it can't be carried as files",
  );
  expect(existsSync(into)).toBe(false);
});
