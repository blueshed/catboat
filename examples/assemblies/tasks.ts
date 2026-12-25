// Tasks, as one assembly on a blank page that has lists: little projects kept to be done again, shared by
// whoever is in, each a wall of bricks. One thing is kept of order: a step waits on another. Next and while are how a
// step is added, from the one selected: next waits on it, a course down; while waits on what it waits on, a lane beside
// it. A step can be made to wait on one more (a join). A step is ready once what it waits on is done, and is done in any
// order.
//
// Lists and tasks share the column; the open list or task stands beside it, or, with nothing open, the wall
// of every task and how far it has got. Its SQL is its own (`tasks.sql`, `tasks.migration.sql`), each doc a view of
// its own; its script puts its column and places beside lists' page (`home-page.js`), once that has run; and what an
// agent is told of lists (`instructions.sql`) is given its words.
import { type Assembly, live, mergeInstructions, propose } from "./as-code.ts";
import { read } from "./carry.ts";

const folder = new URL("tasks", import.meta.url).pathname;

/** The assembly, its code as its folder has it (`tasks/`), and its words put beside what an agent is told now. */
export async function tasks(said: string): Promise<Assembly> {
  return {
    says: "Tasks beside lists, each a wall of steps: select a step and add next of it, or while it; a step can wait on one more. What is ready is done in any order, and a wall shows how far each task has got.",
    code: {
      ...(await read(folder)),
      "instructions.sql": mergeInstructions(said, "tasks", (await Bun.file(`${folder}/tasks.md`).text()).trim()),
    },
  };
}

/** Write tasks in, as an agent would, through the door of an agent's link. Answers what the door says. */
export async function write(door: string) {
  const code = await live(door);
  if (!code["lists.sql"] || !code["home-page.js"])
    throw new Error("there are no lists to put tasks beside: write lists first (bun run blank:lists <door>)");
  return propose(door, await tasks(code["instructions.sql"] ?? ""));
}
