// A page's websocket. It lets the page in, then hears its messages one after another: open a doc, close one, or write to one.
// (`docs/spec.md`, runtime 7.)
import type { BunRequest, Server } from "bun";

import { docKey, viewOf, type Who } from "../../store/store.ts";
import { FencedError, No, RevokedError, type Write } from "../../store/write.ts";
import { isOldRev } from "../read/parts.ts";
import { here, whileUp } from "../routes.ts";
import type { OnStore } from "../store-kind.ts";
import type { Publisher } from "../tell/publish.ts";
import type { Teller } from "../tell/tell.ts";
import type { Auth, Socket } from "../who/auth.ts";
import { LEASE_LOST, OUT_OF_DATE } from "../who/close-codes.ts";
import { isGone, type Pages } from "../who/pages.ts";
import type { Opened, Subscriber } from "./subscribe.ts";
import type { DocWriter } from "./write.ts";

/** The most docs one page may have open. */
export const OPEN = 64;

type Parts = {
  auth: Pick<Auth, "visitor" | "shut" | "uninvited">;
  pages: Pick<Pages, "add" | "remove" | "closeToRetry" | "whoIs">;
  publisher: Pick<Publisher, "setServer">;
  subscriber: Pick<Subscriber, "open" | "close">;
  teller: Pick<Teller, "changed">;
  writeFromPage: DocWriter["writeFromPage"];
};

/** Hears each page's messages before catboat does. If `message` answers true, the message was for it alone. */
export type Hearer = {
  message: (ws: Socket, m: Record<string, unknown>, me: Who) => boolean | Promise<boolean>;
  close: (ws: Socket) => void;
};

type Message = Record<string, unknown>;

