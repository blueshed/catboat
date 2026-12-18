// `bun run blank:lists <door>`: write lists into the blank page, as one assembly, through the door of an agent's link.
// `bun run blank:aisles <door>`: then aisles, on the lists that are there, as another.
// `bun run blank:tasks <door>`: tasks beside lists, as another.
// `bun run blank:northwind <door>`: Northwind, a page of routes and a customer's page, as one assembly.
// `bun run blank:japan <door>`: Japan travel card decks, timeline and map, as one assembly.
// `bun run blank:pattern <name> <door>`: one of the patterns (chat, inbox, poll, board, bookings, reminders, search),
// as another, its page at its own path (patterns.ts).
// `bun run blank:dungeon <door>`: the dungeon pattern, a game on a board that an agent is the master of, as another.
// `bun run blank:forward <door>`: a page written before, brought forward as the library has it now (forward.ts).
// `bun run blank:out <store> <folder>`: what is everyone's in a store, taken out to a folder (carry.ts).
// `bun run blank:in <door> <folder> [says]`: a folder written in through a door, as one assembly (carry.ts).
import { write as aisles } from "./aisles.ts";
import { out, write as carried } from "./carry.ts";
import { write as forward } from "./forward.ts";
import { write as japan } from "./japan.ts";
import { write as lists } from "./lists.ts";
import { write as northwind } from "./northwind.ts";
import { write as pattern } from "./patterns.ts";
import { write as tasks } from "./tasks.ts";

const [first, ...rest] = process.argv.slice(2);
if (first === "out") {
  const [store, folder] = rest;
  if (!store || !folder) throw new Error("say the store and the folder: bun run blank:out blank.sqlite <folder>");
  console.log((await out(store, folder)).join("\n"));
} else if (first === "in") {
  const [door, folder, says] = rest;
  if (!door || !folder) throw new Error("say the door and the folder: bun run blank:in http://…/mcp/<link> <folder>");
  console.log(await carried(door, folder, says));
} else if (first === "pattern") {
  const [name, door] = rest;
  if (!name || !door) throw new Error("say the pattern and the door: bun run blank:pattern chat http://…/mcp/<link>");
  console.log(await pattern(door, name));
} else {
  const writers = { lists, aisles, tasks, northwind, japan, forward };
  type Named = "aisles" | "tasks" | "northwind" | "japan" | "forward";
  const named = ["aisles", "tasks", "northwind", "japan", "forward"].includes(first ?? "");
  const [what, door] = named ? [first as Named, rest[0]] : ["lists" as const, first];
  if (!door) throw new Error(`say the door: bun run blank:${what} http://localhost:3433/mcp/<link>`);
  console.log(await writers[what](door));
}
