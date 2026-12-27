// Who comes in (docs/spec.md, Beside the loops): whose the link or session of a request, a page or an agent is, asked
// again each time it matters.
import type { BunRequest } from "bun";

import { FencedError } from "../../store/fenced.ts";
import { of, type Step } from "../../store/step.ts";
import { ANYONE, type Who } from "../../store/store.ts";
import type { Provider, Socket } from "../catboat.ts";
import type { OnStore } from "../on-store.ts";
import type { Visitor } from "../routes.ts";
import { LEASE_LOST } from "./closing.ts";

/** Said in place of a provider's own error, which could hold a session. */
export const PROVIDER_FAILED = "the browser sign-in provider failed";

/** Who comes in to a store: by a link of its own, or by a session of `provider`'s; `allowGuests`, by a guest's link too. */
export function whoComesIn({ store, sqlite, unavailable }: OnStore, provider?: Provider, allowGuests = true) {
  const { seal, unseal } = store;

  /** Who a link or session opens a page as, as it is kept; or, for an agent, the door. Null: nobody. */
  function* whose(kept: string, agent = false, tx?: unknown): Step<Who | null> {
    if (!provider || agent) return yield* of(store.who(kept, agent, allowGuests, tx));
    const session = unseal(kept);
    if (!session) return null;
    try {
      const me = yield* of(!sqlite && provider.whoAsync ? provider.whoAsync(session, tx) : provider.who(session));
      return me === ANYONE ? null : me;
    } catch (e) {
      if (e instanceof FencedError) throw e;
      console.error(PROVIDER_FAILED);
      return null;
    }
  }
  const whoHas = (link: string | null | undefined, agent = false, tx?: unknown) => whose(seal(link ?? "")!, agent, tx);

  /** Who a request comes in as. A guest page takes the link in its address first, then the browser's cookie. */
  function* visitor(req: BunRequest, guest: boolean): Step<Visitor> {
    const link = guest && allowGuests ? new URL(req.url).searchParams.get("link") : null;
    if (provider && link) {
      const kept = seal(link)!;
      const me = yield* of(store.guestWhose(kept));
      if (me != null) return { me, token: link, kept, isGuest: true };
    }
    const token = (provider ? req.cookies.get(provider.cookie) : (link ?? req.cookies.get("link"))) ?? "";
    const kept = seal(token)!;
    return { me: yield* whose(kept), token, kept, isGuest: false };
  }

  /** Who a page is now, or null if it is to be shut out: a session keeps only the page of who it was opened for. */
  function* current(ws: Socket, tx?: unknown): Step<Who | null> {
    const { link, who, guest } = ws.data;
    const me = guest ? (allowGuests ? yield* of(store.guestWhose(link, tx)) : null) : yield* whose(link, false, tx);
    return provider && String(me) !== String(who) ? null : me;
  }

  /** Note that a page's session was used. What it was used for doesn't wait for it. */
  function touch(ws: Socket) {
    const session = provider?.touch && !ws.data.guest && !unavailable() && unseal(ws.data.link);
    if (!session) return;
    void Promise.try(() => provider.touch!(session)).catch((e) => {
      if (e instanceof FencedError) ws.close(...LEASE_LOST);
      else console.error(PROVIDER_FAILED);
    });
  }

  return { whose, whoHas, visitor, current, touch };
}
