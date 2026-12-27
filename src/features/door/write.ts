// An agent's write: made as a page's is, and answered with what it changed, or with why it did nothing.
import type { Catboat } from "../../runtime/loop.ts";
import { every } from "../../runtime/page/attrs.ts";
import { pair, type Thing } from "../../runtime/read/json.ts";
import type { Who } from "../../store/store.ts";
import { RevokedError, Unchanged, type Write } from "../../store/write.ts";

/** Why a write did nothing, from what the doc holds for the agent, who can't see a page: so they know what to do next. */
async function whyNothing(on: Catboat, me: Who, name: string, { doc, kind, key }: Write, things: Thing[]) {
  if (!things.length && !(await on.listAsync(me)).includes(doc))
    return `no doc called ${doc} is yours to write: see list_docs`;
  if (name === "add_thing")
    return doc === "code" && (await on.hasAssembliesForAsync(me))
      ? "nothing was added: code is read, not written; a change to the app is an an-assembly added to assemblies"
      : `nothing was added: ${doc} takes no such ${kind} from you`;
  // it may stand at the top, or be held inside a thing there
  if (!every(things).some(([t]) => t.kind === kind && String(t.key) === String(key)))
    return `there is no ${kind} ${key} in ${doc}`;
  return name === "remove_thing"
    ? `${kind} ${key} isn't taken away through ${doc}`
    : "nothing changed: it is already so, or those fields are read, not written";
}

/** The write a tool asks for: just what its schema says (`takes`), so an edit without its key is never an add. */
export function writeOf(name: string, takes: object, asked: Record<string, unknown>) {
  if (name === "edit_thing") {
    const isPatch = Object.hasOwn(asked, "patch");
    if (Object.hasOwn(asked, "fields") === isPatch) throw new Error("edit_thing needs fields or patch");
    if (isPatch && !Array.isArray(asked.patch)) throw new Error("edit_thing patch must be an array");
    // a write with no fields takes a thing away
    if (!isPatch && (asked.fields === null || typeof asked.fields !== "object" || Array.isArray(asked.fields)))
      throw new Error("edit_thing fields must be an object");
  }
  const its = Object.keys(takes).filter((field) => field !== "trial" && Object.hasOwn(asked, field));
  return Object.fromEntries(its.map((field) => [field, asked[field]])) as unknown as Write;
}

/** Write, and answer what changed in the doc, which is open to the agent for as long. The link is asked for again as the
 * write is made, of the live app: a write that waited may come after the link was replaced. */
export async function write(
  { on, live }: { on: Catboat; live: Catboat },
  me: Who,
  link: string,
  name: string,
  msg: Write,
) {
  const isMe = (who: Who | null) => String(who) === String(me);
  const things = await on.openAsync(me, msg.doc);
  try {
    // a Preview's copy is written in a transaction of its own, which can't ask the live app: it is asked before
    if (on !== live && !isMe(await live.whoAsync(link, true))) throw new RevokedError();
    const told = (await on.writeAsync(me, msg, undefined, on === live ? link : undefined)).filter(
      (t) => isMe(t.who) && t.doc === msg.doc,
    );
    // a page puts some of a thing's fields where it has the rest; an agent has none, so it is answered the thing whole
    const now = told.some((t) => t.some) ? every(await on.readAsync(me, msg.doc)) : [];
    const whole = new Map(now.map(([t]) => [pair(t.kind, t.key), t.fields]));
    return told.map(({ kind, key, fields, some }) => ({
      kind,
      key,
      fields: some ? (whole.get(pair(kind, key)) ?? null) : fields,
    }));
  } catch (e) {
    throw e instanceof Unchanged ? new Error(await whyNothing(on, me, name, msg, things), { cause: e }) : e;
  } finally {
    on.close(me, [msg.doc]);
  }
}
