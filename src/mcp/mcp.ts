// The door of an app that is put together by hand: `mcp`. `app()` has its own from `feature.ts`, and both are `endpoint.ts`'s.
import type { Catboat } from "../core/loop.ts";
import type { Store, Who } from "../core/store.ts";
import { filePath } from "../files/tool.ts";
import { endpoint } from "./endpoint.ts";
import type { Instructions } from "./instructions.ts";
import type { Preview } from "./tools.ts";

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
  return endpoint(s, instructions, { tools: file ? [filePath(file)] : [], store, preview, openWorld });
}
