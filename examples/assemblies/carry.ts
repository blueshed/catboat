// Code carried from one store to another, by files: what is everyone's in a store, taken out to a folder, a file
// for each name (`bun run blank:out <store> <folder>`); and a folder written into a store through a door, as one
// assembly, to be tried there and approved by a person, or not (`bun run blank:in <door> <folder> [says]`). So
// what an agent wrote into one store alone is kept as files, and goes into another. Where each style and script
// stands is kept beside them (`places.json`, its names in their places), and written in with them, so they stand in
// the same order there; a folder without it is written in by name. Code made with steps isn't: each ran once, at its
// turn, on the tables as they stood then.
import { Database } from "bun:sqlite";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";

/** What an assembly holds: a migration, a web component, a style, or what it needs of each member's compute. */
const CODE = /\.(sql|js|css|needs\.json)$/;
/** The file beside them that says where each stands: its names, in their places. */
const PLACES = "places.json";

/** Ask a store, read, and nothing written. */
function reading<T>(file: string, ask: (store: Database) => T) {
  const store = new Database(file, { readonly: true });
  try {
    return ask(store);
  } finally {
    store.close();
  }
}

const readEveryones = (store: Database) =>
  Object.fromEntries(
    store
      .query<{ name: string; code: string }, []>(
        `select l.name, c.code from catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
         order by l.name`,
      )
      .all()
      .map((c) => [c.name, c.code]),
  );

const readStepped = (store: Database) => {
  const migrations = store
    .query<{ name: string }, []>(
      `select c.name from catboat_assembly a join catboat_assembly_code c on c.assembly = a.id
       where a.approved is not null and c.name glob '*.migration.sql' and c.code <> '' order by a.version, c.name`,
    )
    .all()
    .map((c) => c.name);
  const stripped = store
    .query<{ name: string }, []>(
      `select substr(name, instr(name, ': ') + 2, length(name) - instr(name, ': ') - 10) name from catboat_forward
       where name glob 'assembly *: * (tables)' order by name`,
    )
    .all()
    .map((c) => c.name);
  return [...new Set([...migrations, ...stripped])];
};

const readStanding = (store: Database) =>
  store
    .query<{ name: string }, []>(`select name from catboat_assembly_live order by since, name`)
    .all()
    .map((c) => c.name);

/** What is everyone's in a store, by name, as it is kept. */
export const everyones = (file: string) => reading(file, readEveryones);

/** The steps a store's approved assemblies ran, in their turn. */
export const stepped = (file: string) => reading(file, readStepped);

/** What is everyone's in a store, by name, in their places (todo 225). */
export const standing = (file: string) => reading(file, readStanding);

/** Take a store's code out to a folder, a file for each name, and where each stands (`places.json`). Answers the
 * names. A store whose code was made with steps is refused, and nothing written: carried as one assembly, a step
 * would run before the SQL that makes the tables it changes (todo 112). */
export async function out(file: string, folder: string) {
  // read steps, code and places in one read transaction so an approval midway cannot mix turns
  const { steps, code, order } = reading(file, (store) =>
    store.transaction(() => ({
      steps: readStepped(store),
      code: readEveryones(store),
      order: readStanding(store),
    }))(),
  );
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

/** Write a folder in through a door (`http://…/mcp/<link>`), as one assembly, its names in their places. Answers what
 * the door said. */
export async function write(door: string, folder: string, says = `${folder}, from files`) {
  const res = await fetch(door, {
    method: "POST",
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "add_thing",
        arguments: {
          doc: "assemblies",
          kind: "an-assembly",
          fields: { says, code: await read(folder), places: await places(folder) },
        },
      },
    }),
  });
  return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
}
