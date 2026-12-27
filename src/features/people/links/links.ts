// Sign-in links: whoever has a link is who it was made for. A browser keeps it in a cookie, once `/in/<link>` was opened;
// a guest page takes one in its address; and an agent comes to the door by one of its own. Whose each is, the app's `link`
// view says, asked again each time it matters.
import type { BunRequest } from "bun";

import type { OnStore } from "../../../runtime/on-store.ts";
import { here, secure } from "../../../runtime/routes.ts";
import type { Auth, AuthOn, Visitor } from "../../../runtime/who/auth.ts";
import { NO_LINK } from "../../../store/sqlite/who/seal.ts";
import { of, type Step } from "../../../store/step.ts";

export const USES_ACCOUNTS = "This store uses accounts (AUTH): refusing to start in link mode";

const YEAR = 365 * 24 * 3600;

/** Whose a link is: a person's, or, for an agent, the door's. */
export const linksIn = ({ store: { links: store } }: OnStore, guests: boolean) => {
  const whose = (kept: string, agent = false, tx?: unknown) => of(store.who(kept, agent, guests, tx));
  return {
    whose,
    whoHas: (link: string | null | undefined, agent = false, tx?: unknown) => whose(store.seal(link ?? "")!, agent, tx),
  };
};

/** The link in the address of a guest page, where the app takes one. */
export const guestLink = (req: BunRequest, guest: boolean) =>
  guest ? new URL(req.url).searchParams.get("link") : null;

/** `/out`: sign this browser out. Only this site's own page can, by POST. */
export const wayOut =
  (cookie: string, leave?: (session: string) => Promise<void>) => async (req: BunRequest<"/out">) => {
    if (req.method !== "POST")
      return new Response("the way out is POST alone", { status: 405, headers: { allow: "POST" } });
    if (!here(req)) return new Response("not from here", { status: 403 });
    const session = req.cookies.get(cookie);
    if (session) await leave?.(session);
    req.cookies.delete({ name: cookie, path: "/" });
    return new Response(null, { status: 303, headers: { location: "/" } });
  };

/** Everyone comes in by a link; `guests`, by one in a guest page's address too. */
export const byLinks =
  (guests = true): AuthOn =>
  (on): Auth => {
    const { run } = on;
    const store = on.store.links;
    if (store.hasAccountMode) throw new Error(USES_ACCOUNTS);
    if (!store.hasValidLink) throw new Error(NO_LINK);
    const { whose, whoHas } = linksIn(on, guests);
    const SHUT = [4401, "That link opens nothing."] as const;

    return {
      /** A guest page takes the link in its address first, then the browser's cookie. */
      *visitor(req, guest): Step<Visitor> {
        const token = guestLink(req, guest && guests) ?? req.cookies.get("link") ?? "";
        const kept = store.seal(token)!;
        return { me: yield* whose(kept), token, kept, isGuest: false };
      },
      current: (ws, tx) => whose(ws.data.link, false, tx),
      whoHas,
      mayChange: store.authTouched,
      renewed: (who, tx) => of(store.ownToken(who, tx)),
      loaded() {},
      wrote() {},
      shut: SHUT,
      uninvited: "You need your link to come in: ask whoever invited you for it.",
      guests,
      signsIn: false,
      routes: () => ({
        /** `/in/<link>`: a person's own link signs this browser in as them. */
        "/in/:link": async (req) => {
          const { link } = req.params;
          if ((await run(whoHas(link))) == null) return new Response(SHUT[1], { status: 401 });
          req.cookies.set("link", link, {
            httpOnly: true,
            sameSite: "lax",
            secure: secure(req),
            maxAge: YEAR,
            path: "/",
          });
          return new Response(null, { status: 302, headers: { location: "/", "referrer-policy": "no-referrer" } });
        },
        "/out": wayOut("link"),
      }),
    };
  };
