// The websocket (docs/spec.md, runtime 7): a page's socket let in, and each message it sends, one after another: a doc to
// open or close, or a write.
import type { BunRequest, Server } from "bun";

import { FencedError } from "../../store/fenced.ts";
import { now, of, soon, type Step } from "../../store/step.ts";
import { No, RevokedError, viewOf, type Who, type Write } from "../../store/store.ts";
import type { Hearer, Provider, Socket } from "../catboat.ts";
import type { OnStore } from "../on-store.ts";
import { here, whileUp } from "../routes.ts";
import { misreads } from "../tell/compare.ts";
import { docKey } from "../tell/open-doc.ts";
import type { publishing } from "../tell/publish.ts";
import type { telling } from "../tell/tell.ts";
import { LEASE_LOST, OUT_OF_DATE } from "../who/closing.ts";
import { gone, type pagesOn } from "../who/pages.ts";
import type { whoComesIn } from "../who/who.ts";
import type { Opened, subscribing } from "./subscribe.ts";
import type { writingTo } from "./write.ts";

/** How many docs one page may have open. */
export const OPEN = 64;

const WRITE = new Set(["doc", "kind", "key", "fields", "patch", "mark"]);

type Asks = Pick<ReturnType<typeof whoComesIn>, "visitor" | "current"> &
  Pick<ReturnType<typeof subscribing>, "open" | "close"> & {
    provider?: Provider;
    /** What a page shut out is closed with. */
    shut: readonly [code: number, why: string];
    pages: Pick<ReturnType<typeof pagesOn>, "came" | "left" | "lost">;
    /** Told the server, once a page comes in. */
    by: ReturnType<typeof publishing>["by"];
    changed: ReturnType<typeof telling>["changed"];
    write: ReturnType<typeof writingTo>;
  };

/** A page's message, or undefined if it isn't one. */
function messageIn(text: string | Buffer): Record<string, unknown> | undefined {
  try {
    const m: unknown = JSON.parse(String(text));
    if (m && typeof m === "object" && !Array.isArray(m)) return m as Record<string, unknown>;
  } catch {
    // not JSON, so not a message
  }
}

const send = (ws: Socket, said: object) => void ws.send(JSON.stringify(said));

export function socketsOn(on: OnStore, asks: Asks) {
  const { store, local, run, unavailable } = on;
  const { visitor, current, open, close, provider, shut, pages, by, changed, write } = asks;
  const hearers: Hearer[] = [];

  /** Let a page's socket in, from this site's own pages alone. One without a link that opens anything is let in to be told
   * so, and closed: a browser doesn't say why a socket was refused. */
  const live = (guest: boolean) =>
    whileUp(on, async (req: BunRequest, s: Server<Socket["data"]>) => {
      by(s);
      if (!here(req)) return new Response("not from here", { status: 403 });
      const { me, token, kept, isGuest } = await run(visitor(req, guest));
      const why = token || provider ? shut[1] : "You need your link to come in: ask whoever invited you for it.";
      const no = me == null ? why : undefined;
      if (!s.upgrade(req, { data: { link: kept, who: me ?? "", docs: [], no, ...(isGuest && { guest: true }) } }))
        return new Response(null, { status: 400 });
    });

  /** A message from a page: `{ open }` or `{ close }` a doc, or a write, `{ doc, kind, key, fields }`. */
  function* message(ws: Socket, text: string | Buffer): Step<void> {
    if (gone(ws)) return;
    const me = yield* current(ws);
    if (gone(ws)) return;
    if (me == null) return ws.close(...shut);
    const m = messageIn(text);
    if (!m) return send(ws, { no: "that isn't a message" });
    for (const h of hearers) if (yield* of(h.message(ws, m, me))) return;
    if (gone(ws)) return;
    if (typeof m.close === "string") closeDoc(ws, me, m.close);
    else if (typeof m.open === "string") yield* openDoc(ws, me, m.open, m.rev);
    else yield* writeDoc(ws, me, m);
  }

  function closeDoc(ws: Socket, me: Who, doc: string) {
    const { docs } = ws.data;
    const i = docs.indexOf(doc);
    if (i < 0) return;
    docs.splice(i, 1);
    if (!docs.includes(doc)) ws.unsubscribe(docKey(me, doc));
    close(me, [doc]);
  }

  /** Open a doc for a page. It is sent whole, unless the page has it as it is (`rev`), filled in as it was served. */
  function* openDoc(ws: Socket, me: Who, doc: string, rev: unknown): Step<void> {
    if (ws.data.docs.length >= OPEN) return send(ws, { doc, no: "too many docs are open on this page" });
    const hear = (now: Opened) => {
      ws.data.docs.push(doc);
      ws.subscribe(docKey(me, doc));
      if (misreads(rev)) ws.close(...OUT_OF_DATE);
      else if (rev !== now.rev) send(ws, { doc, rev: now.rev, things: now.top });
    };
    try {
      yield* open(me, doc, ws, hear);
    } catch (e) {
      if (e instanceof FencedError || store.passing?.(e)) throw e;
      console.error(`${viewOf(doc)} couldn't be asked:`, (e as Error).message);
      send(ws, { doc, no: "that couldn't be read" });
    }
  }

  /** A write from a page. It may carry a `mark`, a number of the page's own, and is answered with it: done, or refused. What
   * changed is told before that. */
  function* writeDoc(ws: Socket, me: Who, m: Record<string, unknown>): Step<void> {
    const mark = typeof m.mark === "number" ? m.mark : undefined;
    try {
      // a message that isn't quite a write is refused: taken for one, an edit without its key would add a thing
      if ("fields" in m === "patch" in m || Object.keys(m).some((name) => !WRITE.has(name)))
        throw new No("a write names doc, kind and fields or patch (and key when editing or deleting)");
      yield* write(me, m as Write, ws);
      if (mark !== undefined) send(ws, { doc: m.doc, done: mark });
    } catch (e) {
      if (e instanceof FencedError) throw e;
      if (e instanceof RevokedError) return ws.close(...shut);
      send(ws, { doc: m.doc, no: (e as Error).message, mark });
    }
  }

  /** The last message of each page that waits: the next is heard after it. */
  const lastHeard = new WeakMap<Socket, Promise<void>>();

  return {
    live,
    /** Hear each page's messages before catboat does, and each page go. */
    hear: (h: Hearer) => void hearers.push(h),
    /** What `Bun.serve` is given to answer its sockets with. */
    websocket: {
      open(ws: Socket) {
        if (unavailable()) return ws.close(...LEASE_LOST);
        if (ws.data.no) return ws.close(shut[0], ws.data.no);
        if (pages.came(ws)) changed();
      },
      message(ws: Socket, text: string | Buffer) {
        if (unavailable()) return ws.close(...LEASE_LOST);
        if (local) return now(message(ws, text));
        const before = lastHeard.get(ws) ?? Promise.resolve();
        const heard = before.then(() => soon(message(ws, text))).catch((e: unknown) => pages.lost(ws, e));
        lastHeard.set(ws, heard);
      },
      close(ws: Socket) {
        for (const h of hearers) h.close(ws);
        close(ws.data.who, ws.data.docs);
        if (pages.left(ws)) changed();
      },
    },
  };
}
