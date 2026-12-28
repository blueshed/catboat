// The agent's door, in UML: what each part is and which asks which (`classes`), and what is asked, in order, as an agent
// changes a thing (`edit`). Both are drawn from what is said here (`bun run uml`), and `tests/core/uml/door.test.ts` fails where
// the code does otherwise. A part's name is its name in the code. Each part's calls are its type's, every one, or `bun check`
// fails.
import type { AppInstructions } from "../../src/features/door/instructions.ts";
import type { AgentTools } from "../../src/features/door/tools/tools.ts";
import type { Catboat } from "../../src/runtime/loop.ts";
import type { Store } from "../../src/store/store.ts";
import { type Classes, drawClasses, drawSequence, type Sequence } from "./draw.ts";

export const classes = {
  size: [1000, 480],
  parts: {
    mcp: {
      in: "src/features/door/mcp.ts",
      is: "the route",
      at: [380, 20, 240],
      has: { "/mcp/:token": "POST" },
    },
    AgentTools: {
      in: "src/features/door/tools/tools.ts",
      is: "the resource",
      at: [380, 180, 240],
      has: { list: ": Tool[]", use: "(agent, tool, args)" } satisfies Record<keyof AgentTools, string>,
    },
    Catboat: {
      in: "src/runtime/loop.ts",
      is: "the docs, and who asks",
      at: [380, 365, 240],
      has: { read: "(who, doc)", write: "(who, write)", whoHas: "(link)" } satisfies Partial<
        Record<keyof Catboat, string>
      >,
    },
    AppInstructions: {
      in: "src/features/door/instructions.ts",
      is: "what an agent is told",
      at: [20, 180, 200],
      has: { read: "(app, who, name)" } satisfies Record<keyof AppInstructions, string>,
    },
    Store: {
      in: "src/store/store.ts",
      is: "a folder, or a bucket",
      at: [790, 180, 190],
      has: { file: "(name)" } satisfies Record<keyof Store, string>,
    },
  },
  asks: [
    { from: "mcp", to: "AgentTools", calls: ["use"], by: [500, 87, 500, 180] },
    { from: "mcp", to: "Catboat", calls: ["whoHas", "unavailable"], by: [620, 50, 760, 50, 760, 405, 620, 405] },
    {
      from: "AgentTools",
      to: "Catboat",
      calls: ["list", "hasView", "read", "open", "write", "close", "whoHas", "hasAssembliesFor"],
      by: [500, 264, 500, 365],
    },
    { from: "AgentTools", to: "AppInstructions", calls: ["read"], by: [380, 215, 220, 215] },
    { from: "AgentTools", to: "Store", calls: ["file"], by: [620, 215, 790, 215] },
    { from: "AppInstructions", to: "Catboat", calls: ["read", "hasAssembliesFor"], by: [120, 247, 120, 405, 380, 405] },
  ],
} satisfies Classes;

/** An agent changes a thing. `when` parts what follows if its link still stands as the write is made from what does if it was
 * replaced meanwhile. */
export const edit = {
  who: ["Agent", "mcp", "AgentTools", "Catboat"],
  first: [
    ["Agent", "mcp", "edit_thing"],
    ["mcp", "Catboat", "unavailable"],
    ["mcp", "Catboat", "whoHas"],
    ["mcp", "Catboat", "whoHas"],
    ["mcp", "AgentTools", "use"],
    ["AgentTools", "Catboat", "hasView"],
    ["AgentTools", "Catboat", "open"],
    ["AgentTools", "Catboat", "write"],
  ],
  when: {
    "its link still stands": [
      ["AgentTools", "Catboat", "read"],
      ["AgentTools", "Catboat", "close"],
      ["mcp", "Agent", "200"],
    ],
    "it was replaced meanwhile": [
      ["AgentTools", "Catboat", "close"],
      ["mcp", "Agent", "404"],
    ],
  },
} satisfies Sequence;

/** Each picture, by its file here: `bun run uml` writes them. */
export const pictures = {
  "door-classes.svg": drawClasses("The parts of the agent's door, and which asks which", classes),
  "door-edit.svg": drawSequence("An agent changes a thing", edit),
};
