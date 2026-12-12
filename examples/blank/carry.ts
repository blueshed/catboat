// Code carried from one store to another, by files: what is everyone's in a store, taken out to a folder, a file
// for each name (`bun run blank:out <store> <folder>`); and a folder written into a store through a door, as one
// assembly, to be tried there and approved by a person, or not (`bun run blank:in <door> <folder> [says]`). So
// what an agent wrote into one store alone is kept as files, and goes into another.
import { Database } from "bun:sqlite";
import { mkdir, readdir } from "node:fs/promises";
import { join } from "node:path";

/** What an assembly holds: a migration, a web component or a style. */
const CODE = /\.(sql|js|css)$/;

/** What is everyone's in a store, by name, as it is kept: read, and nothing written. */
export function everyones(file: string) {
  const store = new Database(file, { readonly: true });
  try {
    return Object.fromEntries(
      store
        .query<{ name: string; code: string }, []>(
          `select l.name, c.code from assembly_live l join assembly_code c on c.assembly = l.assembly and c.name = l.name
           order by l.name`,
        )
        .all()
        .map((c) => [c.name, c.code]),
    );
  } finally {
    store.close();
  }
}

/** Take a store's code out to a folder, a file for each name. Answers the names. */
export async function out(file: string, folder: string) {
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
