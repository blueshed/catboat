// `bun run blank:lists <door>`: write lists into the blank page, as one change, through the door of an agent's link.
// `bun run blank:aisles <door>`: then aisles, on the lists that are there, as another.
// `bun run blank:tasks <door>`: tasks beside lists, as another.
import { write as aisles } from "./aisles.ts";
import { write as lists } from "./lists.ts";
import { write as tasks } from "./tasks.ts";

const writers = { lists, aisles, tasks };
const named = process.argv[2] === "aisles" || process.argv[2] === "tasks";
const [what, door] = named
  ? [process.argv[2] as "aisles" | "tasks", process.argv[3]]
  : ["lists" as const, process.argv[2]];
if (!door) throw new Error(`say the door: bun run blank:${what} http://localhost:3433/mcp/<link>`);
console.log(await writers[what](door));
