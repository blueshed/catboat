// A page's websocket. It lets the page in, then hears its messages one after another: open a doc, close one, or write to one.
// (`docs/spec.md`, runtime 7.)
import type { BunRequest, Server } from "bun";

import { isOldRev } from "./read.ts";
import { here, whileUp } from "./routes.ts";
import { docKey, type DocStore, NOTHING, type OnStore, viewOf, type Who } from "./store.ts";
import type { Opened, Subscriber } from "./subscribe.ts";
import type { Publisher, Teller } from "./tell.ts";
import { type Auth, isGone, LEASE_LOST, OUT_OF_DATE, type Pages, type Socket } from "./who.ts";
import { FencedError, OutOfReach, RevokedError, type Write } from "./write.ts";
import type { DocWriter } from "./writing.ts";

/** The most docs one page may have open. */
export const OPEN = 64;
/** A server told to stop waits this long (ms) for an app to answer the next of the messages that it has heard (`Hearer`), as it may never do. */
const ANSWER_WITHIN = 5_000;

type Parts = {
  auth: Pick<Auth, "visitor" | "shut" | "uninvited">;
  pages: Pick<Pages, "add" | "remove" | "closeToRetry" | "whoIs">;
  publisher: Pick<Publisher, "setServer">;
  subscriber: Pick<Subscriber, "open" | "close">;
  teller: Pick<Teller, "tellSoon">;
  writer: Pick<DocWriter, "writeFromPage" | "takePlace" | "done">;
};

/** Hears each page's messages before catboat does. If `message` answers true, the message was for it alone. */
export type Hearer = {
  message: (ws: Socket, m: Record<string, unknown>, me: Who) => boolean | Promise<boolean>;
  close: (ws: Socket) => void;
};

/** The hearers that have nothing to say of a write. */
const ofNoWrites = new WeakSet<Hearer>();
/** Mark a hearer of catboat's own as one that is given no writes, so that a page's write waits for nothing on its account. */
export function hearsNoWrites(hearer: Hearer) {
  ofNoWrites.add(hearer);
  return hearer;
}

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

  /** For each answer that an app takes its time over, what gives up waiting for it. */
  const waits = new Set<() => void>();
  /** Whether a server told to stop has waited as long as it does. */
  let isTooLate = false;

  /** What an app answers in its own time. Fails where the server stops and it still hasn't. */
  async function inItsTime<T>(answer: PromiseLike<T>): Promise<T> {
    const { promise: isLate, reject } = Promise.withResolvers<never>();
    const giveUp = () => reject(new Error("the app hasn't answered what its page said, and the server stops"));
    waits.add(giveUp);
    if (isTooLate) setTimeout(giveUp); // what it has ready is still taken
    try {
      return await Promise.race([answer, isLate]);
    } finally {
      waits.delete(giveUp);
    }
  }

  /** Settles once every message heard so far is answered. An app that takes its time has `ANSWER_WITHIN` for the next of them, from when the
   * writes asked for by now are made, as it may be waiting for one, and again each time that one of them is answered. */
  async function done() {
    let timer: Timer | undefined;
    let isOver = false;
    const giveUp = () => {
      isTooLate = true;
      for (const its of waits) its();
    };
    void writer.done().then(() => {
      if (!isOver) timer = setTimeout(giveUp, ANSWER_WITHIN);
    });
    // those heard later give it no more time, or a page that goes on talking would keep the server from stopping
    await Promise.all([...answering].map((heard) => heard.then(() => timer?.refresh())));
    isOver = true;
    clearTimeout(timer);
  }

  /** Whether one of the hearers has answered a message. `wait` is given what each that takes its time is still to answer. */
  async function isAnswered(
    ws: Socket,
    message: Message,
    who: Who,
    its = hearers,
    wait?: (answer: Promise<unknown>) => Promise<void>,
  ) {
    for (const hearer of its) {
      const said = hearer.message(ws, message, who);
      // a promise may be of another realm, or of an app's own making, and an app that has nothing to say may answer nothing
      if (typeof (said as PromiseLike<boolean> | undefined)?.then !== "function") {
        if (said) return true;
        continue;
      }
      const answer = inItsTime(said as PromiseLike<boolean>);
      await wait?.(answer);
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
   * and it takes its place after. An app that hears writes may answer one itself, so it hears each once all before it are answered. What a
   * page wrote before it went is still made. Answers the write, or undefined if there is none to answer. */
  async function placeWrite(ws: Socket, message: Message & Write, its: Heard) {
    let { before, placed } = takePlace();
    const [previous, answer] = [lastHeard.get(ws), lastMessage.get(ws)];
    const hearWrites = hearers.filter((hearer) => !ofNoWrites.has(hearer));
    const wait = async (what: Promise<unknown>) => {
      its.isHeldUp = true;
      placed();
      await what;
      ({ before, placed } = takePlace(true));
      await before;
    };
    let asked = pages.whoIs(ws);
    try {
      await Promise.allSettled([before, asked]);
      const isWaiting = hearWrites.length ? answering.has(answer!) : previous?.isHeldUp;
      const first = isWaiting && (hearWrites.length ? answer : previous!.isOver);
      if (first) {
        await wait(first);
        asked = pages.whoIs(ws); // it may be otherwise by now
      }
      const who = await asked;
      if (who == null) return void ws.close(...auth.shut);
      if (await isAnswered(ws, message, who, hearWrites, wait)) return;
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
    done,
    /** Hear each page's messages before catboat does, and hear when each page goes. */
    hear: (hearer: Hearer) => void hearers.push(hearer),
    /** What `Bun.serve` needs to answer websockets. */
    websocket: {
      open(ws: Socket) {
        if (unavailable()) return ws.close(...LEASE_LOST);
        if (ws.data.no) return ws.close(auth.shut[0], ws.data.no);
        if (pages.add(ws)) teller.tellSoon(NOTHING);
      },
      message(ws: Socket, text: string | Buffer) {
        if (unavailable()) return ws.close(...LEASE_LOST);
        const before = lastMessage.get(ws) ?? Promise.resolve();
        const message = parseMessage(text);
        const isPlaced = !!message && isWrite(message);
        const its: Heard = { isHeldUp: !isPlaced, isOver: before };
        const placing = isPlaced ? placeWrite(ws, message, its) : undefined;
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
        if (pages.remove(ws)) teller.tellSoon(NOTHING);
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

// The agents' calls that a server is answering, each of which may read before it writes. A server told to stop finishes them before
// it closes its store, so they are kept by that store: the door has it, and so has the loop.

const callsOn = new WeakMap<DocStore, Set<Promise<unknown>>>();

/** Answer a call, which a stop is to wait for. */
export async function finish<T>(store: DocStore, answer: () => Promise<T>): Promise<T> {
  const calls = callsOn.get(store) ?? new Set();
  callsOn.set(store, calls);
  const its = answer();
  calls.add(its);
  return its.finally(() => calls.delete(its));
}

/** Settles once no call is being answered. */
export async function allFinished(store: DocStore) {
  for (let calls; (calls = callsOn.get(store))?.size;) await Promise.allSettled(calls);
}
