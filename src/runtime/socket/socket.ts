// A page's websocket. It lets the page in, then hears its messages one after another: open a doc, close one, or write to one.
// (`docs/spec.md`, runtime 7.)
import type { BunRequest, Server } from "bun";

import { docKey, viewOf, type Who } from "../../store/store.ts";
import { FencedError, OutOfReach, RevokedError, type Write } from "../../store/write.ts";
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
/** A server told to stop waits this long (ms) for the messages it has heard, as an app that hears one may never answer. */
const ANSWER_WITHIN = 5_000;

type Parts = {
  auth: Pick<Auth, "visitor" | "shut" | "uninvited">;
  pages: Pick<Pages, "add" | "remove" | "closeToRetry" | "whoIs">;
  publisher: Pick<Publisher, "setServer">;
  subscriber: Pick<Subscriber, "open" | "close">;
  teller: Pick<Teller, "changed">;
  writer: Pick<DocWriter, "writeFromPage" | "takePlace">;
};

/** Hears each page's messages before catboat does. If `message` answers true, the message was for it alone. */
export type Hearer = {
  message: (ws: Socket, m: Record<string, unknown>, me: Who) => boolean | Promise<boolean>;
  close: (ws: Socket) => void;
};

type Message = Record<string, unknown>;

/** A message, until what the page says next may be heard: a write once it has its place, and any other once it is answered. */
type Heard = {
  /** Whether it waits for more than the store to say whose the page is. */
  isHeldUp: boolean;
  isOver: Promise<void>;
};

export function createSockets(on: OnStore, { auth, pages, publisher, subscriber, teller, writer }: Parts) {
  const { writeFromPage, takePlace } = writer;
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

  /** Whether one of the hearers has answered a message. `wait` is given what each that takes its time is still to answer. */
  async function isAnswered(
    ws: Socket,
    message: Message,
    who: Who,
    wait?: (answer: Promise<unknown>) => Promise<void>,
  ) {
    for (const hearer of hearers) {
      let answer = hearer.message(ws, message, who);
      // whatever isn't said at once, as a promise may be of another realm, or of an app's own making
      if (typeof answer !== "boolean") {
        answer = Promise.resolve(answer);
        await wait?.(answer);
      }
      if (await answer) return true;
    }
    return false;
  }

  /** Answer a message that isn't a write. A page that has gone wants nothing more. */
  async function hearMessage(ws: Socket, message: Message | undefined): Promise<void> {
    if (isGone(ws)) return;
    const who = await pages.whoIs(ws);
    if (isGone(ws)) return;
    if (who == null) return ws.close(...auth.shut);
    if (!message) return send(ws, { no: "that isn't a message" });
    if ((await isAnswered(ws, message, who)) || isGone(ws)) return;
    if (typeof message.close === "string") closeDoc(ws, who, message.close);
    else if (typeof message.open === "string") await openDoc(ws, who, message.open, message.rev);
    else {
      const no = "a write names doc, kind and fields or patch (and key when editing or deleting)";
      send(ws, { doc: message.doc, no, mark: markOf(message) });
    }
  }

  /** Give a page's write its place as it is heard. It keeps that only while the store says whose the page is: where it has to wait for
   * a hearer, or for what the page said before it (`previous`), the writes behind it go on, as what it waits for may be one of them,
   * and it takes its place after. What a page wrote before it went is still made. Answers the write, or undefined if there is none to
   * answer. */
  async function placeWrite(ws: Socket, message: Message & Write, its: Heard, previous?: Heard) {
    let { before, placed } = takePlace();
    const wait = async (what: Promise<unknown>) => {
      its.isHeldUp = true;
      placed();
      await what;
      ({ before, placed } = takePlace());
      await before;
    };
    let asked = pages.whoIs(ws);
    try {
      await Promise.allSettled([before, asked]);
      if (previous?.isHeldUp) {
        await wait(previous.isOver);
        asked = pages.whoIs(ws); // it may be otherwise by now
      }
      const who = await asked;
      if (who == null) return void ws.close(...auth.shut);
      if (await isAnswered(ws, message, who, wait)) return;
      const made = writeFromPage(who, message, ws);
      made.catch(() => {}); // it is answered in its turn, and may fail before that
      return { made };
    } finally {
      placed();
    }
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

  /** Answer a page's write. The page may number it (`mark`), and is answered with that number: `done`, or `no` and why. What it
   * changed has been told by then. */
  async function answerWrite(ws: Socket, message: Message, placing: ReturnType<typeof placeWrite>): Promise<void> {
    const mark = markOf(message);
    const placed = await placing;
    try {
      await placed?.made;
      if (placed && mark !== undefined) send(ws, { doc: message.doc, done: mark });
    } catch (e) {
      if (e instanceof FencedError || e instanceof OutOfReach) throw e;
      if (e instanceof RevokedError) return ws.close(...auth.shut);
      send(ws, { doc: message.doc, no: (e as Error).message, mark });
    }
  }

  /** The last message of each page to be answered, for the next to wait for. */
  const lastMessage = new WeakMap<Socket, Promise<void>>();
  const lastHeard = new WeakMap<Socket, Heard>();
  /** The messages that are being answered. */
  const answering = new Set<Promise<void>>();

  return {
    live,
    /** Settles once every message heard so far is answered, or they have had long enough. */
    async done() {
      const { promise, resolve } = Promise.withResolvers<void>();
      const timer = setTimeout(() => {
        console.error(`the server stops with ${answering.size} of its pages' messages unanswered`);
        resolve();
      }, ANSWER_WITHIN);
      await Promise.race([Promise.all(answering), promise]);
      clearTimeout(timer);
    },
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
        const message = parseMessage(text);
        const isPlaced = !!message && isWrite(message);
        const its: Heard = { isHeldUp: !isPlaced, isOver: before };
        const placing = isPlaced ? placeWrite(ws, message, its, lastHeard.get(ws)) : undefined;
        const answer = () => (placing ? answerWrite(ws, message!, placing) : hearMessage(ws, message));
        const heard = before.then(answer).catch((e: unknown) => pages.closeToRetry(ws, e));
        its.isOver = (placing ?? heard).then(
          () => void (its.isHeldUp = false),
          () => void (its.isHeldUp = false),
        );
        lastHeard.set(ws, its);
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

const markOf = ({ mark }: Message) => (typeof mark === "number" ? mark : undefined);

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
