// The MCP endpoint: `/mcp/:token`, an agent's way in. Named verbs over the one message a page sends, each request
// answered by itself: nothing is kept between them.
import type { BunRequest } from "bun";

import { version } from "../../../package.json";
import { type Catboat, secure, Unchanged, type Who, type Write } from "../../runtime/catboat.ts";
import { every } from "../../runtime/page/attrs.ts";
import { whileUp } from "../../runtime/routes.ts";
import { pair, type Thing } from "../../runtime/tell/compare.ts";
import { FencedError } from "../../store/fenced.ts";
import { RevokedError } from "../../store/store.ts";
import compute from "../compute/compute.md" with { type: "text" };
import type { Store } from "../files/files.ts";
import skill from "./door.md" with { type: "text" };
import { imagesIn } from "./images.ts";
import { CACHED, COMPLETE, faultIn, LEGACY, type Message, MODERN, VERSIONS } from "./message.ts";
import { DOC_TOOLS, FILE_PATH, WRITE_TOOLS } from "./tools.ts";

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

/** A member's Preview: its copy of the app, and what is not done there. */
type Trial = { t: Catboat; refuses: (name: string, doc: string) => boolean };
/** The Preview that an agent's member has open by this id (a tool's `trial`), if they have. */
export type Preview = (agent: Who, id: string) => Trial | undefined | Promise<Trial | undefined>;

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
