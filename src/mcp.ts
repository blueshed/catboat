// The MCP endpoint: `/mcp/:token`, an agent's way in. Named verbs over the one message a page sends, each request
// answered by itself: nothing is kept between them.
import type { BunRequest } from "bun";

import { version } from "../package.json";
import { every } from "./attrs.ts";
import { type Catboat, secure, Unchanged, type Who, type Write } from "./catboat.ts";
import compute from "./compute.md" with { type: "text" };
import { pair, type Thing } from "./delta.ts";
import skill from "./door.md" with { type: "text" };
import { openKept, readBounded, type Store } from "./files.ts";
import { whileUp } from "./page-routes.ts";
import { FencedError } from "./snapshot/fenced.ts";
import { RevokedError } from "./store.ts";

/** The version whose every request says it, and those before it, which say it once, in `initialize`. */
const MODERN = "2026-07-28";
const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const VERSIONS = [MODERN, ...LEGACY];
const PROTO_META = "io.modelcontextprotocol/protocolVersion";
/** What `MODERN` says of an answer that is the whole of it, and of one an agent may keep a while. */
const COMPLETE = { resultType: "complete" };
const CACHED = { ...COMPLETE, ttlMs: 300_000, cacheScope: "private" };

/** The images `read_doc` shows: how large each may be, and all of them, and how many are looked for. */
const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_IMAGE_TOTAL_BYTES = 2 * 1024 * 1024;
const MAX_IMAGES = 8;
const IMAGE_FILE = /^file:([0-9a-f]{64}\.(?:png|jpe?g|gif|webp|avif))$/;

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

const FILE_PATH = tool(
  "file_path",
  "Where to keep a file and read one, for a few minutes. PUT a file's bytes to `keep` (NAME is its name, as photo.jpg): the answer is its name as kept (`file:<sha256>.<ext>`), to write into a thing's field. GET `read` (NAME as returned by `keep`; DOC the doc that holds it).",
  {},
  { keep: string, read: string, until: string },
  READ_ONLY,
);

/** What a server tells every agent: words, said in `read_instructions`'s first answer; or words and references, each
 * read by its name (blank's `query`), listed there by its first `#` heading. */
export type Instructions = string | { instructions: string; named: Record<string, string> };

/** What an app says it tells its agents: nothing of its own (`true`), words, or a function that gives them, told whether
 * the app keeps compute. */
export type Briefing = true | Instructions | ((compute: boolean) => Instructions);

/** What an app tells its agents, with how a member's compute is used where it keeps any. */
export function briefing(told: Briefing, keeps: boolean): Instructions {
  const words = told === true ? "" : typeof told === "function" ? told(keeps) : told;
  if (!keeps) return words;
  const { instructions, named } = typeof words === "string" ? { instructions: words, named: {} } : words;
  return { instructions, named: { ...named, compute } };
}

/** The images a doc's things hold, for an agent to see with the doc: those that can be read, within bounds. */
async function imagesIn(things: Thing[], store: Store) {
  const keys = new Set<string>();
  for (const [t] of every(things))
    for (const v of Object.values(t.fields ?? {})) {
      const key = typeof v === "string" && IMAGE_FILE.exec(v)?.[1];
      if (key) keys.add(key);
    }
  const images: { type: "image"; data: string; mimeType: string }[] = [];
  let left = MAX_IMAGE_TOTAL_BYTES;
  for (const key of [...keys].slice(0, MAX_IMAGES)) {
    const bytes = await openKept(store, key)
      .then((file) => file && readBounded(file.stream() as ReadableStream<Uint8Array>, Math.min(MAX_IMAGE_BYTES, left)))
      .catch(() => null);
    if (!bytes) continue;
    left -= bytes.byteLength;
    images.push({ type: "image", data: bytes.toString("base64"), mimeType: Bun.file(key).type });
  }
  return images;
}

/** A member's Preview: its copy of the app, and what is not done there. */
type Trial = { t: Catboat; refuses: (name: string, doc: string) => boolean };
/** The Preview that an agent's member has open by this id (a tool's `trial`), if they have. */
export type Preview = (agent: Who, id: string) => Trial | undefined | Promise<Trial | undefined>;

/** A message, as JSON-RPC has it. */
type Message = {
  id?: unknown;
  method?: string;
  params?: {
    _meta?: Record<string, unknown>;
    protocolVersion?: string;
    name?: string;
    arguments?: Record<string, unknown>;
  };
};

