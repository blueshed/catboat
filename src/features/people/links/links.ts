// Sign-in links: whoever has a link is let in as the member it was made for. A browser that opens `/in/<link>` keeps the link in a
// cookie. A guest page takes one in its address, and an agent has one of its own for the MCP endpoint. The app's view `link` says
// who each is, and is asked again each time it matters, so a link that is replaced stops working at once.
import type { BunRequest } from "bun";

import { here, secure } from "../../../runtime/routes.ts";
import type { OnStore } from "../../../runtime/store-kind.ts";
import type { Auth, AuthOn, Socket } from "../../../runtime/who/auth.ts";
import { NO_LINK } from "../../../store/sqlite/who/seal.ts";
import type { MaybePromise, Who } from "../../../store/store.ts";

export const USES_ACCOUNTS = "This store uses accounts (AUTH): refusing to start in link mode";

/** The host name for links to carry, or none if none is said. Anything more than a name stops the start, as a link made with it would
 * open nothing. An app asks this before it changes its store. What was said isn't repeated, as it may be a link pasted by mistake. */
export function hostName(said = process.env.LINK_HOST ?? "") {
  const name = said.trim().toLowerCase();
  // a page sets it as an address's `hostname`, which takes no port
  if (name && !(URL.canParse(`http://${name}`) && new URL(`http://${name}`).hostname === name))
    throw new Error("LINK_HOST isn't a host name: say the name alone, with no http:// and no port");
  return name || undefined;
}

const YEAR_SECONDS = 365 * 24 * 3600;
const OPENS_NOTHING = "That link opens nothing.";

/** Looks up who a link is: `whoHas` is given the link itself, and `whoKept` the link as the store keeps it. */
export function createLinkLookup({ store: { links } }: OnStore, guests: boolean) {
  const whoKept = (kept: string, agent = false, tx?: unknown) => links.who(kept, agent, guests, tx);
  return {
    whoKept,
    whoHas: (link: string | null | undefined, agent = false, tx?: unknown) =>
      whoKept(links.seal(link ?? "")!, agent, tx),
  };
}

/** The link in the address of a guest page, if the app takes one there. */
export const linkInAddress = (req: BunRequest, takesGuests: boolean) =>
  takesGuests ? new URL(req.url).searchParams.get("link") : null;

/** The route `/out`, which signs this browser out by deleting its cookie. `leave` is given what the cookie held. Only a page of
 * this site can ask, by POST, so that another site can't sign anybody out. */
export const signOutRoute =
  (cookie: string, leave?: (session: string) => Promise<void>) => async (req: BunRequest<"/out">) => {
    if (req.method !== "POST")
      return new Response("the way out is POST alone", { status: 405, headers: { allow: "POST" } });
    if (!here(req)) return new Response("not from here", { status: 403 });
    const session = req.cookies.get(cookie);
    if (session) await leave?.(session);
    req.cookies.delete({ name: cookie, path: "/" });
    return new Response(null, { status: 303, headers: { location: "/" } });
  };

/** Who a page's link or session is `now`, if that is still whoever the page was opened as. An app may give a link to somebody else. */
export function ifSame({ data: { who } }: Socket, now: MaybePromise<Who | null>): MaybePromise<Who | null> {
  if (now instanceof Promise) return now.then((it) => (String(it) === String(who) ? it : null));
  return String(now) === String(who) ? now : null;
}

/** Lets people in by their links. With `guests`, a guest page takes one in its address too. */
export const byLinks =
  (guests = true): AuthOn =>
  (on): Auth => {
    const { links } = on.store;
    if (links.hasAccountMode) throw new Error(USES_ACCOUNTS);
    if (!links.hasValidLink) throw new Error(NO_LINK);
    const { whoKept, whoHas } = createLinkLookup(on, guests);

    return {
      async visitor(req, guest) {
        const token = linkInAddress(req, guest && guests) ?? req.cookies.get("link") ?? "";
        const kept = links.seal(token)!;
        return { me: await whoKept(kept), token, kept, isGuest: false };
      },
      current: (ws, tx) => ifSame(ws, whoKept(ws.data.link, false, tx)),
      whoHas,
      mayChange: links.mayChangeLinks,
      renewed: links.ownToken,
      loaded() {},
      wrote() {},
      shut: [4401, OPENS_NOTHING],
      uninvited: "You need your link to come in: ask whoever invited you for it.",
      guests,
      signsIn: false,
      routes: () => ({
        async "/in/:link"(req) {
          const { link } = req.params;
          if ((await whoHas(link)) == null) return new Response(OPENS_NOTHING, { status: 401 });
          req.cookies.set("link", link, {
            httpOnly: true,
            sameSite: "lax",
            secure: secure(req),
            maxAge: YEAR_SECONDS,
            path: "/",
          });
          return new Response(null, { status: 302, headers: { location: "/", "referrer-policy": "no-referrer" } });
        },
        "/out": signOutRoute("link"),
      }),
    };
  };
