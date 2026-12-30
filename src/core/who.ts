// Who is asking. Everything read or written is read or written as somebody, their `who`, and an `Auth` answers every question
// the runtime loop has about them. The loop is always given one and never asks which kind it is: `everyone`, below, lets
// everybody in as one person, and `src/people/` has sign-in links, and sessions from a provider.
import type { BunRequest, ServerWebSocket } from "bun";

import { runAsync, runSync, type Step, waitFor } from "./in-write.ts";
import {
  both,
  type Invalidation,
  type MaybePromise,
  merge,
  type Moment,
  NOTHING,
  type OnStore,
  type Who,
  written,
} from "./store.ts";
import { FencedError } from "./write.ts";

/** A page's websocket, and what is known about the page. */
export type Socket = ServerWebSocket<{
  /** The link or session it came with, as the database has it: sealed, if links are. */
  link: string;
  who: Who;
  /** The docs it has open. */
  docs: string[];
  /** Why it isn't let in, if it isn't. */
  no?: string;
  /** Whether it is a guest's, whose link is in its address. */
  guest?: boolean;
  /** The new link its own write gave it, for when the one it came with stops working. */
  next?: string;
}>;

/** Who sent a request, and the link or session they sent (`token`), also as the database has it (`kept`). */
export type Visitor = { me: Who | null; token: string; kept: string; isGuest: boolean };

/** The pages that came by one link or session, so that signing out can close them. */
export type CameBy = { some: (kept: string) => boolean; shut: (kept: string) => void };

export type Auth = {
  /** Who sent a request. With `guest`, a link in its address counts too. */
  visitor: (req: BunRequest, guest: boolean) => Promise<Visitor>;
  /** Whose page this is now, or null if it is to be closed. It is asked at each message, and before each change is sent. On
   * SQLite this and `whoHas` answer at once, as they are asked inside a write. */
  current: (ws: Socket, tx?: unknown) => MaybePromise<Who | null>;
  /** Whose a link is. A person's opens pages, and an agent's opens the MCP endpoint. */
  whoHas: (link: string | null | undefined, agent?: boolean, tx?: unknown) => MaybePromise<Who | null>;
  /** Whether a write may have changed who anybody is. */
  mayChange: (what: Invalidation) => MaybePromise<boolean>;
  /** The new link of somebody whose own write replaced the one they came with. The page isn't to be closed for that, so: as the write
   * is made, the store asks for the new link and it is kept on the page (`data.next`, by `renew` in `writing.ts`). When the
   * pages are next checked, the old link opens nothing, and the page goes on with that one (`checkApart`). */
  renewed: (who: Who, tx?: unknown) => MaybePromise<string | null>;
  /** A page was loaded with this link or session. */
  loaded: (token: string) => void | Promise<void>;
  /** A page wrote something. */
  wrote: (ws: Socket) => void;
  /** What a page is closed with when its link or session stops working. */
  shut: readonly [code: number, why: string];
  /** What a page that came with no link or session is told. */
  uninvited: string;
  /** Whether a guest page takes a link in its address. */
  guests: boolean;
  /** Whether there is a page to sign in at, `/sign-in`. */
  signsIn: boolean;
  /** The routes to sign in and out. */
  routes: (cameBy: CameBy) => {
    "/in/:link": (req: BunRequest<"/in/:link">) => Response | Promise<Response>;
    "/out": (req: BunRequest<"/out">) => Response | Promise<Response>;
  };
};

/** Makes an `Auth`, given the store it may ask. */
export type AuthOn = (on: OnStore) => Auth;

/** Lets every page and every agent in, as one person. */
export const everyone =
  (who: Who = 1): AuthOn =>
  () => {
    const home = () => Response.redirect("/", 303);
    return {
      visitor: async () => ({ me: who, token: "", kept: "", isGuest: false }),
      current: () => who,
      whoHas: () => who,
      mayChange: () => false,
      renewed: () => null,
      loaded() {},
      wrote() {},
      shut: [4401, "This page is closed."],
      uninvited: "",
      guests: false,
      signsIn: false,
      routes: () => ({ "/in/:link": home, "/out": home }),
    };
  };

// The pages open now, one for each websocket. This closes a page once its link or session no longer opens anything, before it
// is told of another change; and it keeps, in the database, who is here (`present`), for an app's views to read.

/** Whether a page has gone, or is closing. */
export const isGone = (ws: Socket) => ws.readyState > WebSocket.OPEN;

/** What closes a page, if it is to be closed. */
type Closing = (() => void) | undefined;

export type Pages = ReturnType<typeof createPages>;

