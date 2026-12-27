// catboat. A doc is a view, `doc_<first word> (who, doc, kind, key, fields)`: reading it is a select, and writing it an
// insert, update or delete on the same view, which its triggers answer. `link (token, who, agent)` says who a link
// opens a page as: a person or guest (agent 0), or an agent (agent 1). After a write, whoever has a doc open that reads
// a table it changed is told what changed in it.
import { Database } from "bun:sqlite";

import type { BunRequest, ServerWebSocket } from "bun";

import type { Said, Thing } from "./runtime/changes.ts";
import { openDocs } from "./runtime/delta.ts";
import { onStore } from "./runtime/on-store.ts";
import { pagesOn } from "./runtime/pages.ts";
import { publishing } from "./runtime/publish.ts";
import { queryOn } from "./runtime/query.ts";
import { pageRoutes } from "./runtime/serve-page.ts";
import { socketsOn } from "./runtime/socket.ts";
import { subscribing } from "./runtime/subscribe.ts";
import { telling } from "./runtime/tell.ts";
import { whoComesIn } from "./runtime/who.ts";
import { writingTo } from "./runtime/write.ts";
import { NO_LINK } from "./store/seal.ts";
import { sqliteDocStore, usesAccounts } from "./store/sqlite.ts";
import { now, of, soon, type Step } from "./store/step.ts";
import {
  ANYONE,
  type Around,
  both,
  type DocStore,
  No,
  type PatchOp,
  type Recorded,
  Unchanged,
  viewOf,
  type Who,
  type Write,
} from "./store/store.ts";

export { here, secure } from "./runtime/serve-page.ts";
export { OPEN } from "./runtime/socket.ts";
export { ANYONE, type Around, both, No, type PatchOp, type Recorded, Unchanged, viewOf, type Who, type Write };

/** Who a browser's session is, where people sign in with accounts in place of links (`catboat/sign-in`). It is asked at
 * every message and before each change is told, so it answers from the store; what waits on another service is in
 * `routes`. */
export type Provider = {
  /** The name of the cookie a session is in. */
  cookie: string;
  /** Whose a session is now, or null. */
  who(session: string): Who | null;
  /** The same, where the store is PostgreSQL; `tx` is a transaction already open. */
  whoAsync?(session: string, tx?: unknown): Promise<Who | null>;
  /** End a session. Its pages are closed whatever this does. */
  out?(session: string): void | Promise<void>;
  /** A session was used: a page was loaded, or a write kept. */
  touch?(session: string): void | Promise<void>;
  /** Where people sign in, added to the app's routes. One of these may answer `/in/:link`, which opens nothing without
   * it; none replaces `/out` or `/live`. */
  routes?: Record<string, (req: BunRequest) => Response | Promise<Response>>;
};
/** A page's socket: the link or session it came with, as it is kept; who that is; and the docs it has open. `no` is why it
 * isn't let in. `next` is the link its own write gave it, for when the one it came with opens nothing. */
export type Socket = ServerWebSocket<{
  link: string;
  who: Who;
  docs: string[];
  no?: string;
  guest?: boolean;
  next?: string;
}>;
export type CatboatOptions = {
  /** Whether a guest page takes a link in its address, `?link=…` (as `GUEST_LINKS` says: yes, unless `0`). */
  guestLinks?: boolean;
  /** Whether a file `anyone` may have is given without a link (as `PUBLIC_FILES` says: yes, unless `0`). */
  publicFiles?: boolean;
  /** Whether the server can't answer just now: its routes say `503`, and its sockets close to come back. */
  unavailable?: () => boolean;
};
/** What is told of one thing, to whoever has the doc open. */
export type Told = Said & { who: Who; doc: string };

export type Catboat = ReturnType<typeof catboat>;

/** A part that hears each page's messages before catboat does. Answering true, the message was its own. */
export type Hearer = {
  message: (ws: Socket, m: Record<string, unknown>, me: Who) => boolean | Promise<boolean>;
  close: (ws: Socket) => void;
};

