// A folder of files, written into an app through its door as one assembly (`bun run blank:in <door> <folder> [says]`), to be
// tried there and approved by a person, or not. A folder is one change, the files it adds or replaces, and not an app's
// whole code. Beside its files:
// - `<folder>.md`, its words for an agent, goes into the app's `instructions.sql`, beside what is told already. What it
//   does, for the person who approves it, is their first sentence, unless it is said (`says`).
// - a stylesheet it shares with others (`@import "../../columns.css";`) goes in under its own name, and is left as it is
//   where the app has one of that name: whoever runs the app may have changed it.
// - `postgres/` holds the files that are written differently for PostgreSQL, which go in place of those of their names.
// - `places.json`, its names in the order they stand, where that isn't by name.
//
// And what is live in an app taken out to such a folder (`bun run blank:out <store> <folder>`), so that what an agent wrote
// into one goes into another. That is from SQLite alone, and only where nothing live came with a migration: each ran once, at
// its turn, on the tables as they stood then.
import { Database } from "bun:sqlite";
import { existsSync } from "node:fs";
import { mkdir, readdir } from "node:fs/promises";
import { basename, dirname, join } from "node:path";

import { call, live, propose } from "./door.ts";
import { mergeInstructions } from "./instructions.ts";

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

/** Where each file of a folder is that an assembly may hold, by its name. */
async function named(folder: string): Promise<Record<string, string>> {
  const names = (await readdir(folder)).filter((name) => CODE.test(name)).sort();
  return Object.fromEntries(names.map((name) => [name, join(folder, name)]));
}

/** A folder's code, by name: each file an assembly may hold. */
export async function read(folder: string): Promise<Record<string, string>> {
  const files = Object.entries(await named(folder));
  return Object.fromEntries(
    await Promise.all(files.map(async ([n, path]): Promise<[string, string]> => [n, await Bun.file(path).text()])),
  );
}

/** Where a folder's names stand, as it says (`places.json`); a folder without it says nothing, and is written by name. */
export async function places(folder: string): Promise<string[] | undefined> {
  const file = Bun.file(join(folder, PLACES));
  return (await file.exists()) ? ((await file.json()) as string[]) : undefined;
}

/** An import a stylesheet makes of one beside it (`@import "../../columns.css";`), or of catboat's. */
const IMPORT = /^@import (["'])(\.{1,2}|catboat)(\/.+)\1;\n?/gm;

/** A stylesheet as an assembly holds it, and before it those it imports from beside it, each by its own name, but for one
 * the app has (`now`, what is live). What it imports from catboat, Blank's page has. */
export async function stylesheets(path: string, now: Record<string, string> = {}): Promise<Record<string, string>> {
  const css = await Bun.file(path).text();
  const sheets: Record<string, string> = {};
  for (const [, , at, rest] of css.matchAll(IMPORT))
    if (at !== "catboat")
      for (const [name, shared] of Object.entries(await stylesheets(join(dirname(path), at! + rest!), now)))
        if (!(name in now)) sheets[name] = shared;
  return { ...sheets, [basename(path)]: css.replace(IMPORT, "") };
}

/** A folder's words for an agent, by the name each is told as (`harbour.md`'s is `harbour`). */
async function words(folder: string): Promise<[string, string][]> {
  const files = (await readdir(folder)).filter((name) => name.endsWith(".md")).sort();
  return Promise.all(
    files.map(async (file): Promise<[string, string]> => [
      basename(file, ".md"),
      (await Bun.file(join(folder, file)).text()).trim(),
    ]),
  );
}

/** Write a folder in through a door (`http://…/mcp/<link>`), as one assembly. Answers what the door said. */
export async function write(door: string, folder: string, says?: string) {
  const now = await live(door);
  // only a door to an app on PostgreSQL has instructions for it
  const postgres = !(await call(door, "read_instructions", { name: "postgres" })).isError;
  const files = await named(folder);
  if (postgres && existsSync(join(folder, "postgres"))) Object.assign(files, await named(join(folder, "postgres")));
  const code: Record<string, string> = {};
  for (const [name, path] of Object.entries(files))
    Object.assign(code, name.endsWith(".css") ? await stylesheets(path, now) : { [name]: await Bun.file(path).text() });

  const told = await words(folder);
  const instructions = told.reduce(
    (sql, [name, text]) => mergeInstructions(sql, name, text, postgres ? "jsonb_build_object" : "json_object"),
    code["instructions.sql"] ?? now["instructions.sql"] ?? "",
  );
  return propose(door, {
    says: says ?? /^.+?[.!?](?=\s|$)/s.exec(told[0]?.[1] ?? "")?.[0] ?? `${folder}, from files`,
    code: { ...code, ...(told.length ? { "instructions.sql": instructions } : {}) },
    // what a stylesheet imports stands before it
    places: [...Object.keys(code).filter((name) => !(name in files)), ...((await places(folder)) ?? [])],
  });
}
