// A message to the MCP endpoint, the versions of MCP it may be said in, and what is wrong with one.

/** The version whose every request says it, and those before it, which say it once, in `initialize`. */
export const MODERN = "2026-07-28";
export const LEGACY = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
export const VERSIONS = [MODERN, ...LEGACY];
const PROTO_META = "io.modelcontextprotocol/protocolVersion";
/** What `MODERN` says of an answer that is the whole of it, and of one an agent may keep a while. */
export const COMPLETE = { resultType: "complete" };
export const CACHED = { ...COMPLETE, ttlMs: 300_000, cacheScope: "private" };

/** A message, as JSON-RPC has it. */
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

/** What is wrong with the version, method and tool a request says, in its headers and in its message: `MODERN` wants each
 * in both. */
export function faultIn(headers: Headers, m: Message): { code: number; message: string; data?: object } | undefined {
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
