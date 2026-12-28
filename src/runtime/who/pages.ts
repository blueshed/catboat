// The pages open now, one for each websocket. This closes a page once its link or session no longer opens anything, before it
// is told of another change; and it keeps, in the database, who is here (`present`), for an app's views to read.
import { EVERYTHING } from "../../store/invalidation.ts";
import { both, type Who } from "../../store/store.ts";
import { FencedError } from "../../store/write.ts";
import type { OnStore } from "../store-kind.ts";
import type { Auth, CameBy, Socket } from "./auth.ts";
import { LEASE_LOST, NOT_ASKED } from "./close-codes.ts";

/** Whether a page has gone, or is closing. */
export const isGone = (ws: Socket) => ws.readyState > WebSocket.OPEN;

export type Pages = ReturnType<typeof createPages>;

export function createPages({ store, local, unavailable }: OnStore, { current, mayChange, shut }: Auth) {
  const { presence } = store;
  // whoever was here when the last server stopped isn't now
  if (presence && local) local.db.run(`delete from catboat_present`);

  const pages = new Set<Socket>();
  const hasPageOpen = (who: Who) => pages.values().some((ws) => String(ws.data.who) === String(who));

  /** Whether `closeShutOut` is at work. A page that goes while it is doesn't tell the others itself: it sets
   * `someoneLeftMeanwhile`, and `closeShutOut` checks everyone once more and then answers that somebody left. */
  let isChecking = false;
  let someoneLeftMeanwhile = false;

  /** Close every page whose link or session no longer opens anything, and answer whether anybody left. A page that can't be
   * checked is closed, and comes back. */
  async function closeShutOut(what = EVERYTHING): Promise<boolean> {
    if (!pages.size || !(await mayChange(what))) return false;
    let anyLeft = false;
    isChecking = true;
    try {
      // an app may let somebody in only while another is here, so when one page goes the rest are checked again
      do {
        someoneLeftMeanwhile = false;
        const all = [...pages];
        await store.read(async (tx) => {
          // side by side, so that a store can ask for all of them at once
          await Promise.all(all.filter((ws) => !isGone(ws)).map((ws) => check(ws, tx)));
        });
        anyLeft ||= someoneLeftMeanwhile;
      } while (someoneLeftMeanwhile);
    } catch (e) {
      for (const ws of [...pages]) closeToRetry(ws, e);
    } finally {
      isChecking = someoneLeftMeanwhile = false;
    }
    return anyLeft;
  }

  /** Whose page a socket is, or null if its link or session no longer opens anything. A page whose own write replaced its link
   * goes on with the new one (`next`), which whoever asks first puts in its place, for the others too. */
  async function whoIs(ws: Socket, tx?: unknown): Promise<Who | null> {
    const { link } = ws.data;
    const who = await current(ws, tx);
    if (who != null) return who;
    const { next } = ws.data;
    if (next) {
      ws.data.next = undefined;
      ws.data.link = next;
    }
    return ws.data.link === link ? null : current(ws, tx);
  }

  async function check(ws: Socket, tx: unknown): Promise<void> {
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

  return { whoIs, closeShutOut, closeToRetry, add, remove, closeAll, cameBy };
}
