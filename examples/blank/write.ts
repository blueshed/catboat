// `bun run blank:lists <door>`: write lists into the blank page, as one change, through the door of an agent's link.
// `bun run blank:aisles <door>`: then aisles, on the lists that are there, as another.
// `bun run blank:tasks <door>`: tasks beside lists, as another.
// `bun run blank:northwind <door>`: Northwind, a page of routes and a customer's page, as one change.
// `bun run blank:forward <door>`: a page written before each doc was a view of its own, brought forward (forward.ts).
import { write as aisles } from "./aisles.ts";
import { write as forward } from "./forward.ts";
import { write as lists } from "./lists.ts";
import { write as northwind } from "./northwind.ts";
import { write as tasks } from "./tasks.ts";

const writers = { lists, aisles, tasks, northwind, forward };
type Named = "aisles" | "tasks" | "northwind" | "forward";
const named = ["aisles", "tasks", "northwind", "forward"].includes(process.argv[2] ?? "");
const [what, door] = named ? [process.argv[2] as Named, process.argv[3]] : ["lists" as const, process.argv[2]];
if (!door) throw new Error(`say the door: bun run blank:${what} http://localhost:3433/mcp/<link>`);
console.log(await writers[what](door));
