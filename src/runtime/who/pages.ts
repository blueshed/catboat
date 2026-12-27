// The pages that are here, each by its socket (docs/spec.md, runtime 7): who is `present`, and shutting out a page whose
// link or session opens nothing any more, before it is told of another change.
import { FencedError } from "../../store/fenced.ts";
import { EVERYTHING } from "../../store/sqlite/write/touched.ts";
import { of, type Step } from "../../store/step.ts";
import { both, type Who } from "../../store/store.ts";
import type { Provider, Socket } from "../catboat.ts";
import type { OnStore } from "../on-store.ts";
import { LEASE_LOST, NOT_ASKED } from "./closing.ts";
import { PROVIDER_FAILED, type whoComesIn } from "./who.ts";

/** Whether a page has gone, or been closed. */
export const gone = (ws: Socket) => ws.readyState > WebSocket.OPEN;

type Asks = Pick<ReturnType<typeof whoComesIn>, "whose" | "current"> & {
  provider?: Provider;
  /** What a page shut out is closed with. */
  shut: readonly [code: number, why: string];
};

/** The pages open on a store. Nobody is `present` in it yet. */
export function pagesOn({ store, local, run, unavailable }: OnStore, { whose, current, provider, shut }: Asks) {
  const { presence } = store;
  if (presence && local) local.db.run(`delete from catboat_present`);

  const pages = new Set<Socket>();
  const hasPage = (who: Who) => pages.values().some((ws) => String(ws.data.who) === String(who));

  let checking = false;
  let leftMeanwhile = false;
  /** Close each page whose link or session opens nothing now; but one whose own write replaced its link (`by`) goes on with
   * the new one. A page that can't be checked is closed to come back. Whether anyone left. */
  function* check(what = EVERYTHING, by?: Socket): Step<boolean> {
    if (!pages.size || !(yield* of(store.authTouched(what)))) return false;
    function* checkOne(ws: Socket, tx: unknown): Step<void> {
      try {
        if ((yield* current(ws, tx)) != null) return;
        const next = ws.data.next ?? (ws === by && !provider && (yield* of(store.ownToken(ws.data.who, tx))));
        ws.data.next = undefined;
        if (next) {
          ws.data.link = next;
          if ((yield* current(ws, tx)) != null) return;
        }
        ws.close(...shut);
      } catch (e) {
        lost(ws, e);
      }
    }
    function* checkEach(all: Socket[], tx: unknown): Step<void> {
      for (const ws of all) if (!gone(ws)) yield* checkOne(ws, tx);
    }
    let left = false;
    checking = true;
    try {
      // a link can depend on who is present, so when one page goes the rest are checked again
      do {
        leftMeanwhile = false;
        const all = [...pages];
        yield* of(store.read((tx) => run(checkEach(all, tx))));
        left ||= leftMeanwhile;
      } while (leftMeanwhile);
    } catch (e) {
      for (const ws of [...pages]) lost(ws, e);
    } finally {
      checking = leftMeanwhile = false;
    }
    return left;
  }

  /** Close a page whose link couldn't be checked: it comes back, and opens its docs again. */
  function lost(ws: Socket, e: unknown) {
    if (e instanceof FencedError) return ws.close(...LEASE_LOST);
    console.error("a page couldn't be checked:", (e as Error).message);
    ws.close(...NOT_ASKED);
  }

  /** Say in the store whether this page's who is here, for an app's views to read (`present`). Whether that is still to be
   * told: a store in this process has nobody else to say it, and `check` tells what it changed itself. */
  function present(ws: Socket, isHere: boolean): boolean {
    if (!presence || unavailable()) return false;
    const told = Promise.try(() => store.present(both(ws.data.who)[0], isHere));
    told.catch((e) => {
      if (e instanceof FencedError) ws.close(...LEASE_LOST);
      else console.error("who is here couldn't be kept:", (e as Error).message);
    });
    if (!local) return false;
    leftMeanwhile ||= checking;
    return !checking;
  }
  /** A page has come, and one has gone: whether what that changed is to be told. */
  function came(ws: Socket) {
    const isFirst = !hasPage(ws.data.who);
    pages.add(ws);
    return isFirst && present(ws, true);
  }
  const left = (ws: Socket) => pages.delete(ws) && !hasPage(ws.data.who) && present(ws, false);

  const closeAll = (code: number = LEASE_LOST[0], reason: string = LEASE_LOST[1]) => {
    for (const ws of [...pages]) ws.close(code, reason);
  };

  /** End a session, and close every page that has it. */
  async function endSession(session: string) {
    const kept = store.seal(session)!;
    const its = () => [...pages].filter((ws) => !ws.data.guest && ws.data.link === kept);
    if (!its().length && (await run(whose(kept))) == null) return;
    try {
      await provider!.out?.(session);
    } catch (e) {
      if (e instanceof FencedError) throw e;
      console.error(PROVIDER_FAILED);
    }
    for (const ws of its()) ws.close(...shut);
  }

  return { check, lost, came, left, closeAll, endSession };
}
