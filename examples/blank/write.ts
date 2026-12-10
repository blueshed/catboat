// `bun run blank:lists <door>`: write lists into the blank page, as one change, through the door of an agent's link.
// `bun run blank:aisles <door>`: then aisles, on the lists that are there, as another.
import { write as aisles } from "./aisles.ts";
import { write as lists } from "./lists.ts";

const [what, door] = process.argv[2] === "aisles" ? ["aisles", process.argv[3]] : ["lists", process.argv[2]];
if (!door) throw new Error(`say the door: bun run blank:${what} http://localhost:3433/mcp/<link>`);
console.log(await (what === "aisles" ? aisles : lists)(door));
