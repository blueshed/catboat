// The tools an agent has: which there are, and what each does.
//
// This is the part that does the work. It is told which agent is asking and never sees a request, so a test can use it with no
// server. A tool reads and writes docs just as a page does, through the same app, so an agent can do no more than the views and
// triggers let its member do. How each tool is described to an agent is in `described.ts`.
import type { Catboat } from "../../../runtime/loop.ts";
import type { Store, Who } from "../../../store/store.ts";
import type { AppInstructions } from "../instructions.ts";
import { describeTools, type Tool, type ToolName } from "./described.ts";
import { imagesIn } from "./images.ts";
import { writeAsked, writeFor } from "./write.ts";

/** An agent: the member it works for, its link, and the address it knows this server by. */
export type Agent = { who: Who; link: string; origin: string };

/** A Preview that a member has open: an assembly, shown on a copy of the app before it is approved (`src/building/preview.ts`). `t` is that
 * copy, and `refuses` says which docs a tool can't be used on there. An agent names it by its id, a tool's `trial`. */
type Trial = { t: Catboat; refuses: (name: string, doc: string) => boolean };
/** Finds the Preview an agent's member has open by this id (a tool's `trial`). */
export type Preview = (agent: Who, id: string) => Trial | undefined | Promise<Trial | undefined>;

/** What an app has, beside its docs, for its agents to use: `mcp` (`../mcp.ts`) says what each is. */
type Uses = {
  file?: (who: Who, origin: string, link: string) => object | Promise<object>;
  store?: Store;
  preview?: Preview;
  openWorld: boolean;
};

/** One use of a tool: by whom, on which app (the live one, or a Preview's copy), and with what. */
type Call = { tool: Tool; agent: Agent; app: Catboat; refuses: Trial["refuses"]; args: Record<string, unknown> };

const TRIAL_ENDED = "This trial ended or is unavailable. Ask the member to open Preview again.";

/** An app's tools, as `agentTools` makes them. */
export type AgentTools = ReturnType<typeof agentTools>;

/** The tools of the app `s`. */
export function agentTools(s: Catboat, instructions: AppInstructions, { file, store, preview, openWorld }: Uses) {
  const list = describeTools({ files: !!file, trial: !!preview, openWorld });

  const run: Record<ToolName, (call: Call) => Promise<object>> = {
    async read_instructions({ app, agent, args }) {
      const text = await instructions.read(app, agent.who, args.name);
      return answer(text, { text });
    },

    async list_docs({ app, agent, refuses }) {
      const docs = (await app.list(agent.who)).filter((doc) => !refuses("read_doc", doc));
      return answer(docs, { docs });
    },

    async read_doc({ app, agent, args }) {
      const things = await app.read(agent.who, await docNamed(app, args.doc));
      // a Preview has no files of its own, and shows none
      const images = store && app === s ? await imagesIn(things, store) : [];
      return answer(things, { things }, images);
    },

    add_thing: write,
    edit_thing: write,
    remove_thing: write,

    async file_path({ agent }) {
      const addresses = await file!(agent.who, agent.origin, agent.link);
      return answer(addresses, addresses);
    },
  };

  async function write({ tool, app, agent, args }: Call) {
    await docNamed(app, args.doc);
    const things = await writeFor(agent, { app, live: s }, tool.name, writeAsked(tool, args));
    const said =
      things ?? `it was written, and needn't be again, but ${String(args.doc)} couldn't be read to say what changed`;
    return answer(said, { things: things ?? [] });
  }

  /** Use a tool, and answer as MCP has it. Whatever stops it is thrown, in words for the agent. */
  async function use(agent: Agent, name: string | undefined, args: Record<string, unknown>) {
    const tool = list.find((one) => one.name === name);
    if (!tool) throw new Error(`no tool called ${name}`);
    const { t: app, refuses } =
      args.trial === undefined ? { t: s, refuses: () => false } : await openTrial(agent, tool.name, args);
    const missing = tool.inputSchema.required.find((field) => args[field] == null);
    if (missing) throw new Error(`${tool.name} needs ${missing}`);
    try {
      return await run[tool.name]({ tool, agent, app, refuses, args });
    } catch (e) {
      // a Preview that ended while it was used has lost its copy, which says so in the database's words
      if (app !== s && !(await preview!(agent.who, args.trial as string))) throw new Error(TRIAL_ENDED, { cause: e });
      throw e;
    }
  }

  /** The Preview that a tool is to be used in. */
  async function openTrial(agent: Agent, tool: ToolName, { trial, doc }: Record<string, unknown>): Promise<Trial> {
    if (!preview) throw new Error("This app doesn't expose preview trials over MCP.");
    const found = await preview(agent.who, trial as string);
    if (!found) throw new Error(TRIAL_ENDED);
    if (tool === "file_path" || (typeof doc === "string" && found.refuses(tool, doc)))
      throw new Error("That operation is unavailable in a trial.");
    return found;
  }

  return { list, use };
}

/** A tool's answer: as text, which every agent can read, and as the data its `outputSchema` describes. */
const answer = (said: string | object, structuredContent: object, images: object[] = []) => ({
  content: [{ type: "text", text: typeof said === "string" ? said : JSON.stringify(said) }, ...images],
  structuredContent,
});

/** The doc an agent names. One that is empty is still a doc; one that no view makes is not, and the agent is told so. */
async function docNamed(app: Catboat, doc: unknown) {
  if (typeof doc !== "string") throw new Error("a doc is named in words");
  if (!(await app.hasView(doc))) throw new Error(`no doc called ${doc}: see list_docs`);
  return doc;
}
