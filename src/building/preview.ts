// A person's Preview of an assembly, on either database: a copy of the store with the assembly made live on it, which their
// page reads and writes in place of the app. Nothing done there reaches the app. How a copy is made and thrown away is each
// database's own (`PreviewStore`).
//
// A page has one Preview at a time. It ends when the page goes or shuts it, when another draft or assembly is previewed,
// when another assembly is approved, or when its time is up.
//
// The words for what is done with an assembly before it is approved:
//
//   trial      the server runs its SQL on a copy, by itself, as soon as it is written (`trial/`). `tested` is what that said
//   Preview    a person opens the page with it, and uses it. A message for one has `try`, the assembly's key; and an agent joins
//              it by its id, which people are shown as the trial ID
//   draft      which writing of the assembly this is, from 1
//   version    how many assemblies have been approved. `against` is the version this one was written on, and `seen` the one a
//              person last previewed it on
import { needsToSetUp } from "../features/compute/needs/preview-needs.ts";
import { type Catboat } from "../runtime/loop.ts";
import { type Told } from "../runtime/tell/compare.ts";
import { type Socket } from "../runtime/who/auth.ts";
import type { Rows } from "../store/in-write.ts";
import type { Who } from "../store/store.ts";
import { logged, No, type Write } from "../store/write.ts";
import { FAILS } from "./trial/trial-report.ts";

/** How long a Preview stays open, in minutes. */
export const PREVIEW_MINUTES = 24 * 60;

/** What a Preview shows: a draft of an assembly, on a version of the app. */
type Shown = { assembly: Who; draft: number; version: number };

/** A Preview that is open. */
export type Preview = Shown & {
  /** What an agent joins it by. */
  id: string;
  /** What its frame reads modules and files by. */
  pass: string;
  /** The app, on its copy of the store. */
  app: Catboat;
  expiresAt: number;
};

/** The one who asks for a Preview, and how what changes in it is told to their page. */
export type PreviewAsked = Shown & {
  id: string;
  ws: Socket;
  me: Who;
  tell: (change: Told) => void;
  /** Whether the page still has this Preview open. */
  isHeld: () => boolean;
};

/** What each database does for Previews. */
export type PreviewStore<P extends Preview> = {
  /** Reads the app's store, never a copy. */
  rows: Rows;
  make: (asked: PreviewAsked) => Promise<P>;
  /** Throw a Preview's copy away. */
  drop: (preview: P) => void;
  hasTimeLeft: (preview: P, ws: Socket) => Promise<boolean>;
  /** Record that a member saw what a Preview shows. */
  recordSeen: (preview: P, me: Who) => Promise<unknown>;
  isServerUp: () => boolean;
};

const IS_STILL_SO = `from catboat_assembly where id = $1 and draft = $2 and approved is null
  and (select coalesce(max(version), 0) from catboat_assembly) = $3`;
const shownIn = ({ assembly, draft, version }: Shown) => [Number(assembly), draft, version] as const;

/** Whether an assembly still waits as a Preview shows it, on the version of the app it shows. If not, nothing opens by the
 * Preview's pass or its id. */
export async function isStillSo(rows: Rows, shown: Shown): Promise<boolean> {
  return (await rows(`select 1 ${IS_STILL_SO}`, ...shownIn(shown))).length > 0;
}

/** Record that a member saw a draft, on a version of the app, if both are still so. Approving an assembly that was written on
 * an older version, or edited, asks for this first. */
export const recordSeen = (rows: Rows, shown: Shown, me: Who) =>
  rows(
    `insert into catboat_assembly_seen (assembly, member, draft, version)
     select id, cast($4 as integer), draft, cast($3 as integer) ${IS_STILL_SO}
     on conflict (assembly, member) do update set draft = excluded.draft, version = excluded.version`,
    ...shownIn(shown),
    Number(me),
  );

/** Whether an agent may join someone's Preview: only their own agent, and only while its link is good. */
export async function mayJoin(rows: Rows, agent: Who, holder: Who): Promise<boolean> {
  const [asks] = await rows<{ member: Who }>(`select member from asks where who = $1 and agent <> 0`, String(agent));
  return asks != null && String(asks.member) === String(holder);
}

