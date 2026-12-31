// What an app answers over HTTP: its pages, with their docs already in the HTML; the routes to sign in and out; and `/live`,
// where a page's websocket comes in.
import type { BunRequest, HTMLBundle, Server } from "bun";

import { drawThings, type Into } from "./attrs.ts";
import type { Thing, Whole } from "./read.ts";
import type { OnStore, Who } from "./store.ts";
import type { Auth, CameBy, Socket } from "./who.ts";
import { FencedError, isPassing, logged, OutOfReach } from "./write.ts";

/** Whether a request comes from one of this site's own pages, or from no page at all. */
export const here = (req: Request) => {
  const origin = req.headers.get("origin");
  return origin == null || (URL.canParse(origin) && new URL(origin).host === req.headers.get("host"));
};

/** Whether a request was made over https, to this server or to a proxy in front of it. */
export const secure = (req: Request) =>
  new URL(req.url).protocol === "https:" || /^https\b/i.test(req.headers.get("x-forwarded-proto") ?? "");

/** Wrap a route so that it answers `503`, to be tried again, whenever the database or the store of files can't be reached. */
export const whileUp =
  <Asked extends unknown[], Answer>(
    { unavailable }: { unavailable: () => boolean },
    answer: (...asked: Asked) => Answer | Promise<Answer>,
  ) =>
  async (...asked: Asked): Promise<Answer | Response> => {
    const tryAgain = () =>
      new Response("Service temporarily unavailable.", { status: 503, headers: { "retry-after": "1" } });
    if (unavailable()) return tryAgain();
    try {
      return await answer(...asked);
    } catch (e) {
      if (e instanceof FencedError) return tryAgain();
      if (!(e instanceof OutOfReach || isPassing(e))) throw e;
      logged("what a route asks couldn't be reached:", e instanceof OutOfReach ? e.cause : e);
      return tryAgain();
    }
  };

type PageServer = Server<Socket["data"]>;
/** A page's HTML: as Bun bundles it, or from a function. */
type Shell = HTMLBundle | ((req: BunRequest) => Response | Promise<Response>);

type Parts = {
  auth: Auth;
  cameBy: CameBy;
  /** Reads a doc to put in a page. */
  fill: (me: Who, doc: string) => Promise<Whole>;
  /** Makes the route for a page's websocket. */
  live: (guest: boolean) => (req: BunRequest, server: Server<Socket["data"]>) => Promise<Response | undefined>;
  /** The host name that a page's links carry, where it isn't the page's own. */
  linkHost?: string;
};

export function createRoutes(on: OnStore, { auth, cameBy, fill, live, linkHost }: Parts) {
  let hasGuestPage = false;

  /** The routes of one page, to spread into `Bun.serve({ routes })`. `shell` is its HTML, answered at `path` with each
   * `<catboat-doc>` filled in.
   *
   * - `fresh`: bundle the page again for each request, while developing.
   * - `guest`: take a link in the page's address.
   * - `without`: a selector for what this app hasn't got, to be left out of the page. */
  function page(path: string, shell: Shell, { fresh = false, guest = false, without = "" } = {}) {
    hasGuestPage ||= guest;
    const suffix = path === "/" ? "" : path;
    const shellPath = `/_shell${suffix}`;
    const bundled = bundle(shellPath, without, fresh);
    const mark = guest ? "guest" : auth.signsIn ? "data-sign-in" : undefined;

    async function serve(req: BunRequest, server: PageServer): Promise<Response> {
      const { me, token, isGuest } = await auth.visitor(req, guest);
      if (me == null && !guest && auth.signsIn)
        return new Response(null, { status: 302, headers: { location: "/sign-in" } });
      if (me != null && token && !isGuest) await auth.loaded(token);
      const html = await bundled(server).catch((e: Error) => e);
      if (html instanceof Error) return new Response(html.message, { status: 503 });
      const body = await filled(html, (doc) => (me == null || !doc ? undefined : fill(me, doc)), mark, linkHost);
      // the docs may have been written since it was asked whose they are, and so may that
      if (me != null && String((await auth.visitor(req, guest)).me) !== String(me)) return serve(req, server);
      const headers = {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        // a guest's link is in the address, which other sites must not be sent
        ...(guest && { "referrer-policy": "no-referrer" }),
      };
      return new Response(body, { headers });
    }
    const answer = whileUp(on, serve);

    const routes: Record<string, Shell | typeof answer | ReturnType<typeof live>> = {
      [shellPath]: shell,
      [path]: answer,
    };
    if (guest) routes[`/_live${suffix}`] = live(true);
    return routes;
  }

  /** The routes to sign in and out, and any that a sign-in adds. */
  const signIn = Object.fromEntries(
    Object.entries(auth.routes(cameBy)).map(([path, answer]) => [path, whileUp(on, answer as never)]),
  ) as {
    "/in/:link": (req: BunRequest<"/in/:link">) => Promise<Response>;
    "/out": (req: BunRequest<"/out">) => Promise<Response>;
  };
  /** The app's other routes, to spread into `Bun.serve({ routes: { ...s.page("/", page), ...s.routes } })`. */
  const routes = {
    "/_ready": whileUp(on, () => new Response("ok", { headers: { "cache-control": "no-store" } })),
    ...signIn,
    "/live": live(false),
  };

  return { page, routes, takesGuests: () => hasGuestPage };
}

