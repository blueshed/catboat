// The tools an agent has: which there are, and what each does.
//
// This is the part that does the work. It is told which agent is asking and never sees a request, so a test can use it with no
// server. A tool reads and writes docs just as a page does, through the same app, so an agent can do no more than the views and
// triggers let its member do. How each tool is described to an agent is in `described.ts`.
// A feature's own tools are given to it (`AgentTool`, `src/core/feature.ts`), and none is named here.
import { every } from "../core/attrs.ts";
import { readBounded } from "../core/bounded-body.ts";
import { fieldsOf, isUnread } from "../core/delta.ts";
import type { Agent, AgentTool } from "../core/feature.ts";
import type { Catboat } from "../core/loop.ts";
import type { Thing } from "../core/read.ts";
import { openKept, type Store, type Who } from "../core/store.ts";
import { FencedError, isPassing, logged, OutOfReach, RevokedError, Unchanged, type Write } from "../core/write.ts";
import { describeTools, type DocToolName, type Tool } from "./described.ts";
import type { AppInstructions } from "./instructions.ts";

/** A Preview that a member has open: an assembly, shown on a copy of the app before it is approved (`src/preview/preview.ts`). `t` is that
 * copy, and `refuses` says which docs a tool can't be used on there. An agent names it by its id, a tool's `trial`. */
type Trial = { t: Catboat; refuses: (name: string, doc: string) => boolean };
/** Finds the Preview an agent's member has open by this id (a tool's `trial`). */
export type Preview = (agent: Who, id: string) => Trial | undefined | Promise<Trial | undefined>;

