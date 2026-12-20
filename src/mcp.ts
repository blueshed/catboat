// The MCP endpoint: `/mcp/:token`, an agent's way in. Named verbs over the one message a page sends.
import type { BunRequest } from "bun";

import { version } from "../package.json";
import { every } from "./attrs.ts";
import {
  both,
  type Catboat,
  orUnavailable,
  unavailableResponse,
  Unchanged,
  viewOf,
  type Who,
  type Write,
} from "./catboat.ts";
import type { Thing } from "./delta.ts";
import skill from "./door.md" with { type: "text" };
import { openKept, type Store } from "./files.ts";
import type { PatchOp } from "./patch.ts";
import { FencedError } from "./snapshot.ts";
import { RevokedError } from "./store.ts";

const MODERN = "2026-07-28";
const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const VERSIONS = [MODERN, ...LEGACY_VERSIONS];
const PROTO_META = "io.modelcontextprotocol/protocolVersion";
const SERVER_INFO_META = "io.modelcontextprotocol/serverInfo";
const CACHE_TTL_MS = 300_000;
const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_IMAGE_TOTAL_BYTES = 2 * 1024 * 1024;
const MAX_IMAGE_ATTEMPTS = 8;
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

const READ_ONLY = { readOnlyHint: true, openWorldHint: false } as const;
const CLOSED = { openWorldHint: false } as const;
const DESTRUCTIVE = { destructiveHint: true, openWorldHint: false } as const;

const thingsSchema = (fieldType: string | string[]) => ({
  type: "object",
  properties: {
    things: {
      type: "array",
      items: {
        type: "object",
        properties: { kind: { type: "string" }, key: { type: ["integer", "string"] }, fields: { type: fieldType } },
      },
    },
  },
  required: ["things"],
});
const READ_THINGS_SCHEMA = thingsSchema("object");
const WRITE_THINGS_SCHEMA = thingsSchema(["object", "null"]);

const tool = (
  name: string,
  description: string,
  properties: object,
  annotations: Record<string, boolean>,
  outputSchema: object,
) => ({
  name,
  description,
  inputSchema: { type: "object", properties, required: Object.keys(properties) },
  outputSchema,
  annotations,
});

// read_instructions alone takes what it may be given: a name from the list its first answer ends with
const READ_INSTRUCTIONS = {
  name: "read_instructions",
  description:
    "How this MCP endpoint is used, and what this app is. Read it before a first write; a name its list gives reads that reference.",
  inputSchema: {
    type: "object",
    properties: {
      name: { type: "string", description: "a name its first answer lists; leave it out for the first answer" },
    },
    required: [] as string[],
  },
  outputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  annotations: READ_ONLY,
};

const TOOLS = [
  READ_INSTRUCTIONS,
  tool("list_docs", "The docs you can read.", {}, READ_ONLY, {
    type: "object",
    properties: { docs: { type: "array", items: { type: "string" } } },
    required: ["docs"],
  }),
  tool(
    "read_doc",
    "A doc as you see it: its things, each a kind, a key and its fields.",
    { doc },
    READ_ONLY,
    READ_THINGS_SCHEMA,
  ),
  tool(
    "add_thing",
    "Add a thing to a doc. Answers what changed there.",
    { doc, kind, fields },
    CLOSED,
    WRITE_THINGS_SCHEMA,
  ),
  {
    name: "edit_thing",
    description: "Change some of a thing's fields (or apply RFC 6902 patch ops). Answers what changed there.",
    inputSchema: {
      type: "object",
      properties: { doc, kind, key, fields, patch },
      required: ["doc", "kind", "key"],
    },
    outputSchema: WRITE_THINGS_SCHEMA,
    annotations: CLOSED,
  },
  tool(
    "remove_thing",
    "Take a thing out of a doc. Answers what changed there.",
    { doc, kind, key },
    DESTRUCTIVE,
    WRITE_THINGS_SCHEMA,
  ),
];

