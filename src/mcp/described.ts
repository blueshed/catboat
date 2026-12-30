// How each tool is described to an agent (`tools/list`): what it is for, what it takes, and what it answers. What each does is
// in `tools.ts`.
import type { AgentTool } from "../core/feature.ts";

const doc = { type: "string", description: "the doc's name, as list_docs gives it" };
const kind = { type: "string", description: "the kind of thing, as read_doc shows it" };
const key = { type: ["integer", "string"], description: "the thing's key, as read_doc shows it" };
const fields = { type: "object", description: "the thing's fields" };
const patch = {
  type: "array",
  description:
    "RFC 6902 JSON Patch ops (add, remove, replace, move, copy, test; max 256 ops, depth 32, 1 MiB copy limit) applied to the thing's own stored fields (held children are { kind, key } references; edit them by their own kind and key)",
  items: {
    type: "object",
    properties: {
      op: { type: "string", enum: ["add", "remove", "replace", "move", "copy", "test"] },
      path: { type: "string", description: "RFC 6901 JSON Pointer" },
      value: { description: "required for add, replace, and test" },
      from: { type: "string", description: "RFC 6901 JSON Pointer source for move and copy" },
    },
    required: ["op", "path"],
  },
};

/** Hints to an agent, as MCP names them: whether a tool only reads, and whether it may reach past this app. */
const CLOSED = { openWorldHint: false };
const READ_ONLY = { readOnlyHint: true, ...CLOSED };

/** A tool, as MCP describes one. Everything it takes is required, but what is `optional`. */
const tool = <Name extends string>(
  name: Name,
  description: string,
  takes: Record<string, object>,
  answers: Record<string, object>,
  annotations: object,
  optional: string[] = [],
  moreSchema: object = {},
) => ({
  name,
  description,
  inputSchema: {
    type: "object",
    properties: takes,
    required: Object.keys(takes).filter((field) => !optional.includes(field)),
    ...moreSchema,
  },
  outputSchema: { type: "object", properties: answers, required: Object.keys(answers) },
  annotations,
});

const string = { type: "string" };
const thingsWith = (fields: string | string[]) => ({
  things: {
    type: "array",
    items: {
      type: "object",
      properties: { kind: string, key: { type: ["integer", "string"] }, fields: { type: fields } },
    },
  },
});
/** What a write answers. A thing that was removed has `null` for its fields. */
const CHANGED = thingsWith(["object", "null"]);

const DOC_TOOLS = [
  tool(
    "read_instructions",
    "How this MCP endpoint is used, and what this app is. Read it before a first write; a name its list gives reads that reference.",
    { name: { type: "string", description: "a name its first answer lists; leave it out for the first answer" } },
    { text: string },
    READ_ONLY,
    ["name"],
  ),
  tool("list_docs", "The docs you can read.", {}, { docs: { type: "array", items: string } }, READ_ONLY),
  tool(
    "read_doc",
    "A doc as you see it: its things, each a kind, a key and its fields.",
    { doc },
    thingsWith("object"),
    READ_ONLY,
  ),
  tool("add_thing", "Add a thing to a doc. Answers what changed there.", { doc, kind, fields }, CHANGED, CLOSED),
  tool(
    "edit_thing",
    "Change some of a thing's fields or apply RFC 6902 patch ops (pass exactly one of fields or patch). Answers what changed there.",
    { doc, kind, key, fields, patch },
    CHANGED,
    CLOSED,
    ["fields", "patch"],
    {
      oneOf: [
        { required: ["fields"], not: { required: ["patch"] } },
        { required: ["patch"], not: { required: ["fields"] } },
      ],
    },
  ),
  tool("remove_thing", "Take a thing out of a doc. Answers what changed there.", { doc, kind, key }, CHANGED, {
    destructiveHint: true,
    ...CLOSED,
  }),
];

export type Tool = ReturnType<typeof tool<string>>;
/** The tools that read and write docs, which every app has. */
export type DocToolName = (typeof DOC_TOOLS)[number]["name"];

const WRITE_TOOLS = new Set<DocToolName>(["add_thing", "edit_thing", "remove_thing"]);
const TRIAL = {
  type: "string",
  description: "Private trial ID from the member's open Preview. Omit for live data.",
};

/** The tools an app's agents have: those of docs, and those its features gave. With `trial`, a doc's tools can be used in a
 * Preview. With `openWorld`, a write may make the app call other servers, and its description says so. */
export function describeTools(given: AgentTool[], { trial, openWorld }: { trial: boolean; openWorld: boolean }) {
  const docTools = DOC_TOOLS.map((one): Tool => {
    const { inputSchema } = one;
    const described = trial
      ? { ...one, inputSchema: { ...inputSchema, properties: { ...inputSchema.properties, trial: TRIAL } } }
      : one;
    if (!openWorld || !WRITE_TOOLS.has(one.name)) return described;
    return {
      ...described,
      description: `${one.description} May trigger outbound HTTP requests when changing compute sources or cells they watch.`,
      annotations: { ...one.annotations, openWorldHint: true },
    };
  });
  return [...docTools, ...given.map((one) => tool(one.name, one.description, one.takes, one.answers, one.annotations))];
}
