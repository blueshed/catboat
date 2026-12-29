// An agent's write: made as a page's is, and answered with what it changed, or with why it changed nothing.
import type { Catboat } from "../../../runtime/loop.ts";
import { every } from "../../../runtime/page/attrs.ts";
import { pair, type Thing } from "../../../runtime/read/json.ts";
import type { Told } from "../../../runtime/tell/compare.ts";
import type { Who } from "../../../store/store.ts";
import { RevokedError, Unchanged, type Write } from "../../../store/write.ts";
import type { Tool, ToolName } from "./described.ts";
import type { Agent } from "./tools.ts";

/** The write that a tool is asked for. It has only what the tool takes, so that an edit with its key left out is never taken
 * for an add, nor one with its fields left out for a removal. */
export function writeAsked({ name, inputSchema }: Tool, args: Record<string, unknown>) {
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

/** Make a write for an agent, on the live app or a Preview's copy (`app`), and answer each thing it changed in that doc. */
export async function writeFor(
  { who, link }: Agent,
  { app, live }: { app: Catboat; live: Catboat },
  tool: ToolName,
  write: Write,
) {
  const isAgent = (other: Who | null) => String(other) === String(who);
  // what a write changed is told to whoever has the doc open, so the agent has it open until it is told
  const before = await app.open(who, write.doc);
  try {
    // the link is checked again as the write is made, as it may have been replaced while the write waited its turn. A
    // Preview's copy can't check it, so the live app is asked first
    if (app !== live && !isAgent(await live.whoHas(link, true))) throw new RevokedError();
    const told = await app.write(who, write, undefined, app === live ? link : undefined);
    const changed = told.filter((change) => isAgent(change.who) && change.doc === write.doc);
    return await inFull(app, who, write.doc, changed);
  } catch (e) {
    if (!(e instanceof Unchanged)) throw e;
    throw new Error(await whyNothing(app, who, tool, write, before), { cause: e });
  } finally {
    app.close(who, [write.doc]);
  }
}

/** The things a write changed, each with all its fields. A page is sent only some of them where it has the rest (`some`), and
 * an agent has none. */
async function inFull(app: Catboat, who: Who, doc: string, changed: Told[]) {
  // it is kept by now, so if the doc can't be read, the agent is told what is known and not that its write failed
  const things = changed.some((change) => change.some) ? await app.read(who, doc).catch(() => undefined) : [];
  if (!things) return changed.map(({ kind, key, fields }) => ({ kind, key, fields }));
  const now = every(things);
  const fieldsOf = new Map(now.map(([thing]) => [pair(thing.kind, thing.key), thing.fields]));
  return changed.map(({ kind, key, fields, some }) => {
    if (!some) return { kind, key, fields };
    // the doc is read after the write, so where somebody has changed the same fields since, what this write made of them is said
    const now = fieldsOf.get(pair(kind, key));
    const isGone = ([name, value]: [string, unknown]) => value === null && now && !Object.hasOwn(now, name);
    return {
      kind,
      key,
      fields: Object.fromEntries(Object.entries({ ...now, ...fields }).filter((its) => !isGone(its))),
    };
  });
}

/** Why a write changed nothing. A person would see from the page; an agent is told, from what the doc has for it, so that it
 * knows what to do next. */
async function whyNothing(app: Catboat, who: Who, tool: ToolName, { doc, kind, key }: Write, things: Thing[]) {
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
