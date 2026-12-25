// `bun run blank:in <door> <folder> [says]`: a folder written in through a door, as one assembly (carry.ts).
// `bun run blank:lists <door>`: Lists, from its app in code, as one assembly (lists.ts).
// `bun run blank:out <store> <folder>`: what is live in a SQLite store taken out to a folder, if none of it came with a
// migration (carry.ts).

const [command, ...args] = process.argv.slice(2);

/** Say what is next, once an assembly is written through `door`. */
const written = (door: string) =>
  console.log(`It is written. See it with Preview, and approve it, at ${new URL("/", door).href}`);

if (command === "in") {
  const [door, folder, says] = args;
  if (!door || !folder) throw new Error("say the door and the folder: bun run blank:in http://…/mcp/<link> <folder>");
  await (await import("./carry.ts")).write(door, folder, says);
  written(door);
} else if (command === "lists") {
  const [door] = args;
  if (!door) throw new Error("say the door: bun run blank:lists http://…/mcp/<link>");
  await (await import("./lists.ts")).write(door);
  written(door);
} else if (command === "out") {
  const [store, folder] = args;
  if (!store || !folder) throw new Error("say the store and the folder: bun run blank:out blank.sqlite <folder>");
  console.log((await (await import("./carry.ts")).out(store, folder)).join("\n"));
} else throw new Error("say in, lists or out: bun run blank:in, blank:lists or blank:out");
