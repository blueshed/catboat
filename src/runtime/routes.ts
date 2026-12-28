// What an app answers over HTTP: its pages, each doc in them filled in; the ways in and out (`auth`); and where a page's
// socket comes in. What a page is told from then on is by its socket.
import type { BunRequest, HTMLBundle, Server } from "bun";

import { type Who } from "../store/store.ts";
import { FencedError, isPassing, logged, OutOfReach } from "../store/write.ts";
import { filled } from "./page/dom.ts";
import type { Whole } from "./read/parts.ts";
import type { OnStore } from "./store-kind.ts";
import type { Auth, CameBy, Socket } from "./who/auth.ts";

type Shell = HTMLBundle | ((req: BunRequest) => Response | Promise<Response>);

/** Whether a request is from this site's own pages: it has no origin, or this one. */
export const here = (req: Request) => {
  const origin = req.headers.get("origin");
  return origin == null || (URL.canParse(origin) && new URL(origin).host === req.headers.get("host"));
};

/** Whether a request was made over https, to this server or to the proxy in front of it. */
export const secure = (req: Request) =>
  new URL(req.url).protocol === "https:" || /^https\b/i.test(req.headers.get("x-forwarded-proto") ?? "");

/** A route that says so where what it asks can't be reached: the store is starting, stopping or another server's, or the
 * connection to it, or to where files are kept, is lost. */
export const whileUp =
  <Asked extends unknown[], Answer>(
    { unavailable }: { unavailable: () => boolean },
    answer: (...asked: Asked) => Answer | Promise<Answer>,
  ) =>
  async (...asked: Asked): Promise<Answer | Response> => {
    const down = () =>
      new Response("Service temporarily unavailable.", { status: 503, headers: { "retry-after": "1" } });
    if (unavailable()) return down();
    try {
      return await answer(...asked);
    } catch (e) {
      if (e instanceof FencedError) return down();
      if (!(e instanceof OutOfReach || isPassing(e))) throw e;
      logged("what a route asks couldn't be reached:", e instanceof OutOfReach ? e.cause : e);
      return down();
    }
  };

/** What the routes ask of the loop. */
type Asks = {
  auth: Auth;
  cameBy: CameBy;
  /** Read a doc to fill a page with. */
  fill: (me: Who, doc: string) => Promise<Whole>;
  /** The route a page's socket comes in by; a guest page's takes the link in its address. */
  live: (guest: boolean) => (req: BunRequest, s: Server<Socket["data"]>) => Promise<Response | undefined>;
};

/** What an app gives `Bun.serve` to answer with: the routes of each of its pages (`page`), and its others (`routes`). */
export function pageRoutes(on: OnStore, { auth, cameBy, fill, live }: Asks) {
  /** Whether any page takes a link in its address. */
  let hasGuest = false;

  /** The routes of one page, to spread into `Bun.serve({ routes })`: `shell`, its HTML as Bun bundles it, at `path` with
   * each `<catboat-doc>` filled in. The bundled HTML is kept, unless `fresh` (while developing). A `guest` page
   * takes a link in its address. `without` is a selector of what this app hasn't: it is left out of the page. */
  function page(path: string, shell: Shell, { fresh = false, guest = false, without = "" } = {}) {
    hasGuest ||= guest;
    const suffix = path === "/" ? "" : path;
    const from = `/_shell${suffix}`;
    // Bun bundles a page that is a route, so the bundle is asked for as one: by this server of itself, whatever name its
    // certificate has
    const load = async (s: Server<Socket["data"]>) => {
      const r = await fetch(new URL(from, s.url), { tls: { rejectUnauthorized: false } });
      if (!r.ok) throw new Error(`${from} isn't given: ${r.status}`);
      if (!without) return r.text();
      return new HTMLRewriter()
        .on(without, { element: (el) => void el.remove() })
        .transform(r)
        .text();
    };
    let kept: Promise<string> | undefined;
    const bundled = (s: Server<Socket["data"]>) => {
      if (fresh) return load(s);
      kept ??= load(s);
      kept.catch(() => (kept = undefined));
      return kept;
    };
    const mark = guest ? "guest" : auth.signsIn ? "data-sign-in" : undefined;
    const serve = whileUp(on, async (req: BunRequest, s: Server<Socket["data"]>) => {
      const { me, token, isGuest } = await auth.visitor(req, guest);
      if (me == null && !guest && auth.signsIn)
        return new Response(null, { status: 302, headers: { location: "/sign-in" } });
      if (me != null && token && !isGuest) await auth.loaded(token);
      const bundle = await bundled(s).catch((e: Error) => e);
      if (bundle instanceof Error) return new Response(bundle.message, { status: 503 });
      const body = await filled(bundle, (doc) => (me == null || !doc ? undefined : fill(me, doc)), mark);
      const headers = {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        ...(guest && { "referrer-policy": "no-referrer" }),
      };
      return new Response(body, { headers });
    });
    const routes: Record<string, Shell | typeof serve | ReturnType<typeof live>> = { [from]: shell, [path]: serve };
    if (guest) routes[`/_live${suffix}`] = live(true);
    return routes;
  }

  /** The app's other routes, to spread into `Bun.serve({ routes: { ...s.page("/", page), ...s.routes } })`. */
  const routes: {
    "/_ready": () => Promise<Response>;
    "/in/:link": (req: BunRequest<"/in/:link">) => Promise<Response>;
    "/out": (req: BunRequest<"/out">) => Promise<Response>;
    "/live": (req: BunRequest, s: Server<Socket["data"]>) => Promise<Response | undefined>;
  } = {
    "/_ready": whileUp(on, () => new Response("ok", { headers: { "cache-control": "no-store" } })),
    ...upOnly(auth.routes(cameBy)),
    /** `/live`: where a page's socket comes in. */
    "/live": live(false),
  };

  /** The ways in and out, each saying so where the store can't be reached. */
  function upOnly(ways: ReturnType<Auth["routes"]>) {
    const kept = Object.entries(ways).map(([path, answer]) => [
      path,
      whileUp(on, answer as (req: BunRequest) => Response),
    ]);
    return Object.fromEntries(kept) as Pick<typeof routes, "/in/:link" | "/out">;
  }

  return { page, routes, takesGuests: () => hasGuest };
}
