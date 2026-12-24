// `bun run blank:lists <door>`: write lists into the blank page, as one assembly, through the door of an agent's link.
// `bun run blank:aisles <door>`: then aisles, on the lists that are there, as another.
// `bun run blank:tasks <door>`: tasks beside lists, as another.
// `bun run blank:northwind <door>`: Northwind, a page of routes and a customer's page, as one assembly.
// `bun run blank:japan <door>`: Japan travel card decks, timeline and map, as one assembly.
// `bun run blank:pattern <name> <door>`: one of the patterns (chat, inbox, poll, board, bookings, reminders, search),
// as another, its page at its own path (patterns.ts).
// `bun run blank:dungeon <door>`: the dungeon pattern, a game on a board that an agent is the master of, as another.
// `bun run blank:out <store> <folder>`: what is everyone's in a store, taken out to a folder (carry.ts).
// `bun run blank:in <door> <folder> [says]`: a folder written in through a door, as one assembly (carry.ts).
// `bun run blank:to-postgres <store> [out-folder] [--schema name] [--files-from dir] [--files-to dir]`: migrate a SQLite
// Blank store (members, links, files, trail, app tables) to the PostgreSQL `DATABASE_URL` names, and export live code.
import { parseArgs } from "node:util";

import { write as aisles } from "./aisles.ts";
import { out, write as carried } from "./carry.ts";
import { write as japan } from "./japan.ts";
import { write as lists } from "./lists.ts";
import { write as northwind } from "./northwind.ts";
import { write as pattern } from "./patterns.ts";
import { write as tasks } from "./tasks.ts";

/** Say what is next, once an assembly is written through `door`. */
async function said(door: string, writing: Promise<string>) {
  await writing;
  console.log(`It is written. See it with Preview, and approve it, at ${new URL("/", door).href}`);
}

const [first, ...rest] = process.argv.slice(2);
if (first === "out") {
  const [store, folder] = rest;
  if (!store || !folder) throw new Error("say the store and the folder: bun run blank:out blank.sqlite <folder>");
  console.log((await out(store, folder)).join("\n"));
} else if (first === "in") {
  const [door, folder, says] = rest;
  if (!door || !folder) throw new Error("say the door and the folder: bun run blank:in http://…/mcp/<link> <folder>");
  await said(door, carried(door, folder, says));
} else if (first === "to-postgres") {
  const { values, positionals } = parseArgs({
    args: rest,
    allowPositionals: true,
    options: {
      schema: { type: "string", default: "public" },
      "files-from": { type: "string" },
      "files-to": { type: "string" },
    },
  });
  const { schema, "files-from": filesFromDir, "files-to": filesToDir } = values;
  const [store, outDir] = positionals;
  // taken from the environment, as Blank takes it: what is said on a command line, any program on the machine can read
  const pgUrl = process.env.POSTGRES_URL?.trim() || process.env.DATABASE_URL?.trim();
  if (!store || !pgUrl || positionals.some((p) => p.includes("://")))
    throw new Error(
      "say the store, and where PostgreSQL is in DATABASE_URL: bun run blank:to-postgres blank.sqlite [out-folder] [--schema public] [--files-from ./files] [--files-to ./kept]",
    );
  const { SQL } = await import("bun");
  const { folder } = await import("catboat/files");
  const { sqliteToPostgres } = await import("catboat/postgres");
  const filesFrom = filesFromDir ? folder(filesFromDir) : undefined;
  const filesTo = filesToDir ? folder(filesToDir) : filesFrom && process.env.S3_BUCKET?.trim() ? Bun.s3 : undefined;
  if (filesFrom && !filesTo)
    throw new Error("set S3_BUCKET (and S3_*) or pass --files-to <dir> when using --files-from");
  const pg = new SQL(pgUrl);
  try {
    const res = await sqliteToPostgres(store, pg, { schema, outDir, filesFrom, filesTo });
    console.log(JSON.stringify(res, null, 2));
  } finally {
    await pg.close();
  }
} else if (first === "pattern") {
  const [name, door] = rest;
  if (!name || !door) throw new Error("say the pattern and the door: bun run blank:pattern chat http://…/mcp/<link>");
  await said(door, pattern(door, name));
} else {
  const writers = { lists, aisles, tasks, northwind, japan };
  type Named = "aisles" | "tasks" | "northwind" | "japan";
  const named = ["aisles", "tasks", "northwind", "japan"].includes(first ?? "");
  const [what, door] = named ? [first as Named, rest[0]] : ["lists" as const, first];
  if (!door) throw new Error(`say the door: bun run blank:${what} http://localhost:3433/mcp/<link>`);
  await said(door, writers[what](door));
}
