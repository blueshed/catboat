// The MCP endpoint, over HTTP: the route `/mcp/:token`, by which an agent uses the app. Each message is answered on its own,
// and nothing is remembered between them.
//
// The route checks the agent's link and the message, passes the call to the app's tools (`tools.ts`), and turns the
// answer into a response. MCP itself, its versions and what each asks of a message, is at the end. What an agent is told
// about the app is in `instructions.ts`.
import type { BunRequest } from "bun";

import { version } from "../../package.json";
import type { Catboat } from "../core/loop.ts";
import { secure, whileUp } from "../core/routes.ts";
import { finish } from "../core/socket.ts";
import type { Store, Who } from "../core/store.ts";
import { FencedError, isPassing, RevokedError } from "../core/write.ts";
import { appInstructions, type Instructions } from "./instructions.ts";
import { type Agent, agentTools, type Preview } from "./tools.ts";

export { type Briefing, briefing, type Instructions } from "./instructions.ts";
export type { Preview } from "./tools.ts";

/** The route `/mcp/:token`. The token is an agent's link, and the agent may do what the member it works for lets it.
 *
 * - `instructions`: what the app tells its agents, after what every agent is told and the app's own `instructions` doc.
 * - `file`: where an agent keeps and reads files (`paths(s)`, of `catboat/files`), in an app that has them.
 * - `store`: where those files are, so that `read_doc` can show an agent the images in a doc.
 * - `preview`: finds the Preview a member has open, so that their agent can work in it.
 * - `openWorld`: whether a write may make the app call other servers (default: where the app keeps compute). */
export function mcp(
  s: Catboat,
  instructions: Instructions = "",
  file?: (me: Who, at: string, link: string) => object | Promise<object>,
  store?: Store,
  preview?: Preview,
  openWorld?: boolean,
) {
  const { instructions: words, named } = typeof instructions === "string" ? { instructions, named: {} } : instructions;
  const tools = agentTools(s, appInstructions(words, named), {
    file,
    store,
    preview,
    openWorld: openWorld ?? "compute" in named,
  });

  async function answer(req: BunRequest<"/mcp/:token">) {
    const link = req.params.token;
    const who = await s.whoHas(link, true);
    if (who == null) return noLink();
    const origin = `${secure(req) ? "https" : "http"}://${new URL(req.url).host}`;
    // a page of another site can't use an agent's link
    if (![null, "", origin].includes(req.headers.get("origin")))
      return failed(null, ERRORS.REFUSED, "not from here", 403);

    const message = (await req.json().catch(() => null)) as Message | null;
    // the link may have been replaced while the message was arriving
    if (String(await s.whoHas(link, true)) !== String(who)) return noLink();
    if (!message || typeof message !== "object" || Array.isArray(message))
      return failed(null, ERRORS.NOT_JSON, "one JSON-RPC message at a time", 400);
    const fault = faultIn(req.headers, message);
    if (fault) return reply(message.id ?? null, { error: fault }, 400);
    // with no id it is a notification, which has no answer
    if (message.id === undefined) return new Response(null, { status: 202 });
    return finish(s.store, () => answerMessage(message, { who, link, origin }, isModern(req.headers)));
  }

  async function answerMessage({ id, method, params }: Message, agent: Agent, modern: boolean) {
    const result = (its: object) => reply(id, { result: its });
    if (method === "server/discover") return result(aboutServer(agent.who));
    if (method === "tools/list") return result({ ...(modern && KEEP_A_WHILE), tools: tools.list });
    if (method === "tools/call") {
      try {
        const answered = await tools.use(agent, params?.name, params?.arguments ?? {});
        return result({ ...(modern && WHOLE_ANSWER), ...answered });
      } catch (e) {
        // a write that failed so is refused in words, not here: it may have been kept, and isn't to be sent again unread
        if (e instanceof FencedError || isPassing(e)) throw e;
        if (e instanceof RevokedError) return noLink();
        // the app refused, and changed nothing. The agent is told why in the app's own words
        const content = [{ type: "text", text: (e as Error).message }];
        return result({ ...(modern && WHOLE_ANSWER), content, isError: true });
      }
    }
    if (!modern && method === "initialize") return result(initialized(agent.who, params?.protocolVersion));
    if (!modern && method === "ping") return result({});
    return failed(id, ERRORS.NO_METHOD, `no method called ${method}`, modern ? 404 : 200);
  }

  return whileUp(s, async (req: BunRequest<"/mcp/:token">) =>
    req.method === "POST"
      ? answer(req)
      : new Response("this door is POST alone", { status: 405, headers: { allow: "POST" } }),
  );
}

