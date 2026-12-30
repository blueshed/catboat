// A person's Preview of an assembly, on either database: a copy of the store with the assembly made live on it, which their
// page reads and writes in place of the app. Nothing done there reaches the app. How a copy is made and thrown away is each
// database's own (`PreviewStore`).
//
// A page has one Preview at a time. It ends when the page goes or shuts it, when another draft or assembly is previewed,
// when another assembly is approved, or when its time is up.
//
// The words for what is done with an assembly before it is approved:
//
//   trial      the server runs its SQL on a copy, by itself, as soon as it is written (`trials/`). `tested` is what that said
//   Preview    a person opens the page with it, and uses it. A message for one has `try`, the assembly's key; and an agent joins
//              it by its id, which people are shown as the trial ID
//   draft      which writing of the assembly this is, from 1
//   version    how many assemblies have been approved. `against` is the version this one was written on, and `seen` the one a
//              person last previewed it on
import type { Database } from "bun:sqlite";

import { applyToCopy, copyStore, type Remake, writeAsCatboat } from "../approval/copy.ts";
import type { Told } from "../core/compare.ts";
import { joinCopy } from "../core/feature.ts";
import type { Rows } from "../core/in-write.ts";
import type { Catboat } from "../core/loop.ts";
import type { Who } from "../core/store.ts";
import { OUT_OF_DATE, type Socket } from "../core/who.ts";
import { logged, No, type Write } from "../core/write.ts";
import type { Preview as FindPreview } from "../mcp/mcp.ts";
import { needsToSetUp } from "../needs/try-formulas.ts";
import { catboat } from "../people/catboat.ts";
import { pass, whosePass } from "../people/links.ts";
import { rowsIn } from "../sqlite/in-write.ts";
import { FAILS } from "../trials/trial.ts";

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
type PreviewAsked = Shown & {
  id: string;
  ws: Socket;
  me: Who;
  tell: (change: Told) => void;
  /** Whether the page still has this Preview open. */
  isHeld: () => boolean;
};

/** What a page's message is of: its Preview of an assembly, as the page shows it. The page says which draft on which version that is,
 * as either may have changed by the time it is heard. Where it doesn't, it means the Preview it has open. `draw` is the page's own mark
 * for that drawing, and is on whatever answers it. */
type Asks = { ws: Socket; me: Who; assembly: Who; draft?: number; version?: number; draw?: string };