export function createPages(
  { docStore, store, sqlite, local, unavailable }: OnStore,
  { current, mayChange, shut }: Auth,
) {
  const { presence } = store;
  // whoever was here when the last server stopped isn't now
  if (presence && local) local.db.run(`delete from catboat_present`);

  const pages = new Set<Socket>();
  const hasPageOpen = (who: Who) => pages.values().some((ws) => String(ws.data.who) === String(who));

  /** What was written since every page was last checked, as far as this process knows. */
  let unchecked = NOTHING;
  const note = (what: Invalidation) => void (unchecked = merge(unchecked, what));
  const unwatch = docStore.watch((tables, what) => note(written(tables, what)));

  /** Whether a page may have been shut out since they were all checked. What code wrote straight to a store of this process's own may
   * not have been taken note of yet, and then nobody knows. */
  const maySomeBeShut = () => pages.size > 0 && (local?.touched.isUnchanged() === false || mayChange(unchecked));

  /** Begin to ask after every page: it answers how to find, at a moment that begins after this, those whose link or session opens
   * nothing then. What that answers closes them, to be done before anything read at that moment is sent. Where other servers write
   * too, a page may have been shut out by a write that isn't heard of yet, so there all are asked after each time. One that comes
   * meanwhile isn't: its link may be newer than the moment. */
  function askAfterAll(): (at: Moment) => Step<() => void> {
    const here = [...pages].filter((ws) => !isGone(ws)).map((ws) => ({ ws, link: ws.data.link }));
    return function* (at) {
      if (local && !(yield* waitFor(maySomeBeShut()))) return () => {};
      unchecked = NOTHING;
      const closings = yield* checkApart(at, here);
      return () => closings.forEach((close) => close?.());
    };
  }

  /** Check some pages, apart from what else is asked at that moment. An app's own SQL may fail for one of them, and PostgreSQL then
   * answers nothing about the others, so each is asked after by itself. */
  function* checkApart(at: Moment, some: { ws: Socket; link: string }[]): Step<Closing[]> {
    let closings: Closing[] = [];
    try {
      yield* waitFor(
        at.apart(function* ({ tx }) {
          const asked = some.map(({ ws, link }) => check(ws, link, tx));
          closings = sqlite ? asked.map(runSync) : yield* waitFor(Promise.all(asked.map(runAsync)));
        }),
      );
    } catch (e) {
      if (some.length === 1) return [closings[0] ?? (() => closeToRetry(some[0]!.ws, e))];
      closings = [];
      for (const one of some) closings.push(...(yield* checkApart(at, [one])));
    }
    return closings;
  }

  /** Whether a page may still be sent what was just read for it. If not it is closed. */
  async function isStillIn(ws: Socket): Promise<boolean> {
    if (!isGone(ws)) (await runAsync(check(ws, ws.data.link)))?.();
    return !isGone(ws);
  }

  /** Whose page a socket is, or null if its link or session no longer opens anything. A page whose own write replaced its link
   * goes on with the new one (`next`), which whoever asks first puts in its place, for the others too. That may come again as it is
   * asked, so it is asked for as long as the page has another link than the one it was asked by. */
  const whoIs = (ws: Socket, tx?: unknown): Promise<Who | null> => runAsync(whose(ws, tx));
  function* whose(ws: Socket, tx?: unknown): Step<Who | null> {
    for (;;) {
      const { link } = ws.data;
      const who = yield* waitFor(current(ws, tx));
      if (who != null) return who;
      const { next } = ws.data;
      if (next) {
        ws.data.next = undefined;
        ws.data.link = next;
      }
      if (ws.data.link === link) return null;
    }
  }

  /** Answers what closes a page that came by `link`, if it is to be closed. One that can't be checked is, and comes back; and so is one
   * that has another link by now, which may be newer than what is asked. */
  function* check(ws: Socket, link: string, tx?: unknown): Step<Closing> {
    try {
      if ((yield* whose(ws, tx)) == null) return () => ws.close(...(ws.data.link === link ? shut : NOT_ASKED));
    } catch (e) {
      return () => closeToRetry(ws, e);
    }
  }

  /** Close a page whose link couldn't be checked. It comes back, and opens its docs again. */
  function closeToRetry(ws: Socket, e: unknown) {
    if (e instanceof FencedError) return ws.close(...LEASE_LOST);
    console.error("a page couldn't be checked:", (e as Error).message);
    ws.close(...NOT_ASKED);
  }

  /** A page has come. Answers whether other pages are still to be told that somebody is here. */
  function add(ws: Socket) {
    const isTheirFirst = !hasPageOpen(ws.data.who);
    pages.add(ws);
    return isTheirFirst && setPresent(ws, true);
  }
  /** A page has gone. Answers whether other pages are still to be told that somebody left. */
  const remove = (ws: Socket) => pages.delete(ws) && !hasPageOpen(ws.data.who) && setPresent(ws, false);

  /** Record whether somebody is here. Answers whether that is still to be told: on PostgreSQL the database says it to every
   * server. */
  function setPresent(ws: Socket, isHere: boolean): boolean {
    if (!presence || unavailable()) return false;
    store.present(both(ws.data.who)[0], isHere).catch((e) => {
      if (e instanceof FencedError) ws.close(...LEASE_LOST);
      else console.error("who is here couldn't be kept:", (e as Error).message);
    });
    return !!local;
  }

  const closeAll = (code: number = LEASE_LOST[0], reason: string = LEASE_LOST[1]) => {
    for (const ws of [...pages]) ws.close(code, reason);
  };

  const cameBy: CameBy = {
    some: (link) => pages.values().some((ws) => !ws.data.guest && ws.data.link === link),
    shut(link) {
      for (const ws of [...pages]) if (!ws.data.guest && ws.data.link === link) ws.close(...shut);
    },
  };

  return {
    whoIs,
    isStillIn,
    note,
    maySomeBeShut,
    askAfterAll,
    closeToRetry,
    stop: unwatch,
    add,
    remove,
    closeAll,
    cameBy,
  };
}

// What a page's websocket is closed with. After 4401 the page says why and stays closed. After any other it comes back.

export const LEASE_LOST = [1001, "Store lease lost: reconnect."] as const;
export const NOT_ASKED = [1011, "The store couldn't be asked: come back."] as const;
export const OUT_OF_DATE = [4401, "This page is from before an update: load it again."] as const;
