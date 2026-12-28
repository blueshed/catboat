// Every UML picture here, by its file: `bun run uml` writes them.
import { pictures as door } from "./door.ts";
import { pictures as files } from "./files.ts";

export const pictures = { ...door, ...files };
