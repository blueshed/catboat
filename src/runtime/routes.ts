// What an app answers over HTTP: its pages, each doc in them filled in; a person's own link, which signs a browser in;
// and the way out. What a page is told from then on is by its socket (`src/runtime/catboat.ts`).
import type { BunRequest, HTMLBundle, Server } from "bun";

import { FencedError } from "../store/fenced.ts";
import type { Soon, Step } from "../store/step.ts";
import type { Who } from "../store/store.ts";
import type { Provider, Socket } from "./catboat.ts";
import { attrs, element, split } from "./page/attrs.ts";
import type { Thing } from "./tell/compare.ts";
import type { Whole } from "./tell/open-doc.ts";

type Shell = HTMLBundle | ((req: BunRequest) => Response | Promise<Response>);

/** Whether a request is from this site's own pages: it has no origin, or this one. */
export const here = (req: Request) => {
  const origin = req.headers.get("origin");
  return origin == null || (URL.canParse(origin) && new URL(origin).host === req.headers.get("host"));
};

/** Whether a request was made over https, to this server or to the proxy in front of it. */
export const secure = (req: Request) =>
  new URL(req.url).protocol === "https:" || /^https\b/i.test(req.headers.get("x-forwarded-proto") ?? "");

/** A route that says so where the store can't be reached: starting, stopping, or another server's. */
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
      throw e;
    }
  };

/** A thing as HTML, with the things in it. A kind that is no element's name isn't drawn. */
function html({ kind, key, fields }: Thing): string {
  if (!element(kind)) return "";
  const { own, inside } = split(fields);
  const attributes = attrs(key, own).map(([name, value]) => ` ${name}="${Bun.escapeHTML(value)}"`);
  return `<${kind}${attributes.join("")}>${inside.map(html).join("")}</${kind}>`;
}

/** Who a request comes in as: the link or session it came with, and that as it is kept. */
export type Visitor = { me: Who | null; token: string; kept: string; isGuest: boolean };

/** What the routes ask of their app. */
type Asks = {
  provider?: Provider;
  up: { unavailable: () => boolean };
  /** Run a step that asks the store. */
  run: <T>(step: Step<T>) => Soon<T>;
  visitor: (req: BunRequest, guest: boolean) => Step<Visitor>;
  whoHas: (link: string) => Step<Who | null>;
  /** Read a doc to fill a page with. */
  fill: (me: Who, doc: string) => Step<Whole>;
  /** What a link that opens nothing is told. */
  shut: string;
  endSession: (session: string) => Promise<void>;
  /** The route a page's socket comes in by; a guest page's takes the link in its address. */
  live: (guest: boolean) => (req: BunRequest, s: Server<Socket["data"]>) => Promise<Response | undefined>;
};

/** What an app gives `Bun.serve` to answer with: the routes of each of its pages (`page`), and its others (`routes`). */
export function pageRoutes({ provider, up, run, visitor, whoHas, fill, shut, endSession, live }: Asks) {
  const hasSignIn = !!provider?.routes?.["/sign-in"];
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
    function* draw(el: HTMLRewriterTypes.Element, me: Who | null): Step<void> {
      if (guest) el.setAttribute("guest", "");
      else if (hasSignIn) el.setAttribute("data-sign-in", "");
      const doc = el.getAttribute("doc");
      if (me == null || !doc) return;
      const { rev, top } = yield* fill(me, doc);
      el.setAttribute("rev", rev);
      el.setInnerContent(top.map(html).join(""), { html: true });
    }
    const serve = whileUp(up, async (req: BunRequest, s: Server<Socket["data"]>) => {
      const { me, token, isGuest } = await run(visitor(req, guest));
      if (me == null && !guest && hasSignIn)
        return new Response(null, { status: 302, headers: { location: "/sign-in" } });
      if (me != null && token && !isGuest) await provider?.touch?.(token);
      const bundle = await bundled(s).catch((e: Error) => e);
      if (bundle instanceof Error) return new Response(bundle.message, { status: 503 });
      const body = await new HTMLRewriter()
        .on("catboat-doc", { element: (el) => run(draw(el, me)) })
        .transform(new Response(bundle))
        .text();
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
  const routes = {
    "/_ready": whileUp(up, () => new Response("ok", { headers: { "cache-control": "no-store" } })),
    /** `/in/<link>`: a person's own link signs this browser in as them. Where people sign in with accounts it opens
     * nothing, unless the provider answers it (an invitation). */
    "/in/:link": whileUp(up, async (req: BunRequest<"/in/:link">) => {
      const { link } = req.params;
      if (provider || (await run(whoHas(link))) == null) return new Response(shut, { status: 401 });
      const year = 365 * 24 * 3600;
      req.cookies.set("link", link, {
        httpOnly: true,
        sameSite: "lax",
        secure: secure(req),
        maxAge: year,
        path: "/",
      });
      return new Response(null, { status: 302, headers: { location: "/", "referrer-policy": "no-referrer" } });
    }),
    ...Object.fromEntries(Object.entries(provider?.routes ?? {}).map(([path, answer]) => [path, whileUp(up, answer)])),
    /** `/out`: sign this browser out. Its link still opens what it did; a session is ended, and its pages closed. Only
     * this site's own page can, by POST. */
    "/out": whileUp(up, async (req: BunRequest<"/out">) => {
      if (req.method !== "POST")
        return new Response("the way out is POST alone", { status: 405, headers: { allow: "POST" } });
      if (!here(req)) return new Response("not from here", { status: 403 });
      const session = provider && req.cookies.get(provider.cookie);
      if (session) await endSession(session);
      req.cookies.delete({ name: provider?.cookie ?? "link", path: "/" });
      return new Response(null, { status: 303, headers: { location: "/" } });
    }),
    /** `/live`: where a page's socket comes in. */
    "/live": live(false),
  };

  return { page, routes, takesGuests: () => hasGuest };
}
