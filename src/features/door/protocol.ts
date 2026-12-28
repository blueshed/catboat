// MCP itself: the versions of it that are spoken here, what each asks of a message, and what the server says about itself.
import { version } from "../../../package.json";
import type { Who } from "../../store/store.ts";

/** The version that says itself in every message, and those before it, which are agreed once, by `initialize`. */
const MODERN = "2026-07-28";
const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const VERSIONS = [MODERN, ...LEGACY];
const VERSION_IN_META = "io.modelcontextprotocol/protocolVersion";

/** What the modern version adds to an answer: that this is the whole of it; and that an agent may keep it for five minutes. */
export const WHOLE_ANSWER = { resultType: "complete" };
export const KEEP_A_WHILE = { ...WHOLE_ANSWER, ttlMs: 300_000, cacheScope: "private" };

/** A message from an agent, as JSON-RPC has it. */
export type Message = {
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
export const ERRORS = {
  NOT_JSON: -32700,
  NO_METHOD: -32601,
  BAD_PARAMS: -32602,
  HEADERS_DIFFER: -32020,
  BAD_VERSION: -32022,
  REFUSED: -32001,
};

export const isModern = (headers: Headers) => headers.get("mcp-protocol-version") === MODERN;

/** What is wrong with a message, if anything. Its version, method and tool may be in the request's headers as well as in the
 * message: they must agree, and the modern version needs them in both. */
export function faultIn(
  headers: Headers,
  message: Message,
): { code: number; message: string; data?: object } | undefined {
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
export const aboutServer = (who: Who) => ({
  ...KEEP_A_WHILE,
  supportedVersions: VERSIONS,
  ...introduction(who),
  _meta: { "io.modelcontextprotocol/serverInfo": SERVER },
});

/** The answer to `initialize`, by which an older agent does: in the version it asks for, or the newest of the older ones. */
export const initialized = (who: Who, asked: string | undefined) => ({
  protocolVersion: LEGACY.find((version) => version === asked) ?? LEGACY[0],
  ...introduction(who),
  serverInfo: SERVER,
});