/** What each database does for Previews. */
type PreviewStore<P extends Preview> = {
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

const APPROVED_SINCE = "another assembly has been approved since: try it again";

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
    for (const [ws, { assembly }] of open) end(ws, assembly, new No(APPROVED_SINCE));
  }

  /** The Preview that a page has open of an assembly, if it is what the page shows. */
  function openFor({ ws, assembly, draft, version }: Asks): P | undefined {
    const preview = open.get(ws);
    if (!preview || String(preview.assembly) !== String(assembly)) return undefined;
    const isShown = (draft ?? preview.draft) === preview.draft && (version ?? preview.version) === preview.version;
    return isShown ? preview : undefined;
  }

  /** The Preview that a page has of an assembly, opened now if it has none. A page that shows an older draft isn't given the newer
   * one in its place, or what it goes on to say of the one would be taken for the other. */
  async function previewFor(asks: Asks): Promise<P> {
    const { ws, assembly } = asks;
    const before = ended.get(ws);
    if (before?.assembly === assembly) throw before.why;
    const waiting = await passedDraft(store.rows, assembly);
    const current = openFor(asks);
    if ((asks.draft ?? current?.draft ?? waiting.draft) !== waiting.draft)
      throw end(ws, assembly, new No("it was written again since: Preview it again"));
    if ((asks.version ?? current?.version ?? waiting.version) !== waiting.version)
      throw end(ws, assembly, new No(APPROVED_SINCE));
    if (!current) {
      close(ws);
      return make(asks, { assembly, ...waiting });
    }
    if (await store.hasTimeLeft(current, ws)) return current;
    throw end(ws, assembly, new PreviewExpired());
  }

  async function make({ ws, me, draw }: Asks, shown: Shown) {
    const id = crypto.randomUUID();
    const isHeld = () => open.get(ws)?.id === id;
    const tell = ({ who, ...change }: Told) => {
      if (String(who) === String(me) && isHeld()) ws.send(JSON.stringify({ try: shown.assembly, draw, ...change }));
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
  async function previewOrRefusal(asks: Asks): Promise<P> {
    try {
      return await previewFor(asks);
    } catch (e) {
      if (e instanceof No) throw e;
      logged("opening a preview failed:", e);
      throw new No("the preview couldn't be opened: try again", { cause: e });
    }
  }

  /** Do what a page asks in its Preview. The message names the assembly (`try`), and says one thing: `shut` it, it was
   * `seen`, `open` a doc, `close` one, or else a write, whose `mark` its answer is to have. With it goes what the page shows (`Asks`). */
  async function handle(ws: Socket, message: Record<string, unknown>, me: Who) {
    const assembly = message.try as Who;
    const asks = { ws, me, assembly, ...shownBy(message) };
    const tell = (said: object) => void ws.send(JSON.stringify({ try: assembly, draw: asks.draw, ...said }));
    // a guest, whose link the app made for a customer, say, previews nothing, and nor does an agent
    if (!(await isPerson(store.rows, me))) return tell({ no: "an assembly is tried by a member" });
    if (message.shut) return close(ws);
    if (message.seen) {
      // a page from before catboat was brought forward doesn't say what it shows, and it may be an older draft
      if (asks.draft == null || asks.version == null) return tell({ no: OUT_OF_DATE[1], expired: 1 });
      const preview = openFor(asks);
      if (preview && (await store.hasTimeLeft(preview, ws))) await store.recordSeen(preview, me);
      return;
    }
    const opens = typeof message.open === "string" ? message.open : undefined;
    const closes = typeof message.close === "string" ? message.close : undefined;
    const doc = opens ?? closes ?? message.doc;
    const mark = typeof message.mark === "number" ? message.mark : undefined;
    try {
      if (opens !== undefined) await openDoc(asks, opens, tell);
      else if (closes !== undefined) await closeDoc(asks, closes);
      else {
        await write(asks, message as Write);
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

  async function openDoc(asks: Asks, doc: string, tell: (said: object) => void) {
    if (isRefusedInPreview("read_doc", doc)) return;
    const { app, pass, id, expiresAt } = await previewOrRefusal(asks);
    tell({ pass, trial: id, expiresAt });
    await app.open(asks.me, doc, (things) => tell({ doc, things }));
  }

  async function closeDoc(asks: Asks, doc: string) {
    if (isRefusedInPreview("read_doc", doc)) return;
    const { app } = await previewOrRefusal(asks);
    app.close(asks.me, [doc]);
  }

  async function write(asks: Asks, asked: Write) {
    if (isRefusedInPreview("write", asked.doc))
      throw new No("an assembly is tried without writing who's in, or the assemblies");
    const { app } = await previewOrRefusal(asks);
    await app.write(asks.me, asked);
  }

  return { open, close, endAll, handle };
}

/** What the page that sent a message shows, as the message says it. */
const shownBy = ({ draft, version, draw }: Record<string, unknown>) => ({
  draft: typeof draft === "number" ? draft : undefined,
  version: typeof version === "number" ? version : undefined,
  draw: typeof draw === "string" ? draw : undefined,
});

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

// Previews on SQLite: each on a copy of the store in memory, which only this server has. What a Preview is, and what a page
// may do in one, is `preview.ts`'s.

export function createSqlitePreviews(s: Catboat, remake: Remake) {
  const rows: Rows = (sql, ...given) => rowsIn(s.db)(sql, ...given);

  const { open, ...previews } = createPreviews<Preview & { db: Database }>({
    rows,
    async make({ id, ws, me, tell, isHeld, ...shown }) {
      const db = copyStore(s.db, remake);
      try {
        applyToCopy(remake, db, shown.assembly);
        const isTheirs = async () => (await s.whoIs(ws)) === me;
        const app = catboat(db, undefined, undefined, async (change) => {
          if (await isTheirs()) tell(change);
        });
        await joinCopy(s, app);
        const isGood = async () => isHeld() && (await isTheirs()) && (await isStillSo(rows, shown));
        const made = pass(s, me, isGood, PREVIEW_MINUTES, app, "try");
        return { ...shown, id, db, app, pass: made.pass, expiresAt: made.until };
      } catch (e) {
        db.close();
        throw e;
      }
    },
    hasTimeLeft: async ({ expiresAt }) => expiresAt > Date.now(),
    drop: ({ db }) => db.close(),
    async recordSeen(preview, me) {
      writeAsCatboat(s, (on) => recordSeen(rowsIn(on), preview, me)).catch((e) =>
        logged("recording preview seen failed:", e),
      );
    },
    isServerUp: () => !s.unavailable(),
  });

  /** The Preview an agent asks to join by its id, while its pass is still good, if it is one of their own member's. The agent
   * is never given the pass. */
  const find: FindPreview = async (agent, id) => {
    const preview = [...open.values()].find((one) => one.id === id);
    const holder = preview && (await whosePass(s, preview.pass, "try"));
    if (holder && (await mayJoin(rows, agent, holder.who))) return { t: preview.app, refuses: isRefusedInPreview };
  };

  /** What reads the files live in the Preview that a pass opens. */
  const files = async (previewPass: string) => {
    const db = (await whosePass(s, previewPass, "try"))?.copy?.db;
    return (
      db &&
      (async (name: string) =>
        db
          .query<{ code: string }, [string]>(
            `select c.code from catboat_assembly_live l join catboat_assembly_code c
             on c.assembly = l.assembly and c.name = l.name where l.name = ?`,
          )
          .get(name)?.code)
    );
  };

  return { ...previews, find, files };
}