/** A JSON-RPC answer: a `result`, or an `error`. */
const reply = (id: unknown, answer: { result: object } | { error: object }, status = 200) =>
  Response.json({ jsonrpc: "2.0", id, ...answer }, { status });
const failed = (id: unknown, code: number, message: string, status: number) =>
  reply(id, { error: { code, message } }, status);
const noLink = () => failed(null, ERRORS.REFUSED, "That link opens nothing.", 404);

// MCP itself: the versions of it that are spoken here, what each asks of a message, and what the server says about itself.

/** The version that says itself in every message, and those before it, which are agreed once, by `initialize`. */
const MODERN = "2026-07-28";
const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const VERSIONS = [MODERN, ...LEGACY];
const VERSION_IN_META = "io.modelcontextprotocol/protocolVersion";

/** What the modern version adds to an answer: that this is the whole of it; and that an agent may keep it for five minutes. */
const WHOLE_ANSWER = { resultType: "complete" };
const KEEP_A_WHILE = { ...WHOLE_ANSWER, ttlMs: 300_000, cacheScope: "private" };

/** A message from an agent, as JSON-RPC has it. */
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

/** The error codes used here: JSON-RPC's own, and MCP's for headers that don't agree and a version it hasn't. `REFUSED` is for a link that
 * opens nothing, or a request from another site. */
const ERRORS = {
  NOT_JSON: -32700,
  NO_METHOD: -32601,
  BAD_PARAMS: -32602,
  HEADERS_DIFFER: -32020,
  BAD_VERSION: -32022,
  REFUSED: -32001,
};

const isModern = (headers: Headers) => headers.get("mcp-protocol-version") === MODERN;

/** What is wrong with a message, if anything. Its version, method and tool may be in the request's headers as well as in the
 * message: they must agree, and the modern version needs them in both. */
function faultIn(headers: Headers, message: Message): { code: number; message: string; data?: object } | undefined {
  const mismatch = (what: string) => ({ code: ERRORS.HEADERS_DIFFER, message: `HeaderMismatch: ${what}` });

  const versionInHeader = headers.get("mcp-protocol-version");
  const versionInMessage = message.params?._meta?.[VERSION_IN_META] as string | undefined;
  if (versionInHeader && versionInMessage && versionInHeader !== versionInMessage)
    return mismatch("MCP-Protocol-Version differs from params._meta");
  const requested = versionInMessage ?? versionInHeader;
  if (requested && !VERSIONS.includes(requested))
    return {
      code: ERRORS.BAD_VERSION,
      message: "Unsupported protocol version",
      data: { supported: VERSIONS, requested },
    };
  if (message.id === undefined) return;

  const method = headers.get("mcp-method");
  const callsTool = message.method === "tools/call";
  const tool = callsTool ? headers.get("mcp-name") : null;
  if (requested === MODERN) {
    if (!versionInHeader) return mismatch("missing MCP-Protocol-Version header");
    if (!versionInMessage) return { code: ERRORS.BAD_PARAMS, message: `missing params._meta["${VERSION_IN_META}"]` };
    if (!method) return mismatch("missing Mcp-Method header");
    if (callsTool && tool === null) return mismatch("missing Mcp-Name header");
  }
  if (method && method !== message.method) return mismatch("Mcp-Method differs from body method");
  if (tool && tool !== message.params?.name) return mismatch("Mcp-Name differs from tool name");
}

const SERVER = { name: "catboat", version };
const introduction = (who: Who) => ({
  capabilities: { tools: {} },
  instructions: `Docs, read and written by name. Your who here is ${who}. Before anything else, read_instructions: it says how this endpoint is used and what this app is, and lists what more it says, each read by read_instructions with its name.`,
});

/** The answer to `server/discover`, by which a modern agent learns what is here. */
const aboutServer = (who: Who) => ({
  ...KEEP_A_WHILE,
  supportedVersions: VERSIONS,
  ...introduction(who),
  _meta: { "io.modelcontextprotocol/serverInfo": SERVER },
});

/** The answer to `initialize`, by which an older agent does: in the version it asks for, or the newest of the older ones. */
const initialized = (who: Who, asked: string | undefined) => ({
  protocolVersion: LEGACY.find((version) => version === asked) ?? LEGACY[0],
  ...introduction(who),
  serverInfo: SERVER,
});
