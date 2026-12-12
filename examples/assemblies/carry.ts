// Code carried from one store to another, by files: what is everyone's in a store, taken out to a folder, a file
// for each name (`bun run blank:out <store> <folder>`); and a folder written into a store through a door, as one
// assembly, to be tried there and approved by a person, or not (`bun run blank:in <door> <folder> [says]`). So
// what an agent wrote into one store alone is kept as files, and goes into another. Code made with steps isn't:
// each ran once, at its turn, on the tables as they stood then.
import { Database } from "bun:sqlite";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";

/** What an assembly holds: a migration, a web component or a style. */
const CODE = /\.(sql|js|css)$/;

/** Ask a store, read, and nothing written. */
function reading<T>(file: string, ask: (store: Database) => T) {
  const store = new Database(file, { readonly: true });
  try {
    return ask(store);
  } finally {
    store.close();
  }
}

/** What is everyone's in a store, by name, as it is kept. */
export const everyones = (file: string) =>
  reading(file, (store) =>
    Object.fromEntries(
      store
        .query<{ name: string; code: string }, []>(
          `select l.name, c.code from assembly_live l join assembly_code c on c.assembly = l.assembly and c.name = l.name
           order by l.name`,
        )
        .all()
        .map((c) => [c.name, c.code]),
    ),
  );

/** The steps a store's approved assemblies ran, in their turn. */
export const stepped = (file: string) =>
  reading(file, (store) =>
    store
      .query<{ name: string }, []>(
        `select c.name from assembly a join assembly_code c on c.assembly = a.id
         where a.approved is not null and c.name glob '*.step.sql' and c.code <> '' order by a.turn, c.name`,
      )
      .all()
      .map((c) => c.name),
  );

/** Take a store's code out to a folder, a file for each name. Answers the names. A store whose code was made with
 * steps is refused, and nothing written: carried as one assembly, a step would run before the SQL that makes the
 * tables it changes (todo 112). */
export async function out(file: string, folder: string) {
  const steps = stepped(file);
  if (steps.length)
    throw new Error(
      `its code was made with steps (${steps.join(", ")}), each run once on the tables as they stood: it can't be carried as files`,
    );
  const code = everyones(file);
  await mkdir(folder, { recursive: true });
  for (const [name, text] of Object.entries(code)) await Bun.write(join(folder, name), text);
  return Object.keys(code);
}

/** A folder's code, by name: each file an assembly may hold. */
export async function read(folder: string) {
  const names = (await readdir(folder)).filter((name) => CODE.test(name)).sort();
  return Object.fromEntries(await Promise.all(names.map(async (n) => [n, await Bun.file(join(folder, n)).text()])));
}

/** Write a folder in through a door (`http://…/mcp/<link>`), as one assembly. Answers what the door said. */
export async function write(door: string, folder: string, says = `${folder}, from files`) {
  const res = await fetch(door, {
    method: "POST",
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "tools/call",
      params: {
        name: "add_thing",
        arguments: { doc: "assemblies", kind: "an-assembly", fields: { says, code: await read(folder) } },
      },
    }),
  });
  return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
}
