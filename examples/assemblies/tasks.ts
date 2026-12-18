// Tasks, as one assembly on a blank page that has lists: little projects kept to be done again, shared by
// whoever is in, each a wall of bricks (Peter's wall, as Can You? and medwyn's thinking had it). One thing is
// kept of order: a step waits on another. Next and while are how a step is added, from the one selected:
// next waits on it, a course down; while waits on what it waits on, a lane beside it. A step can be made to
// wait on one more (a join). A step is ready once what it waits on is done, and is done in any order.
//
// Lists and tasks share the column; the open list or task stands beside it, or, with nothing open, the wall
// of every task and how far it has got. Its SQL is its own (`tasks.sql`, `tasks.migration.sql`), each doc a view of
// its own; its script puts its column and places beside lists' page (`home-page.js`), once that has run; and what an
// agent is told of lists (`instructions.sql`) is given its words.
import { instructions, words } from "./as-code.ts";

/** Tasks' own code, as the store keeps it, each in its file (`tasks/`): its tables migration (and, for a store
 * from before the wall, a migration moving `step`), its views and triggers, its look, its page's script, its web
 * components, and its words for an agent. */
const own = async (name: string) => (await Bun.file(new URL(`tasks/${name}`, import.meta.url)).text()).trimEnd();
const [TABLES, SQL, MOVED, CSS, PAGE, A_TASK, THE_TASK, A_STEP, WHEN, MD] = await Promise.all(
  [
    "tasks.migration.sql",
    "tasks.sql",
    "wall.migration.sql",
    "tasks.css",
    "tasks.js",
    "a-task.js",
    "the-task.js",
    "a-step.js",
    "when.js",
    "tasks.md",
  ].map(own),
);

/** What lists' page held of tasks when tasks were put in its html (a store from before, `forward.ts`): its name over
 * lists, and the tasks under them, and where the open task and the wall stood after it. Taken out: tasks' own
 * script puts them in now. */
const LISTS = `<h2>Lists</h2>`;
const TASKS = `<h2>Tasks</h2>
      <catboat-doc id="tasks" doc="tasks"></catboat-doc>
      <input id="new-task" placeholder="New task" aria-label="New task" />`;
export const apart = (html: string) => {
  const at = html.indexOf(`\n    <main id="task" hidden>`);
  return (at >= 0 ? html.slice(0, at) : html)
    .replace(`<nav>\n      ${LISTS}`, "<nav>")
    .replace(`  ${TASKS}\n    </nav>`, "</nav>");
};

/** The assembly, from what an agent is told of lists, as it is everyone's now; and, where tasks were kept before the
 * wall (tasks.sql), each step moved onto it. */
export function tasks(said: string, before?: string) {
  return {
    says: "Tasks beside lists, each a wall of steps: select a step and add next of it, or while it; a step can wait on one more. What is ready is done in any order, and a wall shows how far each task has got.",
    code: {
      "tasks.migration.sql": TABLES!,
      ...(before?.includes("create table if not exists step (") ? { "wall.migration.sql": MOVED! } : {}),
      "tasks.sql": SQL!,
      "instructions.sql": instructions([...words(said).filter(([name]) => name !== "tasks"), ["tasks", MD!]]),
      "tasks.css": CSS!,
      "tasks.js": PAGE!,
      "when.js": WHEN!,
      "a-task.js": A_TASK!,
      "the-task.js": THE_TASK!,
      "a-step.js": A_STEP!,
    },
  };
}

/** Write tasks in, as an agent would, through the door of an agent's link. Answers what the door says. */
export async function write(door: string) {
  const call = async (name: string, args: object) => {
    const res = await fetch(door, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  };
  const code = JSON.parse(await call("read_doc", { doc: "code" })) as { key: string; fields: { code?: string } }[];
  const [lists, home, said, before] = ["lists.sql", "home-page.js", "instructions.sql", "tasks.sql"].map(
    (id) => code.find((v) => v.key === id)?.fields.code,
  );
  if (!lists || !home)
    throw new Error("there are no lists to put tasks beside: write lists first (bun run blank:lists <door>)");
  return call("add_thing", { doc: "assemblies", kind: "an-assembly", fields: tasks(said ?? "", before) });
}
