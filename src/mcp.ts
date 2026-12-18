// The MCP endpoint: `/mcp/:token`, an agent's way in. Named verbs over the one message a page sends.
import type { BunRequest } from "bun";

import { version } from "../package.json";
import { every } from "./attrs.ts";
import { type Catboat, Unchanged, viewOf, type Who } from "./catboat.ts";
import skill from "./door.md" with { type: "text" };

const VERSIONS = ["2025-06-18", "2025-03-26", "2024-11-05"];

const doc = { type: "string", description: "the doc's name, as list_docs gives it" };
const kind = { type: "string", description: "the kind of thing, as read_doc shows it" };
const key = { type: ["integer", "string"], description: "the thing's key, as read_doc shows it" };
const fields = { type: "object", description: "the thing's fields" };
const tool = (name: string, description: string, properties: object) => ({
  name,
  description,
  inputSchema: { type: "object", properties, required: Object.keys(properties) },
});
// read_instructions alone takes what it may be given: a name from the list its first answer ends with
const READ_INSTRUCTIONS = {
  name: "read_instructions",
  description:
    "How this MCP endpoint is used, and what this app is. Read it before a first write; a name its list gives reads that reference.",
  inputSchema: {
    type: "object",
    properties: { name: { type: "string", description: "a name read_instructions lists, as query" } },
    required: [] as string[],
  },
};
const TOOLS = [
  READ_INSTRUCTIONS,
  tool("list_docs", "The docs you can read.", {}),
  tool("read_doc", "A doc as you see it: its things, each a kind, a key and its fields.", { doc }),
  tool("add_thing", "Add a thing to a doc. Answers what changed there.", { doc, kind, fields }),
  tool("edit_thing", "Change some of a thing's fields. Answers what changed there.", { doc, kind, key, fields }),
  tool("remove_thing", "Take a thing out of a doc. Answers what changed there.", { doc, kind, key }),
];

const FILE = tool(
  "file_path",
  "Where to keep a file and read one, for a few minutes. PUT a file's bytes to `keep` (NAME is its name, as photo.jpg): the answer is its name as kept (`file:<sha256>.<ext>`), to write into a thing's field. GET `read` (NAME as returned by `keep`; DOC the doc that holds it).",
  {},
);

/** What a server tells every agent: words, said in `read_instructions`'s first answer; or words and references, each
 * read by its name (blank's `query`), listed there by its first `#` heading. */
export type Instructions = string | { instructions: string; named: Record<string, string> };

