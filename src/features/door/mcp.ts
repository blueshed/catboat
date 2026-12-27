// The MCP endpoint: `/mcp/:token`, an agent's way in. Named verbs over the one message a page sends, each request
// answered by itself: nothing is kept between them.
import type { BunRequest } from "bun";

import { version } from "../../../package.json";
import { type Catboat } from "../../runtime/loop.ts";
import { secure, whileUp } from "../../runtime/routes.ts";
import { type Who } from "../../store/store.ts";
import { FencedError, RevokedError } from "../../store/write.ts";
import type { Store } from "../files/files.ts";
import { imagesIn } from "./images.ts";
import { type Instructions, reading } from "./instructions.ts";
import { CACHED, COMPLETE, faultIn, LEGACY, type Message, MODERN, VERSIONS } from "./message.ts";
import { FILE_PATH, toolsFor } from "./tools.ts";
import { write, writeOf } from "./write.ts";

export { type Briefing, briefing, type Instructions } from "./instructions.ts";

/** A member's Preview: its copy of the app, and what is not done there. */
type Trial = { t: Catboat; refuses: (name: string, doc: string) => boolean };
/** The Preview that an agent's member has open by this id (a tool's `trial`), if they have. */
export type Preview = (agent: Who, id: string) => Trial | undefined | Promise<Trial | undefined>;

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
  const docTools = toolsFor({ external, trial: !!preview });
  const tools = file ? [...docTools, FILE_PATH] : docTools;
  const read = reading(words, named);

  /** The Preview a tool is used in (`trial`), where it may be. */
  async function joined(
    me: Who,
    tool: (typeof tools)[number],
    { trial, doc }: Record<string, unknown>,
  ): Promise<Trial> {
    if (!preview) throw new Error("This app doesn't expose preview trials over MCP.");
    const found = await preview(me, trial as string);
    if (!found) throw new Error("This trial ended or is unavailable. Ask the member to open Preview again.");
    if (tool === FILE_PATH || (typeof doc === "string" && found.refuses(tool.name, doc)))
      throw new Error("That operation is unavailable in a trial.");
    return found;
  }

  /** What a tool answers: in words, and as its schema has it. */
  async function use(me: Who, link: string, at: string, name: string | undefined, a: Record<string, unknown>) {
    const said = (answer: unknown, structuredContent: object, images: object[] = []) => ({
      content: [{ type: "text", text: typeof answer === "string" ? answer : JSON.stringify(answer) }, ...images],
      structuredContent,
    });
    const tool = tools.find((t) => t.name === name);
    if (!tool) throw new Error(`no tool called ${name}`);
    const { t: on, refuses } = a.trial === undefined ? { t: s, refuses: () => false } : await joined(me, tool, a);
    const { properties, required } = tool.inputSchema;
    const missing = required.find((f) => a[f] == null);
    if (missing) throw new Error(`${tool.name} needs ${missing}`);

    if (tool === FILE_PATH) {
      const paths = await file!(me, at, link);
      return said(paths, paths);
    }
    if (tool.name === "read_instructions") {
      const text = await read(on, me, a.name);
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
    const msg = writeOf(tool.name, properties, a);
    const things = await write({ on, live: s }, me, link, tool.name, msg);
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
