// The tools an agent has at the MCP endpoint, as it is told them: what each takes, and what it answers.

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

/** What a tool does, as MCP hints it: read tools never reach past the app; write tools may when compute is on. */
const CLOSED = { openWorldHint: false };
const READ_ONLY = { readOnlyHint: true, ...CLOSED };
const WRITE_TOOLS = new Set(["add_thing", "edit_thing", "remove_thing"]);

/** A tool: what it takes, all of it but what is `optional`, and what it answers. */
const tool = (
  name: string,
  description: string,
  takes: object,
  answers: object,
  annotations: object,
  optional: string[] = [],
  schemaExtra: object = {},
) => ({
  name,
  description,
  inputSchema: {
    type: "object",
    properties: takes,
    required: Object.keys(takes).filter((f) => !optional.includes(f)),
    ...schemaExtra,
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
/** What a write answers: a thing that has gone has `null` for its fields. */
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

/** What names a Preview, where an agent may work in its member's. */
const TRIAL = {
  type: "string",
  description: "Private trial ID from the member's open Preview. Omit for live data.",
};

/** The tools for docs as an app has them: with `external`, a write may have compute ask other servers, and says so; with
 * `trial`, each may be used in a Preview. */
export const toolsFor = ({ external, trial }: { external: boolean; trial: boolean }) =>
  DOC_TOOLS.map((t) => {
    const open = external && WRITE_TOOLS.has(t.name);
    return {
      ...t,
      description: open
        ? `${t.description} May trigger outbound HTTP requests when changing compute sources or cells they watch.`
        : t.description,
      annotations: open ? { ...t.annotations, openWorldHint: true } : t.annotations,
      inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties, ...(trial && { trial: TRIAL }) } },
    };
  });

export const FILE_PATH = tool(
  "file_path",
  "Where to keep a file and read one, for a few minutes. PUT a file's bytes to `keep` (NAME is its name, as photo.jpg): the answer is its name as kept (`file:<sha256>.<ext>`), to write into a thing's field. GET `read` (NAME as returned by `keep`; DOC the doc that holds it).",
  {},
  { keep: string, read: string, until: string },
  READ_ONLY,
);