const heading = (text: string) => text.match(/^# (.+)$/m)?.[1];

/** The app's own words for an agent go after the endpoint's: first its `instructions` doc, as the member the link
 * stands for reads it (each thing's `text`, in order), so the agent is told whom it works for and what they may
 * do, not what someone might; then `instructions`, and any server references listed by their `#` heading and read by
 * name. An app that keeps files says where an agent may (`file`: `paths(s)`, of `catboat/files`), and the endpoint
 * has one more tool. */
export function mcp(s: Catboat, instructions: Instructions = "", file?: (me: Who, at: string, link: string) => object) {
  const tools = file ? [...TOOLS, FILE] : TOOLS;
  const { instructions: words, named } = typeof instructions === "string" ? { instructions, named: {} } : instructions;
  const references = new Map(
    Object.entries(named).map(([name, text]) => {
      const about = heading(text);
      if (!about) throw new Error(`a reference is listed by its # heading, and ${name} has none`);
      return [name, { about, text }];
    }),
  );

  function readInstructions(me: Who, name: unknown) {
    if (name !== undefined) {
      if (typeof name !== "string" || !name)
        throw new Error("read_instructions takes a name as its list says it, in words");
      const found = references.get(name);
      if (!found)
        throw new Error(
          `no instructions called ${name}: read_instructions names ${[...references.keys()].join(", ") || "none"}`,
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

  function call(me: Who, name: string, a: Record<string, any>, at: string, link: string): unknown {
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`no tool called ${name}`);
    // a verb takes just what its schema says, so an edit without its key is never an add
    for (const f of tool.inputSchema.required) if (a[f] == null) throw new Error(`${name} needs ${f}`);
    if (name === "read_instructions") return readInstructions(me, a.name);
    if (name === "list_docs") return s.list(me);
    if (name === "file_path") return file!(me, at, link);
    if (typeof a.doc !== "string") throw new Error("a doc is named in words");
    // a doc is its view's rows: one whose view answers nothing is empty, but one with no view is no doc
    if (!s.db.query(`select 1 from sqlite_master where type = 'view' and name = ?`).get(viewOf(a.doc)))
      throw new Error(`no doc called ${a.doc}: see list_docs`);
    if (name === "read_doc") return s.read(me, a.doc);
    // the doc is open for the length of the write, so it answers what changed in it
    const things = s.open(me, a.doc);
    try {
      return s
        .write(me, Object.fromEntries(tool.inputSchema.required.map((f) => [f, a[f]])) as any)
        .filter((t) => t.who === me && t.doc === a.doc)
        .map(({ kind, key, fields }) => ({ kind, key, fields }));
    } catch (e) {
      // a write that did nothing: which nothing is said from what the doc holds for them, so an agent
      // (who can't see a page) knows what to do next
      if (!(e instanceof Unchanged)) throw e;
      const { doc, kind, key } = a;
      if (!things.length && !s.list(me).includes(doc))
        throw new Error(`no doc called ${doc} is yours to write: see list_docs`);
      if (name === "add_thing") throw new Error(`nothing was added: ${doc} takes no such ${kind} from you`);
      // it may stand at the top, or be held inside a thing there
      if (!every(things).some(([t]) => t.kind === kind && String(t.key) === String(key)))
        throw new Error(`there is no ${kind} ${key} in ${doc}`);
      if (name === "remove_thing") throw new Error(`${kind} ${key} isn't taken away through ${doc}`);
      throw new Error("nothing changed: it is already so, or those fields are read, not written");
    } finally {
      s.close(me, [a.doc]);
    }
  }

  return async function handle(req: BunRequest<"/mcp/:token">) {
    const rpc = (id: unknown, answer: object, status = 200) =>
      Response.json({ jsonrpc: "2.0", id, ...answer }, { status });
    const fail = (id: unknown, code: number, message: string, status = 200) =>
      rpc(id, { error: { code, message } }, status);
    if (req.method !== "POST")
      return new Response("this door is POST alone", { status: 405, headers: { allow: "POST" } });
    // an agent's link alone opens the door: a person's own is for their page
    const token = req.params.token;
    const me = s.who(token, true);
    if (me == null) return fail(null, -32001, "That link opens nothing.", 401);
    const m = await req.json().catch(() => null);
    // asked again once the message has come: a link replaced while it was on its way opens nothing (review 039,
    // finding 4)
    if (s.who(token, true) !== me) return fail(null, -32001, "That link opens nothing.", 401);
    if (!m || typeof m !== "object" || Array.isArray(m))
      return fail(null, -32700, "one JSON-RPC message at a time", 400);
    if (m.id === undefined) return new Response(null, { status: 202 });
    const done = (result: object) => rpc(m.id, { result });

    switch (m.method) {
      case "initialize":
        return done({
          protocolVersion: VERSIONS.includes(m.params?.protocolVersion) ? m.params.protocolVersion : VERSIONS[0],
          capabilities: { tools: {} },
          serverInfo: { name: "catboat", version },
          instructions: `Docs, read and written by name. Your who here is ${me}. Before anything else, read_instructions: it says how this endpoint is used and what this app is, and lists what more it says, each read by read_instructions with its name.`,
        });
      case "ping":
        return done({});
      case "tools/list":
        return done({ tools });
      case "tools/call":
        try {
          // where this door is, as whoever asks sees it: behind a proxy that ends TLS, the proxy says
          const here = new URL(req.url);
          const at = `${req.headers.get("x-forwarded-proto") ?? here.protocol.slice(0, -1)}://${here.host}`;
          const answer = call(me, m.params?.name, m.params?.arguments ?? {}, at, token);
          return done({
            content: [{ type: "text", text: typeof answer === "string" ? answer : JSON.stringify(answer) }],
          });
        } catch (e) {
          // a refusal changes nothing and says why, in the app's words
          return done({ content: [{ type: "text", text: (e as Error).message }], isError: true });
        }
    }
    return fail(m.id, -32601, `no method called ${m.method}`);
  };
}
