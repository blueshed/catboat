// The runtime loop, on the server. Start here.
//
// A doc is a list of things, each with a kind, a key and fields. It comes from a view in the database: the doc `list/3` is read
// from `doc_list (who, doc, kind, key, fields)`. To read a doc is to select from its view, as somebody. To write to it is to
// insert, update or delete on the same view, whose triggers decide what that does. After a write, everybody who has a doc
// open that reads a changed table is sent what is new in it. `docs/spec.md` numbers the steps.
//
// `loop()` makes each part and gives it the ones it needs. Who is asking is `auth`. A feature that an app adds joins by `around`,
// `recorded`, `hear` and `onStop`, by the store's `watch`, and by the `routes` it answers (`feature.ts`, and `docs/contracts.md`).
import { AsyncLocalStorage } from "node:async_hooks";

import type { BunRequest } from "bun";

import type { Told } from "./compare.ts";
import { createOpenDocs } from "./delta.ts";
import { createReader, type Thing } from "./read.ts";
import { createRoutes } from "./routes.ts";
import { allFinished, createSockets } from "./socket.ts";
import { type Around, type DocStore, onStore, type Recorded, type Who } from "./store.ts";
import { createSubscriber } from "./subscribe.ts";
import { createPublisher, createTeller } from "./tell.ts";
import { type AuthOn, createPages, everyone, type Socket } from "./who.ts";
import { createDocWriter } from "./writing.ts";

export type LoopOptions = {
  /** Who is asking (default: everybody is let in, as one person). */
  auth?: AuthOn;
  /** Is sent every change, in place of the pages. The writes that made the change wait for it, and the writes after wait for those,
   * so a relay never waits for a write of its own app. */
  relay?: (change: Told) => void | Promise<void>;
  /** Whether the server can't answer just now. Its routes answer `503`, and its sockets close and come back. */
  unavailable?: () => boolean;
  /** Whether a file in a public doc can be read with no link (`catboat/files`). */
  publicFiles?: boolean;
  /** The host name that a page's links carry, where it isn't the page's own. */
  linkHost?: string;
};

export type Catboat = ReturnType<typeof loop>;