/** What is wrong with the version, method and tool a request says, in its headers and in its message: `MODERN` wants each
 * in both. */
function faultIn(headers: Headers, m: Message): { code: number; message: string; data?: object } | undefined {
  const mismatch = (message: string) => ({ code: -32020, message: `HeaderMismatch: ${message}` });
  const version = headers.get("mcp-protocol-version");
  const inMeta = m.params?._meta?.[PROTO_META] as string | undefined;
  if (version && inMeta && version !== inMeta) return mismatch("MCP-Protocol-Version differs from params._meta");
  const requested = inMeta ?? version;
  if (requested && !VERSIONS.includes(requested))
    return { code: -32022, message: "Unsupported protocol version", data: { supported: VERSIONS, requested } };
  if (m.id === undefined) return;
  const method = headers.get("mcp-method");
  const name = m.method === "tools/call" ? headers.get("mcp-name") : undefined;
  if (requested === MODERN) {
    if (!version) return mismatch("missing MCP-Protocol-Version header");
    if (!inMeta) return { code: -32602, message: `missing params._meta["${PROTO_META}"]` };
    if (!method) return mismatch("missing Mcp-Method header");
    if (name === null) return mismatch("missing Mcp-Name header");
  }
  if (method && method !== m.method) return mismatch("Mcp-Method differs from body method");
  if (name && name !== m.params?.name) return mismatch("Mcp-Name differs from tool name");
}

/** Why a write did nothing, from what the doc holds for the agent, who can't see a page: so they know what to do next. */
async function whyNothing(on: Catboat, me: Who, name: string, { doc, kind, key }: Write, things: Thing[]) {
  if (!things.length && !(await on.listAsync(me)).includes(doc))
    return `no doc called ${doc} is yours to write: see list_docs`;
  if (name === "add_thing")
    return doc === "code" && (await on.hasAssembliesForAsync(me))
      ? "nothing was added: code is read, not written; a change to the app is an an-assembly added to assemblies"
      : `nothing was added: ${doc} takes no such ${kind} from you`;
  // it may stand at the top, or be held inside a thing there
  if (!every(things).some(([t]) => t.kind === kind && String(t.key) === String(key)))
    return `there is no ${kind} ${key} in ${doc}`;
  return name === "remove_thing"
    ? `${kind} ${key} isn't taken away through ${doc}`
    : "nothing changed: it is already so, or those fields are read, not written";
}

/** The route of the MCP endpoint. The app's own words for an agent go after the endpoint's: first its `instructions` doc,
 * as the member the link stands for reads it (each thing's `text`, in order), so the agent is told whom it works for and
 * what they may do, not what someone might; then `instructions`. An app that keeps files says where an agent may (`file`:
 * `paths(s)`, of `catboat/files`), and by `store` the images a doc holds are shown with it. By `preview` an agent may
 * work in its member's Preview, which each tool names as `trial`. */