const COMPUTE = {
  name: "compute",
  description:
    "The app's compute, as the member you work for: cells that hold a value or a formula over other cells, ~/… yours, /<member>/… what another shares with you. A verb and its args: get [path], set [path, value, { type }?], def [path, formula, { type }?] (type a media type, as application/json; shows=money; currency=EUR: read_instructions says which), rm [path], ls [path] (a path ending / lists what is under it), share [path, member or *], unshare [path, member or *], credentials [] (the names of the member's credentials, for a fetch source), check [credential's name, url] (how the address answers it: its status alone). Answers what the verb gives.",
  inputSchema: {
    type: "object",
    properties: {
      verb: { type: "string", enum: ["get", "set", "def", "rm", "ls", "share", "unshare", "credentials", "check"] },
      args: { type: "array", description: "what the verb takes, in order" },
    },
    required: ["verb", "args"],
  },
  outputSchema: { type: "object", properties: { value: {} }, required: [] as string[] },
  annotations: CLOSED,
};

const FILE = tool(
  "file_path",
  "Where to keep a file and read one, for a few minutes. PUT a file's bytes to `keep` (NAME is its name, as photo.jpg): the answer is its name as kept (`file:<sha256>.<ext>`), to write into a thing's field. GET `read` (NAME as returned by `keep`; DOC the doc that holds it).",
  {},
  READ_ONLY,
  {
    type: "object",
    properties: { keep: { type: "string" }, read: { type: "string" }, until: { type: "string" } },
    required: ["keep", "read", "until"],
  },
);

/** What a server tells every agent: words, said in `read_instructions`'s first answer; or words and references, each
 * read by its name (blank's `query`), listed there by its first `#` heading. */
export type Instructions = string | { instructions: string; named: Record<string, string> };

