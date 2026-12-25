// A page's Preview of an assembly, on either database: a copy of the store with the assembly made on it, held for the
// page, which opens docs and writes there. How a copy is made and kept is each database's own (`PreviewStore`).
import { FAILS } from "./assembly-trial.ts";
import { type Catboat, No, type Socket, type Told, type Who, type Write } from "./catboat.ts";
import { toSetUp } from "./needs.ts";
import { of, type Soon, type Step } from "./step.ts";
import { isLocalDocStore } from "./store.ts";

/** How long a Preview is kept open, in minutes. */
export const PREVIEW_MINUTES = 24 * 60;

/** An assembly that waits, by its id: its draft, and what its trial said. */
export const WAITING = `select draft, tested, fails from catboat_assembly where id = $1 and approved is null`;
type Draft = { draft: number; tested: string | null; fails: number | null };

/** Keep that a member has previewed a draft, on which of the app's versions, if both are still so: an approval asks it of
 * one the app has moved past. */
export const SEEN = `
  insert into catboat_assembly_seen (assembly, member, draft, version)
  select id, cast($2 as integer), draft, cast($4 as integer) from catboat_assembly
  where id = $1 and draft = $3 and approved is null
    and (select coalesce(max(version), 0) from catboat_assembly) = $4
  on conflict (assembly, member) do update set draft = excluded.draft, version = excluded.version`;

/** A Preview that has had its time: its page offers another. */
class PreviewExpired extends No {
  constructor() {
    super("This preview ended. Preview again from live to open a fresh copy: what you did here goes.");
  }
}

const root = (doc: unknown) => (typeof doc === "string" ? doc.split("/")[0] : "");

/** Whether a Preview refuses a tool on a doc, to its page and to an agent joining it alike: assemblies stay out, and
 * members are read-only. */
export const previewRefuses = (tool: string, doc: unknown) =>
  root(doc) === "assemblies" || (root(doc) === "members" && tool !== "read_doc");

/** A page's Preview: the assembly it tries, which draft of it on which version of the app, and the app on its copy; the id
 * an agent joins it by, the pass its frame reads by, and when that ends. */
export type Trying = {
  id: string;
  assembly: Who;
  draft: number;
  version: number;
  t: Catboat;
  pass: string;
  expiresAt: number;
};

/** What is asked of a store to hold Previews: SQLite answers at once, PostgreSQL later. */
export type PreviewStore<T extends Trying> = {
  waiting: (assembly: Who) => Soon<Draft | null | undefined>;
  /** The names of an assembly's files. */
  files: (assembly: Who) => Soon<string[]>;
  /** Make one, of a draft, for a page. What its app tells goes to `relay`, and it is the page's while it is `held`. */
  make: (asked: {
    id: string;
    ws: Socket;
    me: Who;
    assembly: Who;
    draft: number;
    relay: (change: Told) => void;
    held: () => boolean;
  }) => Soon<T>;
  /** Whether one's pass still opens it. */
  lasts: (at: T, ws: Socket) => Soon<boolean>;
  drop: (at: T) => void;
  seen: (at: T, me: Who) => Soon<unknown>;
  /** Whether the server still goes. */
  goes: () => boolean;
};

