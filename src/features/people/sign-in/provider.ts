// Lets people in by a session, where they sign in with an account. A `provider` says who each session is. Guests and agents have no
// account, so they still come in by a link.
import type { BunRequest } from "bun";

import type { Auth, AuthOn, Socket, Visitor } from "../../../runtime/who/auth.ts";
import { LEASE_LOST } from "../../../runtime/who/close-codes.ts";
import { ANYONE, type MaybePromise, type StoreHooks, type Who } from "../../../store/store.ts";
import { FencedError, isPassing } from "../../../store/write.ts";
import { createLinkLookup, linkInAddress, signOutRoute } from "../links/links.ts";

/** Says who each session is (`catboat/sign-in` makes one). It is asked at every message and before each change is sent, so it answers
 * from the store. What has to wait for another service is done in `routes`. */
export type Provider = {
  /** The name of the cookie that holds a session. */
  cookie: string;
  /** Who a session is now, or null. */
  who(session: string): Who | null;
  /** The same, for a store on PostgreSQL. `tx` is a transaction that is already open. */
  whoAsync?(session: string, tx?: unknown): Promise<Who | null>;
  /** Whether a session that `whoAsync` found may be over, or somebody else's, after a write that changed these tables (`whole`, if
   * they aren't known), or as its time is up. Without this, `whoAsync` is asked for every open page before each telling, and again
   * before it is sent if something was written meanwhile. */
  mayHaveEnded?(what: { whole: boolean; tables: string[] }): boolean;
  /** End a session. Its pages are closed even if this fails. */
  out?(session: string): void | Promise<void>;
  /** Called when a session is used: a page was loaded, or something was written. */
  touch?(session: string): void | Promise<void>;
  /** The routes to sign in, added to the app's. One may answer `/in/:link`, which otherwise opens nothing. None can replace `/out` or
   * `/live`. */
  routes?: Record<string, (req: BunRequest) => Response | Promise<Response>>;
  /** A hash of a session, and who the session of a hash is now. A pass on PostgreSQL is a row (`links/postgres/pass.ts`) that has
   * the page's session: by its hash, given this, and without it as the store keeps a link, which is as it is where there is no
   * `LINK_KEY`. */
  hashed?: Hashed;
};
type Hashed = { hash(session: string): string; who(hash: string): Promise<Who | null> };

/** The `hashed` of the provider that a store's people come in by, if it has one. */
export const hashedOn = new WeakMap<StoreHooks["links"], Hashed>();

/** Log that the provider failed, and not its own error, which could have a session in it. A lost lease isn't its failure, and is
 * thrown on. */
function providerFailed(e: unknown) {
  if (e instanceof FencedError) throw e;
  console.error("the browser sign-in provider failed");
  return null;
}
/** As `providerFailed`, where it was asked whose a session is. A store that can't be reached just now says nothing of that, so
 * nobody is signed out for it: that is thrown on too, and they are asked to come again. */
function noAnswer(e: unknown) {
  if (isPassing(e)) throw e;
  return providerFailed(e);
}
const notAnyone = (who: Who | null) => (who === ANYONE ? null : who);

/** Lets people in by the sessions of a `provider`. With `guests`, a guest page takes a link in its address too. */
export const byProvider =
  (provider: Provider, guests = true): AuthOn =>
  (on): Auth => {
    // Bun throws if a cookie can't have this name, so the app fails at its start and not at the first sign-in
    new Bun.Cookie(provider.cookie, "");
    const { sqlite, unavailable } = on;
    const { links } = on.store;
    const lookup = createLinkLookup(on, guests);
    if (provider.hashed) hashedOn.set(links, provider.hashed);
    const signsIn = !!provider.routes?.["/sign-in"];
    const SHUT = [4401, signsIn ? "Sign in to come in." : "Your session ended."] as const;

    /** Who a session is. On SQLite the answer is there at once, as it is asked inside a write. */
    function whoHasSession(session: string, tx?: unknown): MaybePromise<Who | null> {
      if (!session) return null;
      if (!sqlite && provider.whoAsync)
        return Promise.try(() => provider.whoAsync!(session, tx))
          .then(notAnyone)
          .catch(noAnswer);
      try {
        return notAnyone(provider.who(session));
      } catch (e) {
        return noAnswer(e);
      }
    }
    const whoKept = (kept: string, tx?: unknown) => whoHasSession(links.unseal(kept) ?? "", tx);

    async function visitor(req: BunRequest, guest: boolean): Promise<Visitor> {
      const link = linkInAddress(req, guest && guests);
      if (link) {
        const kept = links.seal(link)!;
        const me = await links.guestWhose(kept);
        if (me != null) return { me, token: link, kept, isGuest: true };
      }
      const token = req.cookies.get(provider.cookie) ?? "";
      const kept = links.seal(token)!;
      return { me: await whoKept(kept), token, kept, isGuest: false };
    }

    /** A page stays open only while its session is still the same person's. */
    function current({ data: { link, who, guest } }: Socket, tx?: unknown): MaybePromise<Who | null> {
      if (guest && !guests) return null;
      const ifSame = (now: Who | null) => (String(now) === String(who) ? now : null);
      const now = guest ? links.guestWhose(link, tx) : whoKept(link, tx);
      return now instanceof Promise ? now.then(ifSame) : ifSame(now);
    }

    /** Tell the provider that a page's session was used. The write it was used for doesn't wait. */
    function wrote(ws: Socket) {
      if (!provider.touch || ws.data.guest || unavailable()) return;
      const session = links.unseal(ws.data.link);
      if (!session) return;
      void Promise.try(() => provider.touch!(session))
        .catch(providerFailed)
        .catch(() => ws.close(...LEASE_LOST));
    }

    return {
      visitor,
      current,
      whoHas: (link, agent, tx) => (agent ? lookup.whoHas(link, true, tx) : whoHasSession(link ?? "", tx)),
      // a session ends when its time is up, too, with nothing written. SQLite is in this process, and is asked every time
      mayChange: (what) =>
        !!sqlite || (provider.mayHaveEnded?.(what) ?? true) || (guests && links.mayChangeLinks(what)),
      renewed: () => null,
      loaded: (session) => provider.touch?.(session),
      wrote,
      shut: SHUT,
      uninvited: SHUT[1],
      guests,
      signsIn,
      routes: (cameBy) => ({
        // a link opens nothing here, unless the provider has this route, for invitations
        "/in/:link": () => new Response(SHUT[1], { status: 401 }),
        ...provider.routes,
        "/out": signOutRoute(provider.cookie, async (session) => {
          const kept = links.seal(session)!;
          const isKnown = cameBy.some(kept) || (await whoHasSession(session)) != null;
          if (!isKnown) return;
          await Promise.try(() => provider.out?.(session)).catch(providerFailed);
          cameBy.shut(kept);
        }),
      }),
    };
  };