const envFlag = (name: string) => !["0", "false"].includes(process.env[name]?.trim().toLowerCase() ?? "");

export const USES_ACCOUNTS = "This store uses accounts (AUTH): refusing to start in link mode";
/** Stop where a store's people sign in with accounts and the server would let them in by link. */
export function refuseLinkModeOnAccountStore(db: Database, hasProvider: boolean) {
  if (!hasProvider && usesAccounts(db)) throw new Error(USES_ACCOUNTS);
}

/** The server's side of an app: `routes`, `page` and `websocket` for `Bun.serve`, and reading and writing docs from code.
 * With a `secret`, links are kept sealed; `members(db, sql, { secret })` has said it already. A `provider` signs people
 * in in place of links. `relay` is given every change in place of the pages (an assembly's preview). */
export function catboat(
  source: Database | DocStore,
  secret?: string,
  provider?: Provider,
  relay?: (change: Told) => void,
  options: CatboatOptions = {},
) {
  const allowGuests = options.guestLinks ?? envFlag("GUEST_LINKS");
  const allowPublicFiles = options.publicFiles ?? envFlag("PUBLIC_FILES");
  const docStore: DocStore = source instanceof Database ? sqliteDocStore(source, { secret }) : source;
  const on = onStore(docStore, () => options.unavailable?.() ?? false);
  const { store, sqlite, local, run, unavailable } = on;
  const onSqlite = (what: string) => {
    if (!sqlite) throw new Error(`${what} requires a store on SQLite`);
    return sqlite;
  };
  const atOnce = <T>(step: Step<T>): T => (onSqlite("without `Async` this"), now(step));
  const later = async <T>(step: Step<T>): Promise<T> => run(step);

  if (provider) {
    // a cookie no browser would keep signs nobody in: Bun says so of its name now
    new Bun.Cookie(provider.cookie, "");
  } else {
    if (store.hasAccountMode) throw new Error(USES_ACCOUNTS);
    if (!store.hasValidLink) throw new Error(NO_LINK);
  }
  const hasSignIn = !!provider?.routes?.["/sign-in"];
  const SHUT = [
    4401,
    hasSignIn ? "Sign in to come in." : provider ? "Your session ended." : "That link opens nothing.",
  ] as const;
  const stoppers: (() => void | Promise<void>)[] = [];

  const people = whoComesIn(on, provider, allowGuests);
  const { whoHas, visitor, current } = people;
  const query = queryOn(on);
  const docs = openDocs(on, query);
  const pages = pagesOn(on, { ...people, provider, shut: SHUT });
  const publisher = publishing(on, docs, relay);
  const teller = telling(on, docs, pages, publisher);

  const subscriber = subscribing(on, query, docs, pages, publisher, teller);
  const writing = writingTo(on, people, teller, provider);
  const sockets = socketsOn(on, {
    visitor,
    current,
    open: subscriber.open,
    close: subscriber.close,
    provider,
    shut: SHUT,
    pages,
    by: publisher.by,
    changed: teller.changed,
    write: writing,
  });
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
  const http = pageRoutes({
    provider,
    up: on,
    run,
    visitor,
    whoHas,
    fill: subscriber.fill,
    shut: SHUT[1],
    endSession: pages.endSession,
    live: sockets.live,
  });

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
    who: (link: string | null | undefined, agent = false) => atOnce(whoHas(link, agent)),
    whoAsync: (link: string | null | undefined, agent = false, tx?: unknown) => later(whoHas(link, agent, tx)),
    /** Who a request comes in as; a guest's link in its address counts where `guest`. */
    whoOfAsync: async (req: BunRequest, guest = false) => (await run(visitor(req, guest))).me,
    /** Who a page is now, or null if its link or session opens nothing. */
    current: (ws: Socket) => atOnce(current(ws)),
    /** Whether any page takes a guest's link in its address. */
    guest: () => http.takesGuests() && allowGuests,
    publicFiles: () => allowPublicFiles,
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