const heading = (text: string) => text.match(/^# (.+)$/m)?.[1];

/** Read up to `max` bytes from a stream, cancelling the reader immediately on overflow (review 057, finding 2). */
async function readBounded(stream: ReadableStream<Uint8Array>, max: number): Promise<Buffer | null> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return Buffer.concat(chunks, total);
      total += value.byteLength;
      if (total > max) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

/** Collect unique image file keys (`<sha256>.<ext>`) held in a doc's things so `read_doc` can attach image blocks
 * (bounded per image, in total bytes, and in object attempts; failures isolated per image — todo 277, review 057). */
async function imageBlocks(things: Thing[], store?: Store) {
  if (!store) return [];
  const keys = new Set<string>();
  for (const [t] of every(things)) {
    for (const v of Object.values(t.fields ?? {})) {
      if (typeof v !== "string") continue;
      const m = IMAGE_FILE.exec(v);
      if (m) keys.add(m[1]!);
    }
  }
  const blocks: { type: "image"; data: string; mimeType: string }[] = [];
  let remaining = MAX_IMAGE_TOTAL_BYTES;
  let attempts = 0;
  for (const k of keys) {
    if (remaining <= 0 || attempts >= MAX_IMAGE_ATTEMPTS) break;
    attempts++;
    try {
      const f = await openKept(store, k);
      if (!f) continue;
      const bytes = await readBounded(f.stream() as ReadableStream<Uint8Array>, Math.min(MAX_IMAGE_BYTES, remaining));
      if (!bytes) continue;
      remaining -= bytes.byteLength;
      blocks.push({ type: "image", data: bytes.toString("base64"), mimeType: Bun.file(k).type });
    } catch {
      continue;
    }
  }
  return blocks;
}

/** Lookup returning a member's active Preview copy and its refusal policy for an agent's `trial` calls. */
export type Preview = (
  agent: Who,
  id: string,
) => { t: Catboat; refuses: (name: string, doc: string) => boolean } | undefined;

/** The app's own words for an agent go after the endpoint's: first its `instructions` doc, as the member the link
 * stands for reads it (each thing's `text`, in order), so the agent is told whom it works for and what they may
 * do, not what someone might; then `instructions`, and any server references listed by their `#` heading and read by
 * name. An app that keeps files says where an agent may (`file`: `paths(s)`, of `catboat/files`), and when `store`
 * is passed, `read_doc` includes image content blocks for images held by the doc (todo 277). When `preview` is
 * passed, document tools accept an optional `trial` ID to join the member's active Preview copy. An app that serves
 * compute gives its `ask` (`catboat/compute`), and the door lists a `compute` tool, which takes no trial: a draft's page in Preview has its copy's own. */
export function mcp(
  s: Catboat,
  instructions: Instructions = "",
  file?: (me: Who, at: string, link: string) => object,
  store?: Store,
  preview?: Preview,
  compute?: (me: Who, verb: unknown, args: unknown) => Promise<unknown>,
) {
  const trial = {
    type: "string",
    description: "Private trial ID from the member's open Preview. Omit for live data.",
  };
  const docs = preview
    ? TOOLS.map((t) => ({
        ...t,
        inputSchema: { ...t.inputSchema, properties: { ...t.inputSchema.properties, trial } },
      }))
    : TOOLS;
  const tools = [...docs, ...(file ? [FILE] : []), ...(compute ? [COMPUTE] : [])];
  const { instructions: words, named } = typeof instructions === "string" ? { instructions, named: {} } : instructions;
  const references = new Map(
    Object.entries(named).map(([name, text]) => {
      const about = heading(text);
      if (!about) throw new Error(`a reference is listed by its # heading, and ${name} has none`);
      return [name, { about, text }];
    }),
  );

  function readInstructions(s: Catboat, me: Who, name: unknown) {
    if (name !== undefined && name !== null && name !== "") {
      if (typeof name !== "string") throw new Error("read_instructions takes a name as its list says it, in words");
      const found = references.get(name);
      if (!found)
        throw new Error(
          `no instructions called ${name}: read_instructions names ${[...references.keys()].join(", ") || "none"}; without a name it says how this app works`,
        );
      return found.text;
    }
    const index = [...references].map(([n, { about }]) => `- \`${n}\`: ${about}`);
    const told = [
      ...s.read(me, "instructions").map((t) => (t.fields as { text?: string } | null)?.text),
      words,
      index.length &&
        `Each of these is read by its name (\`read_instructions\` with \`{"name": "…"}\`):\n\n${index.join("\n")}`,
    ]
      .filter(Boolean)
      .join("\n\n");
    return told ? `${skill}\n## This app\n\n${told}\n` : skill;
  }

  async function call(
    s: Catboat,
    me: Who,
    name: string,
    a: Record<string, unknown>,
    at: string,
    link: string,
    refuses?: (name: string, doc: string) => boolean,
  ): Promise<unknown> {
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`no tool called ${name}`);
    // a verb takes just what its schema says, so an edit without its key is never an add
    for (const f of tool.inputSchema.required) if (a[f] == null) throw new Error(`${name} needs ${f}`);
    if (name === "read_instructions") return readInstructions(s, me, a.name);
    if (name === "list_docs") return s.list(me).filter((doc) => !refuses?.("read_doc", doc));
    if (name === "file_path") return file!(me, at, link);
    if (name === "compute") return compute!(me, a.verb, a.args);
    if (typeof a.doc !== "string") throw new Error("a doc is named in words");
    // a doc is its view's rows: one whose view answers nothing is empty, but one with no view is no doc
    if (!s.db.query(`select 1 from sqlite_master where type = 'view' and name = ?`).get(viewOf(a.doc)))
      throw new Error(`no doc called ${a.doc}: see list_docs`);
    if (name === "read_doc") return s.read(me, a.doc);
    let msg: Write;
    if (name === "edit_thing") {
      const hasFields = Object.hasOwn(a, "fields");
      const hasPatch = Object.hasOwn(a, "patch");
      if (hasFields === hasPatch) throw new Error("edit_thing needs fields or patch");
      if (hasPatch) {
        if (!Array.isArray(a.patch)) throw new Error("edit_thing patch must be an array");
      } else if (a.fields === null || typeof a.fields !== "object" || Array.isArray(a.fields)) {
        throw new Error("edit_thing fields must be an object");
      }
      msg = {
        doc: a.doc,
        kind: a.kind as string,
        key: a.key as string | number,
        ...(hasPatch ? { patch: a.patch as PatchOp[] } : { fields: a.fields as object }),
      };
    } else {
      msg = Object.fromEntries(tool.inputSchema.required.map((f) => [f, a[f]])) as unknown as Write;
    }
    // the doc is open for the length of the write, so it answers what changed in it
    const things = s.open(me, a.doc);
    try {
      return (await s.writeAsync(me, msg, undefined, () => s.who(link, true) === me))
        .filter((t) => t.who === me && t.doc === a.doc)
        .map(({ kind, key, fields }) => ({ kind, key, fields }));
    } catch (e) {
      // a write that did nothing: which nothing is said from what the doc holds for them, so an agent
      // (who can't see a page) knows what to do next
      if (!(e instanceof Unchanged)) throw e;
      const { doc, kind, key } = a as { doc: string; kind: string; key: string | number };
      if (!things.length && !s.list(me).includes(doc))
        throw new Error(`no doc called ${doc} is yours to write: see list_docs`, { cause: e });
      if (
        name === "add_thing" &&
        doc === "code" &&
        s.db.query(`select 1 from sqlite_master where type = 'view' and name = 'doc_assemblies'`).get() &&
        s.db.query(`select 1 from asks where who in (?, ?)`).get(...both(me))
      )
        throw new Error(
          "nothing was added: code is read, not written; a change to the app is an an-assembly added to assemblies",
          { cause: e },
        );
      if (name === "add_thing")
        throw new Error(`nothing was added: ${doc} takes no such ${kind} from you`, { cause: e });
      // it may stand at the top, or be held inside a thing there
      if (!every(things).some(([t]) => t.kind === kind && String(t.key) === String(key)))
        throw new Error(`there is no ${kind} ${key} in ${doc}`, { cause: e });
      if (name === "remove_thing") throw new Error(`${kind} ${key} isn't taken away through ${doc}`, { cause: e });
      throw new Error("nothing changed: it is already so, or those fields are read, not written", { cause: e });
    } finally {
      s.close(me, [a.doc]);
    }
  }

  return async function handle(req: BunRequest<"/mcp/:token">) {
    const rpc = (id: unknown, answer: object, status = 200) =>
      Response.json({ jsonrpc: "2.0", id, ...answer }, { status });
    const fail = (id: unknown, code: number, message: string, status = 200, data?: object) =>
      rpc(id, { error: { code, message, ...(data ? { data } : {}) } }, status);
    if (req.method !== "POST")
      return new Response("this door is POST alone", { status: 405, headers: { allow: "POST" } });
    if (s.unavailable()) return unavailableResponse();
    try {
      // an agent's link alone opens the door (404 when unknown because the token is part of the path, todo 277)
      const token = req.params.token;
      const me = s.who(token, true);
      if (me == null) return fail(null, -32001, "That link opens nothing.", 404);
      // where this door is, as whoever asks sees it: behind a proxy that ends TLS, the proxy says
      const here = new URL(req.url);
      const at = `${req.headers.get("x-forwarded-proto") ?? here.protocol.slice(0, -1)}://${here.host}`;
      // reject cross-origin browser calls before reading the body (review 060, finding 5)
      const origin = req.headers.get("origin");
      if (origin && origin !== at) return fail(null, -32001, "not from here", 403);
      type RpcMessage = {
        id?: unknown;
        method?: string;
        params?: {
          _meta?: Record<string, unknown>;
          protocolVersion?: string;
          name?: string;
          arguments?: Record<string, unknown>;
        };
      };
      const m = (await req.json().catch(() => null)) as RpcMessage | null;
      // asked again once the message has come: a link replaced while it was on its way opens nothing (review 039,
      // finding 4)
      if (s.who(token, true) !== me) return fail(null, -32001, "That link opens nothing.", 404);
      if (!m || typeof m !== "object" || Array.isArray(m))
        return fail(null, -32700, "one JSON-RPC message at a time", 400);
      // MCP 2026-07-28 carries the version in both MCP-Protocol-Version and params._meta (plus Mcp-Method / Mcp-Name);
      // check after parsing so HeaderMismatch (-32020) and UnsupportedProtocolVersionError (-32022) carry the request id (todo 313, review 069)
      const headerProto = req.headers.get("mcp-protocol-version");
      const metaProto = typeof m.params?._meta?.[PROTO_META] === "string" ? m.params._meta[PROTO_META] : null;
      if (headerProto && metaProto && headerProto !== metaProto)
        return fail(m.id ?? null, -32020, "HeaderMismatch: MCP-Protocol-Version differs from params._meta", 400);
      const proto = metaProto ?? headerProto;
      if (proto && !VERSIONS.includes(proto))
        return fail(m.id ?? null, -32022, "Unsupported protocol version", 400, {
          supported: VERSIONS,
          requested: proto,
        });
      if (m.id === undefined) return new Response(null, { status: 202 });
      const modern = proto === MODERN;
      const headerMethod = req.headers.get("mcp-method");
      const headerName = req.headers.get("mcp-name");
      if (modern && !headerProto) return fail(m.id, -32020, "HeaderMismatch: missing MCP-Protocol-Version header", 400);
      if (modern && !metaProto) return fail(m.id, -32602, `missing params._meta["${PROTO_META}"]`, 400);
      if (modern && !headerMethod) return fail(m.id, -32020, "HeaderMismatch: missing Mcp-Method header", 400);
      if (headerMethod && headerMethod !== m.method)
        return fail(m.id, -32020, "HeaderMismatch: Mcp-Method differs from body method", 400);
      if (modern && m.method === "tools/call" && !headerName)
        return fail(m.id, -32020, "HeaderMismatch: missing Mcp-Name header", 400);
      if (headerName && m.method === "tools/call" && headerName !== m.params?.name)
        return fail(m.id, -32020, "HeaderMismatch: Mcp-Name differs from tool name", 400);
      const instructions = `Docs, read and written by name. Your who here is ${me}. Before anything else, read_instructions: it says how this endpoint is used and what this app is, and lists what more it says, each read by read_instructions with its name.`;
      const done = (result: object) => rpc(m.id, { result });

      switch (m.method) {
        case "server/discover":
          return done({
            resultType: "complete",
            supportedVersions: VERSIONS,
            capabilities: { tools: {} },
            instructions,
            _meta: { [SERVER_INFO_META]: { name: "catboat", version } },
            ttlMs: CACHE_TTL_MS,
            cacheScope: "private",
          });
        case "initialize": {
          if (modern) break;
          const legacyProto = m.params?.protocolVersion;
          return done({
            protocolVersion: legacyProto && LEGACY_VERSIONS.includes(legacyProto) ? legacyProto : LEGACY_VERSIONS[0],
            capabilities: { tools: {} },
            serverInfo: { name: "catboat", version },
            instructions,
          });
        }
        case "ping":
          if (modern) break;
          return done({});
        case "tools/list":
          return done(
            modern ? { resultType: "complete", tools, ttlMs: CACHE_TTL_MS, cacheScope: "private" } : { tools },
          );
        case "tools/call": {
          const complete = modern ? { resultType: "complete" } : {};
          try {
            const name = m.params?.name;
            const args = m.params?.arguments ?? {};
            const tool = tools.find((t) => t.name === name);
            if (!tool) throw new Error(`no tool called ${String(name)}`);
            let target = s;
            let refuses: ((name: string, doc: string) => boolean) | undefined;
            if (args.trial !== undefined) {
              if (!preview) throw new Error("This app doesn't expose preview trials over MCP.");
              const found = preview(me, args.trial as string);
              if (!found) throw new Error("This trial ended or is unavailable. Ask the member to open Preview again.");
              const doc = typeof args.doc === "string" ? args.doc : "";
              if (!TOOLS.some((t) => t.name === tool.name) || (doc && found.refuses(tool.name, doc)))
                throw new Error("That operation is unavailable in a trial.");
              target = found.t;
              refuses = found.refuses;
            }
            const answer = await call(target, me, tool.name, args, at, token, refuses);
            const structuredContent =
              name === "read_instructions"
                ? { text: answer }
                : name === "list_docs"
                  ? { docs: answer }
                  : name === "file_path"
                    ? (answer as Record<string, unknown>)
                    : name === "compute"
                      ? { value: answer }
                      : { things: answer };
            const images =
              name === "read_doc" ? await imageBlocks(answer as Thing[], target === s ? store : undefined) : [];
            return done({
              ...complete,
              content: [
                {
                  type: "text",
                  // compute answers any value, nothing too: its text is its whole answer, `{}` for nothing
                  text:
                    name === "compute"
                      ? JSON.stringify(structuredContent)
                      : typeof answer === "string"
                        ? answer
                        : JSON.stringify(answer),
                },
                ...images,
              ],
              structuredContent,
            });
          } catch (e) {
            if (e instanceof FencedError) throw e;
            if (e instanceof RevokedError) return fail(null, -32001, "That link opens nothing.", 404);
            // a refusal changes nothing and says why, in the app's words
            return done({ ...complete, content: [{ type: "text", text: (e as Error).message }], isError: true });
          }
        }
      }
      return fail(m.id, -32601, `no method called ${String(m.method)}`, modern ? 404 : 200);
    } catch (e) {
      return orUnavailable(e);
    }
  };
}
