// An agent's write: made as a page's is, and answered with what it changed, or with why it changed nothing.
import type { Catboat } from "../../../runtime/loop.ts";
import { every } from "../../../runtime/page/attrs.ts";
import type { Thing } from "../../../runtime/read/json.ts";
import { fieldsOf, isUnread } from "../../../runtime/tell/open-doc.ts";
import type { Who } from "../../../store/store.ts";
import {
  FencedError,
  isPassing,
  logged,
  OutOfReach,
  RevokedError,
  Unchanged,
  type Write,
} from "../../../store/write.ts";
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

/** Make a write for an agent, on the live app or a Preview's copy (`app`), and answer each thing it changed in that doc, or undefined
 * if it is kept and that couldn't be read. */
export async function writeFor(
  { who, link }: Agent,
  { app, live }: { app: Catboat; live: Catboat },
  tool: ToolName,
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