/** A page's HTML with its scripts and styles bundled. Bun bundles a page only when it is asked for as a route, so the server
 * asks itself for it, once, and keeps the answer unless `fresh`. */
function bundle(shellPath: string, without: string, fresh: boolean) {
  async function load(server: PageServer) {
    // it asks itself by its own address, which its certificate may not name
    const answer = await fetch(new URL(shellPath, server.url), { tls: { rejectUnauthorized: false } });
    if (!answer.ok) throw new Error(`${shellPath} isn't given: ${answer.status}`);
    if (!without) return answer.text();
    return new HTMLRewriter()
      .on(without, { element: (el) => void el.remove() })
      .transform(answer)
      .text();
  }
  let kept: Promise<string> | undefined;
  return (server: PageServer) => {
    if (fresh) return load(server);
    kept ??= load(server);
    kept.catch(() => (kept = undefined));
    return kept;
  };
}

// Puts docs into a page's HTML before it is sent, so that they are there at once, with no script run. The browser draws a thing in
// the same way (`attrs.ts`). (`docs/spec.md`, runtime 4.)

/** Writes things as HTML: each element's opening tag as it is begun, and its closing tag (`end`) once what is inside it is
 * written. */
const written = (out: string[], end = ""): Into => ({
  open({ kind, attrs }) {
    out.push(`<${kind}${attrs.map(([name, value]) => ` ${name}="${Bun.escapeHTML(value)}"`).join("")}>`);
    return written(out, `</${kind}>`);
  },
  close: () => void out.push(end),
});

function html(things: Thing[]): string {
  const out: string[] = [];
  drawThings(things, written(out));
  return out.join("");
}

/** A page with each `<catboat-doc>` filled in with what `read` answers for it, and given the attribute `mark`, if any. Given a
 * `linkHost`, its `<html>` says so (`data-link-host`), for the links that the page copies and shows (`address`, in `page/thing.ts`). */
export const filled = (
  page: string,
  read: (doc: string) => Promise<Pick<Whole, "top" | "rev">> | undefined,
  mark?: string,
  linkHost?: string,
) =>
  new HTMLRewriter()
    .on("html", {
      element(el) {
        if (linkHost) el.setAttribute("data-link-host", linkHost);
      },
    })
    .on("catboat-doc", {
      async element(el) {
        if (mark) el.setAttribute(mark, "");
        const doc = await read(el.getAttribute("doc") ?? "");
        if (!doc) return;
        el.setAttribute("rev", doc.rev);
        el.setInnerContent(html(doc.top), { html: true });
      },
    })
    .transform(new Response(page))
    .text();