export function createSockets(on: OnStore, { auth, pages, publisher, subscriber, teller, writeFromPage }: Parts) {
  const { store, unavailable } = on;
  const hearers: Hearer[] = [];

  /** The route that a page's websocket comes in by. A page whose link opens nothing is let in, told so, and closed, as a browser
   * doesn't tell a page why its websocket was refused. */
  const live = (guest: boolean) =>
    whileUp(on, async (req: BunRequest, server: Server<Socket["data"]>) => {
      publisher.setServer(server);
      if (!here(req)) return new Response("not from here", { status: 403 });
      const { me, token, kept, isGuest } = await auth.visitor(req, guest);
      const no = me == null ? (token ? auth.shut[1] : auth.uninvited) : undefined;
      const data: Socket["data"] = { link: kept, who: me ?? "", docs: [], no, ...(isGuest && { guest: true }) };
      if (!server.upgrade(req, { data })) return new Response(null, { status: 400 });
    });

  /** Settles once everyone who has asked so far is known. */
  let lastKnown: Promise<void> = Promise.resolve();
  /** Who a page is now. Each is answered in the order they asked, though a store may answer one before another: so writes that
   * pages send at once are made in the order they came. */
  function whoAsks(ws: Socket): Promise<Who | null> {
    const before = lastKnown;
    const who = pages.whoIs(ws);
    // it holds nothing of who they were, or each would keep the one before it for as long as the server runs
    lastKnown = Promise.allSettled([before, who]).then(() => {});
    return before.then(() => who);
  }

  async function hearMessage(ws: Socket, text: string | Buffer): Promise<void> {
    const message = parseMessage(text);
    // a page that has gone wants nothing more, but what it wrote before it went is still made
    const isTooLate = () => isGone(ws) && !(message && isWrite(message));
    if (isTooLate()) return;
    const who = await whoAsks(ws);
    if (isTooLate()) return;
    if (who == null) return ws.close(...auth.shut);
    if (!message) return send(ws, { no: "that isn't a message" });
    for (const hearer of hearers) if (await hearer.message(ws, message, who)) return;
    if (isTooLate()) return;
    if (typeof message.close === "string") closeDoc(ws, who, message.close);
    else if (typeof message.open === "string") await openDoc(ws, who, message.open, message.rev);
    else await writeDoc(ws, who, message);
  }

  /** Open a doc for a page, and send it whole, unless the page already has it as it is now (`rev`). */
  async function openDoc(ws: Socket, who: Who, doc: string, rev: unknown): Promise<void> {
    if (ws.data.docs.length >= OPEN) return send(ws, { doc, no: "too many docs are open on this page" });
    const onOpened = (now: Opened) => {
      ws.data.docs.push(doc);
      ws.subscribe(docKey(who, doc));
      if (isOldRev(rev)) ws.close(...OUT_OF_DATE);
      else if (rev !== now.rev) send(ws, { doc, rev: now.rev, things: now.top });
    };
    try {
      await subscriber.open(who, doc, ws, onOpened);
    } catch (e) {
      if (e instanceof FencedError || store.passing?.(e)) throw e;
      console.error(`${viewOf(doc)} couldn't be asked:`, (e as Error).message);
      send(ws, { doc, no: "that couldn't be read" });
    }
  }

  function closeDoc(ws: Socket, who: Who, doc: string) {
    const { docs } = ws.data;
    const i = docs.indexOf(doc);
    if (i < 0) return;
    docs.splice(i, 1);
    if (!docs.includes(doc)) ws.unsubscribe(docKey(who, doc));
    subscriber.close(who, [doc]);
  }

  /** Make a page's write. The page may number it (`mark`), and is answered with that number: `done`, or `no` and why. What it
   * changed has been told by then. */
  async function writeDoc(ws: Socket, who: Who, message: Message): Promise<void> {
    const mark = typeof message.mark === "number" ? message.mark : undefined;
    try {
      if (!isWrite(message))
        throw new No("a write names doc, kind and fields or patch (and key when editing or deleting)");
      await writeFromPage(who, message, ws);
      if (mark !== undefined) send(ws, { doc: message.doc, done: mark });
    } catch (e) {
      if (e instanceof FencedError) throw e;
      if (e instanceof RevokedError) return ws.close(...auth.shut);
      send(ws, { doc: message.doc, no: (e as Error).message, mark });
    }
  }

  /** The last message of each page, for the next to wait for. */
  const lastMessage = new WeakMap<Socket, Promise<void>>();
  /** The messages that are being answered. */
  const answering = new Set<Promise<void>>();

  return {
    live,
    /** Settles once every message heard so far is answered. */
    done: () => Promise.all(answering),
    /** Hear each page's messages before catboat does, and hear when each page goes. */
    hear: (hearer: Hearer) => void hearers.push(hearer),
    /** What `Bun.serve` needs to answer websockets. */
    websocket: {
      open(ws: Socket) {
        if (unavailable()) return ws.close(...LEASE_LOST);
        if (ws.data.no) return ws.close(auth.shut[0], ws.data.no);
        if (pages.add(ws)) void teller.changed();
      },
      message(ws: Socket, text: string | Buffer) {
        if (unavailable()) return ws.close(...LEASE_LOST);
        const before = lastMessage.get(ws) ?? Promise.resolve();
        const heard = before.then(() => hearMessage(ws, text)).catch((e: unknown) => pages.closeToRetry(ws, e));
        lastMessage.set(ws, heard);
        answering.add(heard);
        void heard.finally(() => answering.delete(heard));
        return heard;
      },
      close(ws: Socket) {
        for (const hearer of hearers) hearer.close(ws);
        subscriber.close(ws.data.who, ws.data.docs);
        if (pages.remove(ws)) void teller.changed();
      },
    },
  };
}

const send = (ws: Socket, message: object) => void ws.send(JSON.stringify(message));

/** A page's message, or undefined if it isn't a JSON object. */
function parseMessage(text: string | Buffer): Message | undefined {
  try {
    const message: unknown = JSON.parse(String(text));
    if (message && typeof message === "object" && !Array.isArray(message)) return message as Message;
  } catch {
    // not JSON
  }
}

const WRITE_FIELDS = new Set(["doc", "kind", "key", "fields", "patch", "mark"]);
/** Whether a message is a write, exactly. If a misspelt `key` were let through, a change would add a thing instead. */
const isWrite = (message: Message): message is Message & Write =>
  "fields" in message !== "patch" in message && Object.keys(message).every((name) => WRITE_FIELDS.has(name));
