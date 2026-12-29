// The pages open now, one for each websocket. This closes a page once its link or session no longer opens anything, before it
// is told of another change; and it keeps, in the database, who is here (`present`), for an app's views to read.
import { runAsync, runSync, type Step, waitFor } from "../../store/in-write.ts";
import { type Invalidation, merge, NOTHING, written } from "../../store/invalidation.ts";
import { both, type Moment, type Who } from "../../store/store.ts";
import { FencedError } from "../../store/write.ts";
import type { OnStore } from "../store-kind.ts";
import type { Auth, CameBy, Socket } from "./auth.ts";
import { LEASE_LOST, NOT_ASKED } from "./close-codes.ts";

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
