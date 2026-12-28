// Sessions: people sign in with accounts, and a `provider` says whose each browser's session is. A guest and an agent
// come by a link still, as neither has an account.
import type { BunRequest } from "bun";

import type { Auth, AuthOn, Socket, Visitor } from "../../../runtime/who/auth.ts";
import { LEASE_LOST } from "../../../runtime/who/close-codes.ts";
import { ANYONE, type MaybePromise, type Who } from "../../../store/store.ts";
import { FencedError } from "../../../store/write.ts";
import { guestLink, linksIn, wayOut } from "../links/links.ts";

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

/** Said in place of a provider's own error, which could hold a session. */
const PROVIDER_FAILED = "the browser sign-in provider failed";

/** Everyone comes in by a session of `provider`'s; `guests`, by a link in a guest page's address too. */
export const byProvider =
  (provider: Provider, guests = true): AuthOn =>
  (on): Auth => {
    // a cookie no browser would keep signs nobody in: Bun says so of its name now
    new Bun.Cookie(provider.cookie, "");
    const { sqlite, unavailable } = on;
    const store = on.store.links;
    const links = linksIn(on, guests);
    const signsIn = !!provider.routes?.["/sign-in"];
    const SHUT = [4401, signsIn ? "Sign in to come in." : "Your session ended."] as const;

    const known = (me: Who | null) => (me === ANYONE ? null : me);
    const failed = (e: unknown) => {
      if (e instanceof FencedError) throw e;
      console.error(PROVIDER_FAILED);
      return null;
    };
    /** Whose a session is: at once, but where the provider answers later. */
    function whose(session: string, tx?: unknown): MaybePromise<Who | null> {
      if (!session) return null;
      if (!sqlite && provider.whoAsync)
        return Promise.try(() => provider.whoAsync!(session, tx))
          .then(known)
          .catch(failed);
      try {
        return known(provider.who(session));
      } catch (e) {
        return failed(e);
      }
    }
    const whoseKept = (kept: string, tx?: unknown) => whose(store.unseal(kept) ?? "", tx);

    async function visitor(req: BunRequest, guest: boolean): Promise<Visitor> {
      const link = guestLink(req, guest && guests);
      if (link) {
        const kept = store.seal(link)!;
        const me = await store.guestWhose(kept);
        if (me != null) return { me, token: link, kept, isGuest: true };
      }
      const token = req.cookies.get(provider.cookie) ?? "";
      const kept = store.seal(token)!;
      return { me: await whoseKept(kept), token, kept, isGuest: false };
    }

    /** A session keeps only the page of who it was opened for. */
    function current({ data: { link, who, guest } }: Socket, tx?: unknown): MaybePromise<Who | null> {
      if (guest && !guests) return null;
      const still = (me: Who | null) => (String(me) === String(who) ? me : null);
      const found = guest ? store.guestWhose(link, tx) : whoseKept(link, tx);
      return found instanceof Promise ? found.then(still) : still(found);
    }

    /** Note that a page's session was used. What it was used for doesn't wait for it. */
    function wrote(ws: Socket) {
      const session = provider.touch && !ws.data.guest && !unavailable() && store.unseal(ws.data.link);
      if (!session) return;
      void Promise.try(() => provider.touch!(session)).catch((e) => {
        if (e instanceof FencedError) ws.close(...LEASE_LOST);
        else console.error(PROVIDER_FAILED);
      });
    }

    /** End a session. */
    async function end(session: string) {
      try {
        await provider.out?.(session);
      } catch (e) {
        if (e instanceof FencedError) throw e;
        console.error(PROVIDER_FAILED);
      }
    }

    return {
      visitor,
      current,
      whoHas: (link, agent, tx) => (agent ? links.whoHas(link, true, tx) : whose(link ?? "", tx)),
      mayChange: store.mayChangeLinks,
      renewed: () => null,
      loaded: (session) => provider.touch?.(session),
      wrote,
      shut: SHUT,
      uninvited: SHUT[1],
      guests,
      signsIn,
      routes: (cameBy) => ({
        // it opens nothing here, unless the provider answers it (an invitation)
        "/in/:link": () => new Response(SHUT[1], { status: 401 }),
        ...provider.routes,
        "/out": wayOut(provider.cookie, async (session) => {
          const kept = store.seal(session)!;
          if (!cameBy.some(kept) && (await whose(session)) == null) return;
          await end(session);
          cameBy.shut(kept);
        }),
      }),
    };
  };