/** Whether a Preview refuses a tool on a doc, for its page and for an agent that joins it: the assemblies aren't in it, and the
 * members can only be read. */
export function isRefusedInPreview(tool: string, doc: unknown) {
  const name = typeof doc === "string" ? doc.split("/")[0] : "";
  return name === "assemblies" || (name === "members" && tool !== "read_doc");
}

class PreviewExpired extends No {
  constructor() {
    super("This preview ended. Preview again from live to open a fresh copy: what you did here goes.");
  }
}

/** The Previews that this server's pages have open. */
export function createPreviews<P extends Preview>(store: PreviewStore<P>) {
  const open = new Map<Socket, P>();
  /** The pages whose Preview was ended for them: of which assembly, and why. They are told so if they go on using it. */
  const ended = new Map<Socket, { assembly: Who; why: No }>();
  /** How many times they were all ended. One that was being made meanwhile isn't to be opened. */
  let timesEnded = 0;

  function close(ws: Socket) {
    const preview = open.get(ws);
    open.delete(ws);
    ended.delete(ws);
    if (preview) store.drop(preview);
  }

  function end(ws: Socket, assembly: Who, why: No) {
    close(ws);
    ended.set(ws, { assembly, why });
    return why;
  }

  /** End them all, as another assembly has been approved: each shows an app that is no longer. */
  function endAll() {
    timesEnded++;
    for (const [ws, { assembly }] of open)
      end(ws, assembly, new No("another assembly has been approved since: try it again"));
  }

  /** The Preview that a page has of an assembly, opened now if it has none. */
  async function previewFor(ws: Socket, assembly: Who, me: Who): Promise<P> {
    const before = ended.get(ws);
    if (before?.assembly === assembly) throw before.why;
    const { draft, version } = await passedDraft(store.rows, assembly);
    const current = open.get(ws);
    if (current && current.assembly === assembly && current.draft === draft) {
      if (await store.hasTimeLeft(current, ws)) return current;
      throw end(ws, assembly, new PreviewExpired());
    }
    close(ws);
    return make(ws, me, { assembly, draft, version });
  }

  async function make(ws: Socket, me: Who, shown: Shown) {
    const id = crypto.randomUUID();
    const isHeld = () => open.get(ws)?.id === id;
    const tell = ({ who, ...change }: Told) => {
      if (String(who) === String(me) && isHeld()) ws.send(JSON.stringify({ try: shown.assembly, ...change }));
    };
    const endedBefore = timesEnded;
    const preview = await store.make({ ...shown, id, ws, me, tell, isHeld });
    try {
      await setUpNeeds(store.rows, preview, me);
      // an approval ends every Preview that is open, and this one isn't until it is made
      if (!(await isStillSo(store.rows, shown)) || timesEnded !== endedBefore)
        throw new No("it changed while its Preview was made: try it again");
      if (!store.isServerUp() || ws.readyState > WebSocket.OPEN) throw new No("the page has gone");
    } catch (e) {
      store.drop(preview);
      throw e;
    }
    open.set(ws, preview);
    return preview;
  }

  /** As `previewFor`. A fault that isn't a refusal goes to the server's log, and the page is told only that it failed. */
  async function previewOrRefusal(ws: Socket, assembly: Who, me: Who): Promise<P> {
    try {
      return await previewFor(ws, assembly, me);
    } catch (e) {
      if (e instanceof No) throw e;
      logged("opening a preview failed:", e);
      throw new No("the preview couldn't be opened: try again", { cause: e });
    }
  }

  /** Do what a page asks in its Preview. The message names the assembly (`try`), and says one thing: `shut` it, it was
   * `seen`, `open` a doc, `close` one, or else a write, whose `mark` its answer is to have. */
  async function handle(ws: Socket, message: Record<string, unknown>, me: Who) {
    const assembly = message.try as Who;
    const tell = (said: object) => void ws.send(JSON.stringify({ try: assembly, ...said }));
    // a guest, whose link the app made for a customer, say, previews nothing, and nor does an agent
    if (!(await isPerson(store.rows, me))) return tell({ no: "an assembly is tried by a member" });
    if (message.shut) return close(ws);
    if (message.seen) {
      const preview = open.get(ws);
      if (preview && String(preview.assembly) === String(assembly) && (await store.hasTimeLeft(preview, ws)))
        await store.recordSeen(preview, me);
      return;
    }
    const opens = typeof message.open === "string" ? message.open : undefined;
    const closes = typeof message.close === "string" ? message.close : undefined;
    const doc = opens ?? closes ?? message.doc;
    const mark = typeof message.mark === "number" ? message.mark : undefined;
    try {
      if (opens !== undefined) await openDoc(ws, assembly, me, opens, tell);
      else if (closes !== undefined) await closeDoc(ws, assembly, me, closes);
      else {
        await write(ws, assembly, me, message as Write, tell);
        if (mark !== undefined) tell({ doc, done: mark });
      }
    } catch (e) {
      // it may have been ended while this was done on it: that is why, and not what its closed copy says
      const its = ended.get(ws);
      const why = its && String(its.assembly) === String(assembly) ? its.why : (e as Error);
      tell({ doc, no: why.message, mark, ...(why instanceof PreviewExpired && { expired: 1 }) });
    }
    if (opens !== undefined) tell({ doc: opens, opened: 1 });
  }

  async function openDoc(ws: Socket, assembly: Who, me: Who, doc: string, tell: (said: object) => void) {
    if (isRefusedInPreview("read_doc", doc)) return;
    const { app, pass, id, expiresAt } = await previewOrRefusal(ws, assembly, me);
    tell({ pass, trial: id, expiresAt });
    await app.open(me, doc, (things) => tell({ doc, things }));
  }

  async function closeDoc(ws: Socket, assembly: Who, me: Who, doc: string) {
    if (isRefusedInPreview("read_doc", doc)) return;
    const { app } = await previewOrRefusal(ws, assembly, me);
    app.close(me, [doc]);
  }

  async function write(ws: Socket, assembly: Who, me: Who, asked: Write, tell: (said: object) => void) {
    if (isRefusedInPreview("write", asked.doc))
      throw new No("an assembly is tried without writing who's in, or the assemblies");
    const before = open.get(ws);
    const preview = await previewOrRefusal(ws, assembly, me);
    // the draft was written again since the page opened it: this is another Preview
    if (before && before.id !== preview.id) tell({ trial: preview.id, expiresAt: preview.expiresAt });
    await preview.app.write(me, asked);
  }

  return { open, close, endAll, handle };
}

