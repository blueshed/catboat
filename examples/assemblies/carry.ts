// Code carried from one store to another, by files: what is everyone's in a store, taken out to a folder, a file
// for each name (`bun run blank:out <store> <folder>`); and a folder written into a store through a door, as one
// assembly, to be tried there and approved by a person, or not (`bun run blank:in <door> <folder> [says]`). So
// what an agent wrote into one store alone is kept as files, and goes into another. Where each style and script
// stands is kept beside them (`places.json`, its names in their places), and written in with them, so they stand in
// the same order there; a folder without it is written in by name. SQL said again for PostgreSQL is in a folder beside
// the rest (`postgres/`), and goes in its place where the store is one. What an agent is told of it, in words
// (`harbour.md`), goes in `instructions.sql`, beside what the store tells already. Code made with migrations isn't
// carried: each ran once, at its turn, on the tables as they stood then.
import { Database } from "bun:sqlite";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";

import { call, live, mergeInstructions, propose } from "./as-code.ts";

/** What an assembly holds: a migration, a web component, a style, or what it needs of each member's compute. */
const CODE = /\.(sql|js|css|needs\.json)$/;
/** The file beside them that says where each stands: its names, in their places. */
const PLACES = "places.json";

/** What is everyone's in a store: its code, by name, as it is kept; the names in their places (`order`); and the
 * migrations its approved assemblies ran, in their turn (`steps`). It is read as it stood at one time, and not written. */
export function kept(file: string) {
  const store = new Database(file, { readonly: true });
  const names = (sql: string) =>
    store
      .query<{ name: string }, []>(sql)
      .all()
      .map(({ name }) => name);
  try {
    return store.transaction(() => ({
      code: Object.fromEntries(
        store
          .query<{ name: string; code: string }, []>(
            `select l.name, c.code from catboat_assembly_live l
             join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name order by l.name`,
          )
          .all()
          .map(({ name, code }) => [name, code]),
      ),
      order: names(`select name from catboat_assembly_live order by since, name`),
      steps: [
        ...new Set([
          ...names(`select c.name from catboat_assembly a join catboat_assembly_code c on c.assembly = a.id
             where a.approved is not null and c.name glob '*.migration.sql' and c.code <> '' order by a.version, c.name`),
          // and those a store of 0.3.x had in its SQL, which was parted as it was brought forward
          ...names(`select substr(name, instr(name, ': ') + 2, length(name) - instr(name, ': ') - 10) name
             from catboat_forward where name glob 'assembly *: * (tables)' order by name`),
        ]),
      ],
    }))();
  } finally {
    store.close();
  }
}

/** Take a store's code out to a folder, a file for each name, and where each stands (`places.json`). Answers the
 * names. A store whose code was made with migrations is refused, and nothing written: carried as one assembly, a
 * migration would run before the SQL that makes the tables it changes. */
export async function out(file: string, folder: string) {
  const { code, order, steps } = kept(file);
  if (steps.length)
    throw new Error(
      `its code was made with migrations (${steps.join(", ")}), each run once on the tables as they stood: it can't be carried as files`,
    );
  await mkdir(folder, { recursive: true });
  for (const [name, text] of Object.entries(code)) await Bun.write(join(folder, name), text);
  await Bun.write(join(folder, PLACES), `${JSON.stringify(order, null, 2)}\n`);
  return Object.keys(code);
}

/** A folder's code, by name: each file an assembly may hold. */
export async function read(folder: string): Promise<Record<string, string>> {
  const names = (await readdir(folder)).filter((name) => CODE.test(name)).sort();
  return Object.fromEntries(
    await Promise.all(names.map(async (n): Promise<[string, string]> => [n, await Bun.file(join(folder, n)).text()])),
  );
}

/** Where a folder's names stand, as it says (`places.json`); a folder without it says nothing, and is written by name. */
export async function places(folder: string): Promise<string[] | undefined> {
  const said = Bun.file(join(folder, PLACES));
  return (await said.exists()) ? ((await said.json()) as string[]) : undefined;
}

/** Whether a door is that of a store on PostgreSQL: it alone has instructions for it. */
const onPostgres = async (door: string) => !(await call(door, "read_instructions", { name: "postgres" })).isError;

/** What is said again for PostgreSQL, where the store is one. */
async function dialect(door: string, folder: string) {
  const said = await read(join(folder, "postgres")).catch(() => ({}));
  return Object.keys(said).length && (await onPostgres(door)) ? said : {};
}

/** A folder's own words for an agent (`harbour.md`), beside those of its `instructions.sql` or, with none, the store's. */
async function words(door: string, folder: string, code: Record<string, string>): Promise<Record<string, string>> {
  const files = (await readdir(folder)).filter((name) => name.endsWith(".md")).sort();
  if (!files.length) return {};
  let said = code["instructions.sql"] ?? (await live(door))["instructions.sql"] ?? "";
  const object = (await onPostgres(door)) ? "jsonb_build_object" : "json_object";
  for (const file of files)
    said = mergeInstructions(
      said,
      file.slice(0, -".md".length),
      (await Bun.file(join(folder, file)).text()).trim(),
      object,
    );
  return { "instructions.sql": said };
}

/** Write a folder in through a door (`http://…/mcp/<link>`), as one assembly, its names in their places. Answers what
 * the door said. */
export async function write(door: string, folder: string, says = `${folder}, from files`) {
  const files = { ...(await read(folder)), ...(await dialect(door, folder)) };
  const code = { ...files, ...(await words(door, folder, files)) };
  return propose(door, { says, code, places: await places(folder) });
}