/** The server's side of an app: `routes`, `page` and `websocket` for `Bun.serve`, and calls to read and write docs from code. */
export function loop(
  docStore: DocStore,
  {
    auth: authOn = everyone(),
    relay,
    unavailable: isDown = () => false,
    publicFiles = false,
    linkHost,
  }: LoopOptions = {},
) {
  const on = onStore(docStore, isDown);
  const { store } = on;
  const auth = authOn(on);

  const reader = createReader(on);
  const openDocs = createOpenDocs(on, reader);
  const pages = createPages(on, auth);
  const publisher = createPublisher(on, openDocs, pages, relay);
  const teller = createTeller(on, openDocs, pages, publisher);
  const subscriber = createSubscriber(on, reader, openDocs, pages, publisher, teller);
  const writer = createDocWriter(on, auth, pages, openDocs, teller);
  const sockets = createSockets(on, { auth, pages, publisher, subscriber, teller, writer });
  const http = createRoutes(on, { auth, cameBy: pages.cameBy, fill: subscriber.fill, live: sockets.live, linkHost });

  const onSqlite = (what: string) => {
    if (!on.sqlite) throw new Error(`${what} requires a store on SQLite`);
    return on.sqlite;
  };
  const atStop: (() => void | Promise<void>)[] = [];
  let draining: Promise<void> | undefined;
  /** Whether it is something given to `onStop` that asks. */
  const inHook = new AsyncLocalStorage<true>();
  async function drain() {
    await finish();
    const hooks = atStop.map((stop) => () => inHook.run(true, stop));
    // a page's write heard by the time that no more are taken is still made, though it waits behind what its page said before it
    const last = [
      () => sockets.done(),
      writer.stop,
      () => sockets.done(),
      writer.done,
      () => teller.stop(),
      pages.stop,
    ];
    // one that fails keeps none of the others from stopping, nor the store from being let go
    const failed: unknown[] = [];
    for (const stop of [...hooks, ...last, () => store.close?.()])
      await Promise.try(stop).catch((e: unknown) => failed.push(e));
    if (failed.length) throw failed[0];
  }
  /** Answer what was said and asked for so far, and tell every page. */
  async function finish() {
    await sockets.done();
    await allFinished(docStore);
    await writer.done();
    await teller.tellAll();
  }

  const s = {
    /** The things in a doc now, as this person sees them. */
    read: async (me: Who, doc: string) => (await reader.readDoc(me, doc)).top as Thing[],
    /** The same, and they are told of its changes until it is closed. `onOpened` is given the things before any change is told:
     * what is awaited comes a moment later, and a change may come first. */
    open: async (me: Who, doc: string, onOpened?: (things: Thing[]) => void) =>
      (await subscriber.open(me, doc, undefined, ({ top }) => onOpened?.(top)))!.top,
    close: subscriber.close,
    /** Write to a doc as somebody. Answers what it changed in that doc, if they have it open, and what was told of the others as it was;
     * or throws the app's reason for refusing. */
    write: writer.write,
    /** Tell every page what code wrote straight to the database, not through a doc. */
    changed: teller.changed,

    /** The docs this person can read. */
    list: store.list,
    /** Whether a doc, as this person sees it, has a thing with this value in a field. */
    holds: store.holds,
    /** The `name` beside that value, or null. */
    called: store.called,
    hasView: store.hasView,
    hasAssembliesFor: store.hasAssembliesFor,

    /** Whose a link is, or null. A person's link opens pages, and an agent's opens the MCP endpoint. */
    whoHas: async (link: string | null | undefined, agent = false, tx?: unknown) => auth.whoHas(link, agent, tx),
    /** Who sent a request, or null. With `guest`, a link in its address counts too. */
    whoOf: async (req: BunRequest, guest = false) => (await auth.visitor(req, guest)).me,
    /** Whose page a socket is, or null if its link or session no longer opens anything. */
    whoIs: (ws: Socket) => pages.whoIs(ws),
    /** Whether any page takes a guest's link in its address. */
    guest: () => http.takesGuests() && auth.guests,
    publicFiles: () => publicFiles,

    /** Do something around every write that SQL can't do alone: `f(me, write, run)` runs the write itself. */
    around: (f: Around) => onSqlite("around()").around(f),
    /** Record something with every write, in the same transaction (`catboat/trail`). */
    recorded: (f: Recorded) => onSqlite("recorded()").recorded(f),
    /** Hear each page's messages before catboat does, and hear when each page goes. */
    hear: sockets.hear,

    store: docStore,
    /** The database, on SQLite. */
    get db() {
      return onSqlite("db").db;
    },
    unavailable: on.unavailable,
    /** The docs open now: whose, how many pages have each (`n`), and the `rev` they were last sent. */
    heard: () => [...openDocs.byKey.values()].map(({ who, doc, pages: n, rev }) => ({ who, doc, n, rev })),
    /** How many open docs haven't been told of the last write yet. */
    behind: () => openDocs.behind().length,
    /** Close every page's socket. Each comes back by itself. */
    closeAll: pages.closeAll,
    /** Do something when the server stops. */
    onStop: (f: () => void | Promise<void>) => void atStop.push(f),
    /** Stop: answer what pages and agents have said already, make the writes asked for, tell every page, then do what `onStop` was given.
     * What is asked for meanwhile, by that or by a page, is written and told too, and any write after it is refused. It is done once,
     * however often it is called. What `onStop` was given may call it too, and waits for all but the stop, which waits for that. */
    drain: () => (inHook.getStore() ? finish() : (draining ??= drain())),

    page: http.page,
    /** The app's other routes, to spread into `Bun.serve({ routes: { ...s.page("/", page), ...s.routes } })`. */
    routes: http.routes,
    websocket: sockets.websocket,
  };
  return Object.assign(s, oldNames(s));
}

// The names that `catboat()` had for its calls before every one of them answered a promise. They are kept for one version, for
// apps that use them, and go in 0.7 (`docs/open.md`, 646).

type Call = (...given: never[]) => Promise<unknown>;
type Renamed = "read" | "open" | "write" | "changed" | "list" | "holds" | "called" | "hasView" | "hasAssembliesFor";

/** A call that can't be kept, as it answered at once who somebody is. An app checks `s.who(link) == null` to turn people away, and a
 * promise is never null, so everyone would be let in. It throws instead, and says what to write in its place. */
export const gone = (name: string, now: string) => (): never => {
  throw new Error(`${name} is now ${now}, which answers a promise: await it`);
};

const oldNames = <S extends Record<Renamed | "whoHas" | "whoOf", Call>>(s: S) => ({
  /** @deprecated `read` */
  readAsync: s.read as S["read"],
  /** @deprecated `open` */
  openAsync: s.open as S["open"],
  /** @deprecated `write` */
  writeAsync: s.write as S["write"],
  /** @deprecated `changed` */
  changedAsync: s.changed as S["changed"],
  /** @deprecated `list` */
  listAsync: s.list as S["list"],
  /** @deprecated `holds` */
  holdsAsync: s.holds as S["holds"],
  /** @deprecated `called` */
  calledAsync: s.called as S["called"],
  /** @deprecated `hasView` */
  hasViewAsync: s.hasView as S["hasView"],
  /** @deprecated `hasAssembliesFor` */
  hasAssembliesForAsync: s.hasAssembliesFor as S["hasAssembliesFor"],
  /** @deprecated `whoHas` */
  whoAsync: s.whoHas as S["whoHas"],
  /** @deprecated `whoOf` */
  whoOfAsync: s.whoOf as S["whoOf"],
  /** @deprecated `whoHas`, awaited */
  who: gone("s.who(link)", "s.whoHas(link)") as (link: string | null | undefined, agent?: boolean) => never,
  /** @deprecated `whoIs`, awaited */
  current: gone("s.current(ws)", "s.whoIs(ws)") as (ws: unknown) => never,
});
