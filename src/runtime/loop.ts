// The runtime loop on the server (docs/spec.md), its steps put together. A doc is a view, `doc_<first word> (who, doc, kind,
// key, fields)`: reading it is a select, and writing it an insert, update or delete on the same view, which its triggers
// answer. After a write, whoever has a doc open that reads a table it changed is told what changed in it.
//
// What an app adds plugs in here, and nowhere else: `auth`, who comes in; `around` and `recorded`, what is done with each
// write; `hear`, a message of a page's that isn't the loop's; and `onStop`.
import type { BunRequest } from "bun";

import type { Around, DocStore, Recorded, Who } from "../store/store.ts";
import { oldNames } from "./old-names.ts";
import type { Thing } from "./read/json.ts";
import { queryOn } from "./read/query.ts";
import { pageRoutes } from "./routes.ts";
import { socketsOn } from "./socket/socket.ts";
import { subscribing } from "./socket/subscribe.ts";
import { writingTo } from "./socket/write.ts";
import { onStore } from "./store-kind.ts";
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
  relay?: (change: Told) => void | Promise<void>;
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
  const { store } = on;
  const auth = authOn(on);

  const query = queryOn(on);
  const docs = openDocs(on, query);
  const pages = pagesOn(on, auth);
  const publisher = publishing(docs, relay);
  const teller = telling(on, docs, pages, publisher);
  const subscriber = subscribing(on, query, docs, publisher, teller);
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
    if (!on.sqlite) throw new Error(`${what} requires a store on SQLite`);
    return on.sqlite;
  };
  const stoppers: (() => void | Promise<void>)[] = [];

  const s = {
    /** What is in a doc now, as someone sees it. */
    read: async (me: Who, doc: string) => (await query.whole(me, doc)).top as Thing[],
    /** The same, and its changes are told from here on, until it is closed. */
    open: async (me: Who, doc: string) => (await subscriber.open(me, doc))!.top,
    close: subscriber.close,
    /** Write to a doc as someone, and answer what was told of it. Refused, it throws the app's words. */
    write: writing,
    /** Tell every page what was written straight to the database, not through a doc. */
    changed: teller.changed,

    /** The docs someone can read; whether one, as they see it, has a thing with this value in its fields (who sees a file's
     * name may have it); and the `name` said beside that value, or null. */
    list: store.list,
    holds: store.holds,
    called: store.called,
    hasView: store.hasView,
    hasAssembliesFor: store.hasAssembliesFor,

    /** Whose a link is: a person's opens a page, an agent's the door. */
    whoHas: async (link: string | null | undefined, agent = false, tx?: unknown) => auth.whoHas(link, agent, tx),
    /** Who a request comes in as; a guest's link in its address counts where `guest`. */
    whoOf: async (req: BunRequest, guest = false) => (await auth.visitor(req, guest)).me,
    /** Who a page is now, or null if its link or session opens nothing. */
    whoIs: async (ws: Socket) => auth.current(ws),
    /** Whether any page takes a guest's link in its address. */
    guest: () => http.takesGuests() && auth.guests,
    publicFiles: () => publicFiles,

    /** Do something around each write that SQL can't do alone: `f(me, write, run)` runs the write itself. */
    around: (f: Around) => onSqlite("around()").around(f),
    /** Do something with each write, kept with it (`catboat/trail`). */
    recorded: (f: Recorded) => onSqlite("recorded()").recorded(f),
    /** Hear each page's messages before catboat does, and each page go. */
    hear: sockets.hear,

    store: docStore,
    /** The database, on SQLite. */
    get db() {
      return onSqlite("db").db;
    },
    unavailable: on.unavailable,
    /** The docs open now, each with how many pages have it and the `rev` they were last told; and how many of them are
     * behind what has been written. */
    heard: () => [...docs.opened.values()].map(({ who, doc, n, rev }) => ({ who, doc, n, rev })),
    behind: () => docs.behind().length,
    /** Close every page's socket; it comes back. */
    closeAll: pages.closeAll,
    /** Do something as the server stops. */
    onStop: (f: () => void | Promise<void>) => void stoppers.push(f),
    /** Stop: finish what is being told, then do each of those once. */
    drain: async () => {
      await teller.stop();
      for (const f of stoppers.splice(0)) await f();
      await store.close?.();
    },

    page: http.page,
    /** The app's other routes, to spread into `Bun.serve({ routes: { ...s.page("/", page), ...s.routes } })`. */
    routes: http.routes,
    websocket: sockets.websocket,
  };
  return Object.assign(s, oldNames(s));
}
