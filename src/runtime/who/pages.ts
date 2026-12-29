// The pages open now, one for each websocket. This closes a page once its link or session no longer opens anything, before it
// is told of another change; and it keeps, in the database, who is here (`present`), for an app's views to read.
import { EVERYTHING, type Invalidation, isAny, merge, NOTHING, written } from "../../store/invalidation.ts";
import { both, type Who } from "../../store/store.ts";
import { FencedError } from "../../store/write.ts";
import type { OnStore } from "../store-kind.ts";
import type { Auth, CameBy, Socket } from "./auth.ts";
import { LEASE_LOST, NOT_ASKED } from "./close-codes.ts";

/** Whether a page has gone, or is closing. */
export const isGone = (ws: Socket) => ws.readyState > WebSocket.OPEN;

export type Pages = ReturnType<typeof createPages>;

export function createPages({ docStore, store, local, unavailable }: OnStore, { current, mayChange, shut }: Auth) {
  const { presence } = store;
  // whoever was here when the last server stopped isn't now
  if (presence && local) local.db.run(`delete from catboat_present`);

  const pages = new Set<Socket>();
  const hasPageOpen = (who: Who) => pages.values().some((ws) => String(ws.data.who) === String(who));

  /** Whether `closeShutOut` is at work. A page that goes while it is doesn't tell the others itself: it sets
   * `someoneLeftMeanwhile`, and `closeShutOut` checks everyone once more and then answers with what that wrote. */
  let isChecking = false;
  let someoneLeftMeanwhile = false;

  /** Close every page whose link or session no longer opens anything. A page that can't be checked is closed, and comes back.
   * If any went, answers what was written to a store of this process's own since the last telling: who is here, and what code
   * wrote straight to it by then. That is taken before those left are checked again, as it may shut out one of them. */
  async function closeShutOut(what = EVERYTHING): Promise<Invalidation> {
    if (!pages.size || !(await mayChange(what))) return NOTHING;
    let taken = NOTHING;
    const take = () => {
      if (someoneLeftMeanwhile && local) taken = merge(taken, local.touched.takeChanges());
      someoneLeftMeanwhile = false;
    };
    isChecking = true;
    try {
      // an app may let somebody in only while another is here, so when one page goes the rest are checked again
      do {
        take();
        await checkAll();
      } while (someoneLeftMeanwhile);
    } catch (e) {
      retryAll(e);
      take(); // and none is left to check
    } finally {
      isChecking = false;
    }
    return taken;
  }

  async function checkAll() {
    unchecked = NOTHING;
    const all = [...pages].filter((ws) => !isGone(ws));
    await store.read(async (tx) => {
      const [moment] = await Promise.all([store.moments?.now(tx), ...all.map((ws) => check(ws, tx))]);
      checkedAt = moment;
    });
  }
  const retryAll = (e: unknown) => {
    for (const ws of [...pages]) closeToRetry(ws, e);
  };

  /** What was written since every page was last checked, as far as this process knows. */
  let unchecked = NOTHING;
  /** The moment that nobody was shut out at, where other servers write too. */
  let checkedAt: string | undefined;
  const unwatch = docStore.watch((tables, what) => void (unchecked = merge(unchecked, written(tables, what))));

  /** Whether `unchecked` has everything that was written by the time the docs were read. */
  function isAllHeard(readAt: string | undefined): boolean {
    if (local) return local.touched.isUnchanged();
    if (!store.moments) return true;
    return !!checkedAt && !!readAt && store.moments.isAllHeard(checkedAt, readAt);
  }

  /** Close every page that has been shut out since the pages were last checked. Docs have been read since then, and what they say
   * may have been written after: so this comes between the reading and the sending. Where that may hold a write
   * that hasn't been heard of, another server's say, every page is asked after. `readAt` is the moment they were read at, where
   * that is known. */
  async function closeShutOutSince(readAt?: string): Promise<void> {
    const what = isAllHeard(readAt) ? unchecked : EVERYTHING;
    if (!pages.size) return;
    if (isAny(what) && (await mayChange(what))) await checkAll().catch(retryAll);
    else if (readAt) checkedAt = readAt;
  }

  /** Whether a page may still be sent what was just read for it. If not it is closed. */
  async function isStillIn(ws: Socket): Promise<boolean> {
    if (!isGone(ws)) await check(ws);
    return !isGone(ws);
  }

  /** Whose page a socket is, or null if its link or session no longer opens anything. A page whose own write replaced its link
   * goes on with the new one (`next`), which whoever asks first puts in its place, for the others too. That may come again as it is
   * asked, so it is asked for as long as the page has another link than the one it was asked by. */
  async function whoIs(ws: Socket, tx?: unknown): Promise<Who | null> {
    for (;;) {
      const { link } = ws.data;
      const who = await current(ws, tx);
      if (who != null) return who;
      const { next } = ws.data;
      if (next) {
        ws.data.next = undefined;
        ws.data.link = next;
      }
      if (ws.data.link === link) return null;
    }
  }

  async function check(ws: Socket, tx?: unknown): Promise<void> {
    try {
      if ((await whoIs(ws, tx)) == null) ws.close(...shut);
    } catch (e) {
      closeToRetry(ws, e);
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
   * server, and `closeShutOut` tells what it changed itself. */
  function setPresent(ws: Socket, isHere: boolean): boolean {
    if (!presence || unavailable()) return false;
    store.present(both(ws.data.who)[0], isHere).catch((e) => {
      if (e instanceof FencedError) ws.close(...LEASE_LOST);
      else console.error("who is here couldn't be kept:", (e as Error).message);
    });
    if (!local) return false;
    someoneLeftMeanwhile ||= isChecking;
    return !isChecking;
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
    closeShutOut,
    closeShutOutSince,
    closeToRetry,
    stop: unwatch,
    add,
    remove,
    closeAll,
    cameBy,
  };
}