/** The Previews this server's pages have open. */
export function previewing<T extends Trying>(store: PreviewStore<T>) {
  const trying = new Map<Socket, T>();
  /** Pages whose Preview ended before they shut it: the assembly it tried, and why. */
  const ended = new Map<Socket, { assembly: Who; why: No }>();
  function letGo(ws: Socket) {
    const at = trying.get(ws);
    trying.delete(ws);
    ended.delete(ws);
    if (at) store.drop(at);
  }
  function end(ws: Socket, assembly: Who, why: No) {
    letGo(ws);
    ended.set(ws, { assembly, why });
    return why;
  }
  /** Another is approved: what each shows is an app that is no longer. */
  function endAll() {
    for (const [ws, { assembly }] of trying)
      end(ws, assembly, new No("another assembly has been approved since: try it again"));
  }

  /** The app on a copy, asked at once where it is on SQLite. */
  const asked = ({ t }: T) =>
    isLocalDocStore(t.store) ? t : { open: t.openAsync, read: t.readAsync, write: t.writeAsync };

  /** What an assembly needs of the member previewing it set up on their copy; one that can't be (a credential, or one
   * refused) is left as it is, to be said in Needs. */
  function* setUp(at: T, me: Who): Step<void> {
    const app = asked(at);
    const needs = yield* of(app.read(me, "needs"));
    if (!needs.length) return;
    for (const key of toSetUp(needs, yield* of(store.files(at.assembly))))
      try {
        yield* of(app.write(me, { doc: "needs", kind: "a-need", key, fields: { use: "mine" } }));
      } catch {
        // refused in the member's own terms, as it would be in Needs: the copy shows the rest
      }
  }

  /** The Preview a page has of an assembly: the one open, or one made now. */
  function* previewOf(ws: Socket, assembly: Who, me: Who): Step<T> {
    const was = ended.get(ws);
    if (was?.assembly === assembly) throw was.why;
    const waits = yield* of(store.waiting(assembly));
    if (!waits) throw new No("that assembly isn't there to try: it is approved, or taken away");
    const { draft, tested, fails } = waits;
    if (tested == null) throw new No("it is being tested on a copy of the store: look again in a moment");
    if (fails) throw new No(tested.replace(FAILS, ""));
    const had = trying.get(ws);
    if (had && had.assembly === assembly && had.draft === draft) {
      if (yield* of(store.lasts(had, ws))) return had;
      throw end(ws, assembly, new PreviewExpired());
    }
    letGo(ws);
    const id = crypto.randomUUID();
    const held = () => trying.get(ws)?.id === id;
    // every publish, a delayed one too, goes by the frame's own relay
    const relay = ({ who, ...thing }: Told) => {
      if (String(who) === String(me) && held()) ws.send(JSON.stringify({ try: assembly, ...thing }));
    };
    const at = yield* of(store.make({ id, ws, me, assembly, draft, relay, held }));
    try {
      yield* setUp(at, me);
      if (!store.goes() || ws.readyState > WebSocket.OPEN) throw new No("the page has gone");
    } catch (e) {
      store.drop(at);
      throw e;
    }
    trying.set(ws, at);
    return at;
  }

  /** What a page trying an assembly says (`try`, its key), done in its copy of the store: a doc it opens or closes, or else
   * a write, with the mark its answer is to have. */
  function* trial(ws: Socket, m: Record<string, unknown>, me: Who): Step<void> {
    if (m.shut) return letGo(ws);
    const active = trying.get(ws);
    if (m.seen) {
      if (active && String(active.assembly) === String(m.try) && (yield* of(store.lasts(active, ws))))
        yield* of(store.seen(active, me));
      return;
    }
    const tell = (said: object) => void ws.send(JSON.stringify({ try: m.try, ...said }));
    const open = typeof m.open === "string" ? m.open : undefined;
    const close = typeof m.close === "string" ? m.close : undefined;
    const mark = typeof m.mark === "number" ? m.mark : undefined;
    const doc = open ?? close ?? m.doc;
    const writes = open === undefined && close === undefined;
    try {
      if (previewRefuses(writes ? "write" : "read_doc", doc)) {
        if (writes) throw new No("an assembly is tried without writing who's in, or the assemblies");
      } else {
        const at = yield* previewOf(ws, m.try as Who, me);
        if (close !== undefined) return at.t.close(me, [close]);
        if (open !== undefined) {
          tell({ pass: at.pass, trial: at.id, expiresAt: at.expiresAt });
          // told whole, in one, as the server tells a page
          tell({ doc: open, things: yield* of(asked(at).open(me, open)) });
        } else {
          if (active && active.id !== at.id) tell({ trial: at.id, expiresAt: at.expiresAt });
          yield* of(asked(at).write(me, m as Write));
          if (mark !== undefined) tell({ doc, done: mark });
        }
      }
    } catch (e) {
      tell({ doc, no: (e as Error).message, mark, ...(e instanceof PreviewExpired && { expired: 1 }) });
    }
    if (open !== undefined) tell({ doc: open, opened: 1 });
  }

  return { trying, endAll, letGo, trial };
}