const isPerson = async (rows: Rows, who: Who) =>
  (await rows(`select 1 from member where cast(id as text) = $1 and agent = 0`, String(who))).length > 0;

/** The draft of an assembly that waits, and the app's version, if its trial passed. */
async function passedDraft(rows: Rows, assembly: Who) {
  const [waiting] = await rows<{ draft: number; tested: string | null; fails: number | null; version: number }>(
    `select draft, tested, fails, (select coalesce(max(version), 0) from catboat_assembly) as version
     from catboat_assembly where id = $1 and approved is null`,
    Number(assembly),
  );
  if (!waiting) throw new No("that assembly isn't there to try: it is approved, or taken away");
  const { draft, version, tested, fails } = waiting;
  if (tested == null) throw new No("it is being tested on a copy of the store: look again in a moment");
  if (fails) throw new No(tested.replace(FAILS, ""));
  return { draft, version };
}

/** Set up, on a Preview's copy, what the assembly needs of the member's compute. */
async function setUpNeeds(rows: Rows, { app, assembly }: Preview, me: Who) {
  const needs = await app.read(me, "needs");
  if (!needs.length) return;
  const files = await rows<{ code: string }>(
    `select code from catboat_assembly_code where assembly = $1 and name like '%.needs.json' and code <> ''`,
    Number(assembly),
  );
  const keys = needsToSetUp(
    needs,
    files.map(({ code }) => code),
  );
  for (const key of keys)
    try {
      await app.write(me, { doc: "needs", kind: "a-need", key, fields: { use: "mine" } });
    } catch {
      // it is left for the member to see in Needs, which says why, as it would in the app
    }
}