/** What an app has, beside its docs, for its agents to use: `mcp` (`./mcp.ts`) says what each is. `tools` are its features'. */
export type Uses = {
  tools?: AgentTool[];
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
export function agentTools(
  s: Catboat,
  instructions: AppInstructions,
  { tools: given = [], store, preview, openWorld }: Uses,
) {
  const list = describeTools(given, { trial: !!preview, openWorld });
  const twice = list.find(({ name }, at) => list.findIndex((one) => one.name === name) < at);
  if (twice)
    throw new Error(`two of this app's tools are called ${twice.name}, and an agent couldn't say which it means`);
  const tried = given.find(({ takes }) => Object.hasOwn(takes, "trial"));
  if (tried) throw new Error(`${tried.name} can't take a "trial", as an agent names a Preview by that`);

  const docTools: Record<DocToolName, (call: Call) => Promise<object>> = {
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
    const feature = given.find((one) => one.name === name);
    // a feature's tool may take a null, as its schema says. Those of docs take none
    const isGiven = (field: string) => (feature ? Object.hasOwn(args, field) : args[field] != null);
    const missing = tool.inputSchema.required.find((field) => !isGiven(field));
    if (missing) throw new Error(`${tool.name} needs ${missing}`);
    if (feature) {
      const answered = await feature.use(agent, args);
      return answer(answered, answered);
    }
    try {
      return await docTools[tool.name as DocToolName]({ tool, agent, app, refuses, args });
    } catch (e) {
      // a Preview that ended while it was used has lost its copy, which says so in the database's words
      if (app !== s && !(await preview!(agent.who, args.trial as string))) throw new Error(TRIAL_ENDED, { cause: e });
      throw e;
    }
  }

  /** The Preview that a tool is to be used in. */
  async function openTrial(agent: Agent, tool: string, { trial, doc }: Record<string, unknown>): Promise<Trial> {
    if (!preview) throw new Error("This app doesn't expose preview trials over MCP.");
    const found = await preview(agent.who, trial as string);
    if (!found) throw new Error(TRIAL_ENDED);
    if (given.some((one) => one.name === tool) || (typeof doc === "string" && found.refuses(tool, doc)))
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

// An agent's write: made as a page's is, and answered with what it changed, or with why it changed nothing.

/** The write that a tool is asked for. It has only what the tool takes, so that an edit with its key left out is never taken
 * for an add, nor one with its fields left out for a removal. */
function writeAsked({ name, inputSchema }: Tool, args: Record<string, unknown>) {
  if (name === "edit_thing") {
    const isPatch = Object.hasOwn(args, "patch");
    if (Object.hasOwn(args, "fields") === isPatch) throw new Error("edit_thing needs fields or patch");
    if (isPatch && !Array.isArray(args.patch)) throw new Error("edit_thing patch must be an array");
    if (!isPatch && (args.fields === null || typeof args.fields !== "object" || Array.isArray(args.fields)))
      throw new Error("edit_thing fields must be an object");
  }
  const given = Object.keys(inputSchema.properties).filter((field) => field !== "trial" && Object.hasOwn(args, field));
  return Object.fromEntries(given.map((field) => [field, args[field]])) as unknown as Write;
}

/** Make a write for an agent, on the live app or a Preview's copy (`app`), and answer each thing it changed in that doc, or undefined
 * if it is kept and that couldn't be read. */
async function writeFor(
  { who, link }: Agent,
  { app, live }: { app: Catboat; live: Catboat },
  tool: string,
  write: Write,
) {
  const isAgent = (other: Who | null) => String(other) === String(who);
  // what a write changed is told to whoever has the doc open, so the agent has it open until it is told
  const before = await app.open(who, write.doc).catch((e: Error) => {
    if (e instanceof FencedError || e instanceof OutOfReach || isPassing(e)) throw e;
    logged(`${write.doc} couldn't be read for an agent:`, e);
    throw new Error(`${write.doc} couldn't be read, so nothing was written`, { cause: e });
  });
  try {
    // the link is checked again as the write is made, as it may have been replaced while the write waited its turn. A
    // Preview's copy can't check it, so the live app is asked first
    if (app !== live && !isAgent(await live.whoHas(link, true))) throw new RevokedError();
    const told = await app.write(who, write, undefined, app === live ? link : undefined);
    if (isUnread(told)) return;
    const changed = told.filter((change) => isAgent(change.who) && change.doc === write.doc);
    return changed.map((change) => ({ kind: change.kind, key: change.key, fields: fieldsOf(change) }));
  } catch (e) {
    if (!(e instanceof Unchanged)) throw e;
    throw new Error(await whyNothing(app, who, tool, write, before), { cause: e });
  } finally {
    app.close(who, [write.doc]);
  }
}

/** Why a write changed nothing. A person would see from the page; an agent is told, from what the doc has for it, so that it
 * knows what to do next. */
async function whyNothing(app: Catboat, who: Who, tool: string, { doc, kind, key }: Write, things: Thing[]) {
  if (!things.length && !(await app.list(who)).includes(doc))
    return `no doc called ${doc} is yours to write: see list_docs`;
  if (tool === "add_thing")
    return doc === "code" && (await app.hasAssembliesFor(who))
      ? "nothing was added: code is read, not written; a change to the app is an an-assembly added to assemblies"
      : `nothing was added: ${doc} takes no such ${kind} from you`;
  const isThere = every(things).some(([thing]) => thing.kind === kind && String(thing.key) === String(key));
  if (!isThere) return `there is no ${kind} ${key} in ${doc}`;
  return tool === "remove_thing"
    ? `${kind} ${key} isn't taken away through ${doc}`
    : "nothing changed: it is already so, or those fields are read, not written";
}

// The images in a doc, which `read_doc` answers beside the doc's things so that an agent can see them.

/** The most an agent is shown at once, as it reads every image it is sent. */
const MAX_IMAGES = 8;
const MAX_IMAGE_BYTES = 1024 * 1024;
const MAX_TOTAL_BYTES = 2 * 1024 * 1024;
const IMAGE_NAME = /^file:([0-9a-f]{64}\.(?:png|jpe?g|gif|webp|avif))$/;

/** The images that a doc's things refer to, as MCP has an image. One that is too big, or can't be read, is left out. */
async function imagesIn(things: Thing[], store: Store) {
  const values = every(things).flatMap(([thing]) => Object.values<unknown>({ ...thing.fields }));
  const keys = values.flatMap((value) => (typeof value === "string" && IMAGE_NAME.exec(value)?.[1]) || []);
  const images: { type: "image"; data: string; mimeType: string }[] = [];
  let bytesLeft = MAX_TOTAL_BYTES;
  for (const key of [...new Set(keys)].slice(0, MAX_IMAGES)) {
    const bytes = await openKept(store, key)
      .then(
        (file) =>
          file && readBounded(file.stream() as ReadableStream<Uint8Array>, Math.min(MAX_IMAGE_BYTES, bytesLeft)),
      )
      .catch(() => null);
    if (!bytes) continue;
    bytesLeft -= bytes.byteLength;
    images.push({ type: "image", data: bytes.toString("base64"), mimeType: Bun.file(key).type });
  }
  return images;
}