export function mcp(
  s: Catboat,
  instructions: Instructions = "",
  file?: (me: Who, at: string, link: string) => object | Promise<object>,
  store?: Store,
  preview?: Preview,
  openWorld?: boolean,
) {
  const { instructions: words, named } = typeof instructions === "string" ? { instructions, named: {} } : instructions;
  const external = openWorld ?? "compute" in named;
  const trial = {
    type: "string",
    description: "Private trial ID from the member's open Preview. Omit for live data.",
  };
  const docTools = DOC_TOOLS.map((t) => {
    const open = external && WRITE_TOOLS.has(t.name);
    return {
      ...t,
      description: open
        ? `${t.description} May trigger outbound HTTP requests when changing compute sources or cells they watch.`
        : t.description,
      annotations: open ? { ...t.annotations, openWorldHint: true } : t.annotations,
      inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties, ...(preview && { trial }) } },
    };
  });
  const tools = file ? [...docTools, FILE_PATH] : docTools;
  const references = new Map(
    Object.entries(named).map(([name, text]) => {
      const about = /^# (.+)$/m.exec(text)?.[1];
      if (!about) throw new Error(`a reference is listed by its # heading, and ${name} has none`);
      return [name, { about, text }];
    }),
  );

  async function readInstructions(on: Catboat, me: Who, name: unknown) {
    // some agents say what they leave out, as null or ""
    if (name != null && name !== "") {
      if (typeof name !== "string") throw new Error("read_instructions takes a name as its list says it, in words");
      const found = references.get(name);
      if (found) return found.text;
      throw new Error(
        `no instructions called ${name}: read_instructions names ${[...references.keys()].join(", ") || "none"}; without a name it says how this app works`,
      );
    }
    const index = [...references].map(([n, { about }]) => `- \`${n}\`: ${about}`);
    const wordsOf = (await on.hasAssembliesForAsync(me))
      ? (await on.readAsync(me, "code"))
          .filter((t) => t.kind === "a-word")
          .map((t) => (t.fields as { code?: string } | null)?.code?.trim())
      : [];
    const told = [
      ...(await on.readAsync(me, "instructions")).map((t) => (t.fields as { text?: string } | null)?.text),
      ...wordsOf,
      words,
      index.length &&
        `Each of these is read by its name (\`read_instructions\` with \`{"name": "…"}\`):\n\n${index.join("\n")}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    // what begins with a heading of its own needs none put before it
    return told ? `${skill}\n${told.startsWith("## ") ? "" : "## This app\n\n"}${told}\n` : skill;
  }

  /** Write, and answer what changed in the doc, which is open to the agent for as long. The link is asked for again as the
   * write is made, of the live app: a write that waited may come after the link was replaced. */
  async function write(on: Catboat, me: Who, link: string, name: string, msg: Write) {
    const isMe = (who: Who | null) => String(who) === String(me);
    const things = await on.openAsync(me, msg.doc);
    try {
      // a Preview's copy is written in a transaction of its own, which can't ask the live app: it is asked before
      if (on !== s && !isMe(await s.whoAsync(link, true))) throw new RevokedError();
      const told = (await on.writeAsync(me, msg, undefined, on === s ? link : undefined)).filter(
        (t) => isMe(t.who) && t.doc === msg.doc,
      );
      // a page puts some of a thing's fields where it has the rest; an agent has none, so it is answered the thing whole
      const now = told.some((t) => t.some) ? every(await on.readAsync(me, msg.doc)) : [];
      const whole = new Map(now.map(([t]) => [pair(t.kind, t.key), t.fields]));
      return told.map(({ kind, key, fields, some }) => ({
        kind,
        key,
        fields: some ? (whole.get(pair(kind, key)) ?? null) : fields,
      }));
    } catch (e) {
      throw e instanceof Unchanged ? new Error(await whyNothing(on, me, name, msg, things), { cause: e }) : e;
    } finally {
      on.close(me, [msg.doc]);
    }
  }

  /** What a tool answers: in words, and as its schema has it. */
  async function use(me: Who, link: string, at: string, name: string | undefined, a: Record<string, unknown>) {
    const said = (answer: unknown, structuredContent: object, images: object[] = []) => ({
      content: [{ type: "text", text: typeof answer === "string" ? answer : JSON.stringify(answer) }, ...images],
      structuredContent,
    });
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`no tool called ${name}`);
    let on = s;
    let refuses: Trial["refuses"] = () => false;
    if (a.trial !== undefined) {
      if (!preview) throw new Error("This app doesn't expose preview trials over MCP.");
      const found = await preview(me, a.trial as string);
      if (!found) throw new Error("This trial ended or is unavailable. Ask the member to open Preview again.");
      ({ t: on, refuses } = found);
      if (tool === FILE_PATH || (typeof a.doc === "string" && refuses(tool.name, a.doc)))
        throw new Error("That operation is unavailable in a trial.");
    }
    const { properties, required } = tool.inputSchema;
    const missing = required.find((f) => a[f] == null);
    if (missing) throw new Error(`${tool.name} needs ${missing}`);

    if (tool === FILE_PATH) {
      const paths = await file!(me, at, link);
      return said(paths, paths);
    }
    if (tool.name === "read_instructions") {
      const text = await readInstructions(on, me, a.name);
      return said(text, { text });
    }
    if (tool.name === "list_docs") {
      const docs = (await on.listAsync(me)).filter((d) => !refuses("read_doc", d));
      return said(docs, { docs });
    }
    if (typeof a.doc !== "string") throw new Error("a doc is named in words");
    // a doc is its view's rows: one whose view answers nothing is empty, but one with no view is no doc
    if (!(await on.hasViewAsync(a.doc))) throw new Error(`no doc called ${a.doc}: see list_docs`);
    if (tool.name === "read_doc") {
      const things = await on.readAsync(me, a.doc);
      return said(things, { things }, store && on === s ? await imagesIn(things, store) : []);
    }
    if (tool.name === "edit_thing") {
      const isPatch = Object.hasOwn(a, "patch");
      if (Object.hasOwn(a, "fields") === isPatch) throw new Error("edit_thing needs fields or patch");
      if (isPatch && !Array.isArray(a.patch)) throw new Error("edit_thing patch must be an array");
      // a write with no fields takes a thing away
      if (!isPatch && (a.fields === null || typeof a.fields !== "object" || Array.isArray(a.fields)))
        throw new Error("edit_thing fields must be an object");
    }
    // just what its schema says, so an edit without its key is never an add
    const msg = Object.fromEntries(
      Object.keys(properties).flatMap((f) => (f !== "trial" && Object.hasOwn(a, f) ? [[f, a[f]]] : [])),
    ) as unknown as Write;
    const things = await write(on, me, link, tool.name, msg);
    return said(things, { things });
  }

  async function answer(req: BunRequest<"/mcp/:token">) {
    const rpc = (id: unknown, answer: object, status = 200) =>
      Response.json({ jsonrpc: "2.0", id, ...answer }, { status });
    const fail = (id: unknown, code: number, message: string, status: number) =>
      rpc(id, { error: { code, message } }, status);
    const shut = () => fail(null, -32001, "That link opens nothing.", 404);

    const token = req.params.token;
    const me = await s.whoAsync(token, true);
    if (me == null) return shut();
    // where this door is, as whoever asks sees it: a page of another site isn't let in
    const at = `${secure(req) ? "https" : "http"}://${new URL(req.url).host}`;
    const origin = req.headers.get("origin");
    if (origin && origin !== at) return fail(null, -32001, "not from here", 403);
    const m = (await req.json().catch(() => null)) as Message | null;
    // asked again once the message has come: a link replaced while it was on its way opens nothing
    if (String(await s.whoAsync(token, true)) !== String(me)) return shut();
    if (!m || typeof m !== "object" || Array.isArray(m))
      return fail(null, -32700, "one JSON-RPC message at a time", 400);
    const fault = faultIn(req.headers, m);
    if (fault) return rpc(m.id ?? null, { error: fault }, 400);
    if (m.id === undefined) return new Response(null, { status: 202 });

    const modern = req.headers.get("mcp-protocol-version") === MODERN;
    const done = (result: object) => rpc(m.id, { result });
    const about = {
      capabilities: { tools: {} },
      instructions: `Docs, read and written by name. Your who here is ${me}. Before anything else, read_instructions: it says how this endpoint is used and what this app is, and lists what more it says, each read by read_instructions with its name.`,
    };
    const serverInfo = { name: "catboat", version };
    if (m.method === "server/discover") {
      const _meta = { "io.modelcontextprotocol/serverInfo": serverInfo };
      return done({ ...CACHED, supportedVersions: VERSIONS, ...about, _meta });
    }
    if (m.method === "initialize" && !modern) {
      const protocolVersion = LEGACY.find((v) => v === m.params?.protocolVersion) ?? LEGACY[0];
      return done({ protocolVersion, ...about, serverInfo });
    }
    if (m.method === "ping" && !modern) return done({});
    if (m.method === "tools/list") return done({ ...(modern && CACHED), tools });
    if (m.method === "tools/call") {
      const complete = modern && COMPLETE;
      try {
        return done({ ...complete, ...(await use(me, token, at, m.params?.name, m.params?.arguments ?? {})) });
      } catch (e) {
        if (e instanceof FencedError) throw e;
        if (e instanceof RevokedError) return shut();
        // a refusal changes nothing and says why, in the app's words
        return done({ ...complete, content: [{ type: "text", text: (e as Error).message }], isError: true });
      }
    }
    return fail(m.id, -32601, `no method called ${m.method}`, modern ? 404 : 200);
  }

  return whileUp(s, async (req: BunRequest<"/mcp/:token">) =>
    req.method === "POST"
      ? answer(req)
      : new Response("this door is POST alone", { status: 405, headers: { allow: "POST" } }),
  );
}
