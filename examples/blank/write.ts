// `bun run blank:lists <door>`: write lists into the blank page, as one change, through the door of an agent's link.
import { write } from "./lists.ts";

const door = process.argv[2];
if (!door) throw new Error("say the door: bun run blank:lists http://localhost:3433/mcp/<link>");
console.log(await write(door));
