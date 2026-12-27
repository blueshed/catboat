// The runtime loop on the server (docs/spec.md), its steps put together. A doc is a view, `doc_<first word> (who, doc, kind,
// key, fields)`: reading it is a select, and writing it an insert, update or delete on the same view, which its triggers
// answer. After a write, whoever has a doc open that reads a table it changed is told what changed in it.
//
// What an app adds plugs in here, and nowhere else: `auth`, who comes in; `around` and `recorded`, what is done with each
// write; `hear`, a message of a page's that isn't the loop's; and `onStop`.
import type { BunRequest } from "bun";

import { now, of, soon, type Step } from "../store/step.ts";
import type { Around, DocStore, Recorded, Who } from "../store/store.ts";
import type { Write } from "../store/write.ts";
import { onStore } from "./on-store.ts";
import type { Thing } from "./read/json.ts";
import { queryOn } from "./read/query.ts";
import { pageRoutes } from "./routes.ts";
import { socketsOn } from "./socket/socket.ts";
import { subscribing } from "./socket/subscribe.ts";
import { writingTo } from "./socket/write.ts";
import type { Told } from "./tell/compare.ts";
import { openDocs } from "./tell/delta.ts";
import { publishing } from "./tell/publish.ts";
import { telling } from "./tell/tell.ts";
import { type AuthOn, everyone, type Socket } from "./who/auth.ts";
import { pagesOn } from "./who/pages.ts";

export type LoopOptions = {
  /** Who comes in. */
  auth?: AuthOn;
  /** Given every change in place of the pages. */
  relay?: (change: Told) => void;
  /** Whether the server can't answer just now: its routes say `503`, and its sockets close to come back. */
  unavailable?: () => boolean;
  /** Whether a file `anyone` may have is given without a link (`catboat/files`). */
  publicFiles?: boolean;
};

export type Catboat = ReturnType<typeof loop>;

/** The server's side of an app: `routes`, `page` and `websocket` for `Bun.serve`, and reading and writing docs from code. */
export function loop(
  docStore: DocStore,
  { auth: authOn = everyone(), relay, unavailable: isDown = () => false, publicFiles = false }: LoopOptions = {},
) {
  const on = onStore(docStore, isDown);
  const { store, sqlite, local, run, unavailable } = on;
  const auth = authOn(on);

  const query = queryOn(on);
  const docs = openDocs(on, query);
  const pages = pagesOn(on, auth);
  const publisher = publishing(on, docs, relay);
  const teller = telling(on, docs, pages, publisher);
  const subscriber = subscribing(on, query, docs, pages, publisher, teller);
  const writing = writingTo(on, auth, teller);
  const sockets = socketsOn(on, {
    auth,
    pages,
    open: subscriber.open,
    close: subscriber.close,
    by: publisher.by,
    changed: teller.changed,
    write: writing,
  });
  const http = pageRoutes(on, { auth, cameBy: pages.cameBy, fill: subscriber.fill, live: sockets.live });

  const onSqlite = (what: string) => {
    if (!sqlite) throw new Error(`${what} requires a store on SQLite`);
    return sqlite;
  };
  const atOnce = <T>(step: Step<T>): T => (onSqlite("without `Async` this"), now(step));
  const later = async <T>(step: Step<T>): Promise<T> => run(step);
  const stoppers: (() => void | Promise<void>)[] = [];

  const write = (me: Who, msg: Write, by?: Socket, link?: string) => {
    if (!local) throw new Error("use writeAsync() on this store: it keeps a write later");
    return now(writing(me, msg, by, link));
  };
  /** What is in a doc now, read once; and the same, its changes told from here on. */
  function* read(me: Who, doc: string): Step<Thing[]> {
    return (yield* query.whole(me, doc)).top;
  }
  function* open(me: Who, doc: string): Step<Thing[]> {
    return (yield* subscriber.open(me, doc))!.top;
  }

  return {
    /** Do something around each write that SQL can't do alone: `f(me, write, run)` runs the write itself. */
    around: (f: Around) => onSqlite("around()").around(f),
    /** Do something with each write, kept with it (`catboat/trail`). */
    recorded: (f: Recorded) => onSqlite("recorded()").recorded(f),
    /** Hear each page's messages before catboat does, and each page go. */
    hear: sockets.hear,
    /** Tell every page what was written straight to the database, not through a doc. */
    changed: teller.changed,
    /** The same, answered once they are told. */
    changedAsync: teller.changedAsync,
    /** How many open docs are behind what has been written. */
    behind: () => docs.behind().length,
    /** The docs open now, each with how many pages have it and the `rev` they were last told. */
    heard: () => [...docs.opened.values()].map(({ who, doc, n, rev }) => ({ who, doc, n, rev })),
    /** Do something as the server stops. */
    onStop: (f: () => void | Promise<void>) => void stoppers.push(f),
    /** Stop: finish what is being told, then do each of those once. */
    drain: async () => {
      await teller.stop();
      for (const f of stoppers.splice(0)) await f();
      await store.close?.();
    },
    /** The database, on SQLite. */
    get db() {
      return onSqlite("db").db;
    },
    store: docStore,
    unavailable,
    /** Close every page's socket; it comes back. */
    closeAll: pages.closeAll,
    /** Whose a link is: a person's opens a page, an agent's the door. */
    who: (link: string | null | undefined, agent = false) => atOnce(auth.whoHas(link, agent)),
    whoAsync: (link: string | null | undefined, agent = false, tx?: unknown) => later(auth.whoHas(link, agent, tx)),
    /** Who a request comes in as; a guest's link in its address counts where `guest`. */
    whoOfAsync: async (req: BunRequest, guest = false) => (await run(auth.visitor(req, guest))).me,
    /** Who a page is now, or null if its link or session opens nothing. */
    current: (ws: Socket) => atOnce(auth.current(ws)),
    /** Whether any page takes a guest's link in its address. */
    guest: () => http.takesGuests() && auth.guests,
    publicFiles: () => publicFiles,
    /** The docs someone can read. */
    list: (me: Who) => atOnce(of(store.list(me))),
    listAsync: (me: Who) => later(of(store.list(me))),
    /** Whether a doc, as someone sees it, has a thing with this value in its fields: who sees a file's name may have it. */
    holdsAsync: (me: Who, doc: string, value: string) => later(of(store.holds(me, doc, value))),
    /** The `name` said beside a value in the same fields, or null. */
    calledAsync: (me: Who, doc: string, value: string) => later(of(store.called(me, doc, value))),
    hasViewAsync: (doc: string) => later(of(store.hasView(doc))),
    hasAssembliesForAsync: (me: Who) => later(of(store.hasAssembliesFor(me))),
    /** What is in a doc now, as someone sees it. */
    read: (me: Who, doc: string) => atOnce(read(me, doc)),
    readAsync: (me: Who, doc: string) => later(read(me, doc)),
    /** The same, and its changes are told from here on, until it is closed. */
    open: (me: Who, doc: string) => atOnce(open(me, doc)),
    openAsync: (me: Who, doc: string) => later(open(me, doc)),
    close: subscriber.close,
    write,
    writeAsync: async (me: Who, msg: Write, by?: Socket, link?: string) =>
      local ? write(me, msg, by, link) : soon(writing(me, msg, by, link)),
    page: http.page,
    /** The app's other routes, to spread into `Bun.serve({ routes: { ...s.page("/", page), ...s.routes } })`. */
    routes: http.routes,
    websocket: sockets.websocket,
  };
}
