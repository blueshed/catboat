// The MCP endpoint, over HTTP: the route `/mcp/:token`, by which an agent uses the app. Each message is answered on its own,
// and nothing is remembered between them.
//
// The route checks the agent's link and the message, passes the call to the app's tools (`tools/tools.ts`), and turns the
// answer into a response. MCP itself, its versions and what each asks of a message, is in `protocol.ts`. What an agent is told
// about the app is in `instructions.ts`.
import type { BunRequest } from "bun";

import { type Catboat } from "../../runtime/loop.ts";
import { secure, whileUp } from "../../runtime/routes.ts";
import { finish } from "../../runtime/socket/under-way.ts";
import { type Store, type Who } from "../../store/store.ts";
import { FencedError, isPassing, RevokedError } from "../../store/write.ts";
import { appInstructions, type Instructions } from "./instructions.ts";
import {
  aboutServer,
  ERRORS,
  faultIn,
  initialized,
  isModern,
  KEEP_A_WHILE,
  type Message,
  WHOLE_ANSWER,
} from "./protocol.ts";
import { type Agent, agentTools, type Preview } from "./tools/tools.ts";

export { type Briefing, briefing, type Instructions } from "./instructions.ts";
export type { Preview } from "./tools/tools.ts";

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
