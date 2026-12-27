// Signing in with an account of another's (Google's, as it might be), where AUTH names a sign-in: its routes prove
// whose account someone has, and end by naming it; catboat keeps the session. A session is a row of the store
// (`catboat_session`) and a cookie that holds a random value whose hash the row keeps, so a copy of the store opens
// nothing. It ends when its row goes: signed out, its days past, its member removed, or their link replaced, which
// signs them out everywhere. An account becomes a member's when their invitation, their own link, is opened before
// they sign in.
import { createHash, randomBytes } from "node:crypto";

import type { BunRequest } from "bun";

import { secure } from "../../../runtime/routes.ts";
import { type DocStore } from "../../../store/store.ts";
import { logged } from "../../../store/write.ts";
import { type Provider } from "../catboat.ts";

/** Who someone is by another's service: who says so (`https://accounts.google.com`) and its own name for them
 * (Google's `sub`), never an email address. */
export type Account = { issuer: string; subject: string };
type Route = (req: BunRequest) => Response | Promise<Response>;
/** What AUTH names: routes where someone signs in with another's account, `/sign-in` first, which may wait on
 * others. The last ends with `signedIn(req, account)`, and answers with what it answers. */
export type SignIn = {
  routes(signedIn: (req: BunRequest, account: Account) => Response | Promise<Response>): Record<string, Route>;
};

/** How long a session lasts. */
export type SessionOptions = {
  /** At the longest, in hours (default: 8). */
  hours?: number;
  /** The same in days, in place of `hours`. */
  days?: number;
  /** Unused, in minutes; `0` is without limit (default: 30, or `0` where `days` are said). */
  idleMinutes?: number;
};

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;
/** What the store keeps of a session's value: never the value. */
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");

/** Those limits in milliseconds; `idleMs` is `0` where there is none. */
export function sessionLimits({ days, hours = 8, idleMinutes = days == null ? 30 : 0 }: SessionOptions = {}) {
  return { maxAgeMs: days == null ? hours * HOUR : days * DAY, idleMs: Math.max(0, idleMinutes) * MINUTE };
}

/** A sign-in's routes: refused where there is none to begin at. */
function begins(routes: ReturnType<SignIn["routes"]>) {
  if (typeof routes?.["/sign-in"] === "function") return routes;
  throw new Error("A sign-in begins at /sign-in, and this one has no such route");
}

/** The provider for a sign-in, for a server put together by hand. The store is marked as one of accounts, so that a start
 * without `AUTH`, where a link alone would open it, is refused. */
export function sessions(store: DocStore, signIn: SignIn, opts: SessionOptions = {}): Provider {
  const its = signedInBy(store, signIn, opts);
  const { maxAgeMs, idleMs } = sessionLimits(opts);
  void store.auth.markAccounts(Date.now(), maxAgeMs, idleMs).catch((e) => logged("failed to mark account mode:", e));
  return its;
}

/** The provider for a sign-in, its sessions kept in the store. One with no `/sign-in` is refused, and nothing is changed. */
export function signedInBy(store: Pick<DocStore, "auth">, signIn: SignIn, opts: SessionOptions = {}): Provider {
  const { maxAgeMs, idleMs } = sessionLimits(opts);
  /** How far behind a session's last use may be: a page that writes often doesn't write its session as often. */
  const touchGrainMs = idleMs ? Math.min(MINUTE, idleMs / 2) : MINUTE;
  /** A session made, and last used, no later than these has ended. */
  const ended = (now: number) => [now - maxAgeMs, idleMs ? now - idleMs : -1] as const;
  const active = (session: string, tx?: unknown) => store.auth.findSession(hash(session), ...ended(Date.now()), tx);
  const set = (req: BunRequest, name: string, value: string, ms: number) =>
    req.cookies.set(name, value, {
      httpOnly: true,
      sameSite: "lax",
      secure: secure(req),
      path: "/",
      maxAge: ms / 1000,
    });

  /** The end of a sign-in: the account's member, or the member whose invitation this browser opened, who then
   * has it. Anyone else's account is refused, though its service knows it. */
  async function signedIn(req: BunRequest, { issuer, subject }: Account) {
    // a sign-in that names nobody binds nobody: "" would be one account for everyone it failed for
    if (![issuer, subject].every((s) => typeof s === "string" && s.trim()))
      return new Response("The sign-in named no account.", { status: 403 });
    const who =
      (await store.auth.findAccount(issuer, subject)) ??
      (await store.auth.bindInvite(req.cookies.get("invited") ?? "", issuer, subject));
    if (who == null)
      return new Response("Nobody has invited this account: open your invitation, then sign in.", { status: 403 });
    const session = randomBytes(32).toString("base64url");
    const sid = randomBytes(8).toString("hex");
    const now = Date.now();
    // this browser's last one ends as this one begins
    await store.auth.createSession(hash(session), sid, who, now, ...ended(now), hash(req.cookies.get("session") ?? ""));
    req.cookies.delete({ name: "invited", path: "/" });
    set(req, "session", session, maxAgeMs);
    return new Response(null, { status: 302, headers: { location: "/" } });
  }

  const routes = begins(signIn.routes(signedIn));
  return {
    cookie: "session",
    who(session) {
      const found = active(session);
      if (found instanceof Promise) throw new Error("use whoAsync() on an async store");
      return found?.member ?? null;
    },
    whoAsync: async (session, tx) => (await active(session, tx))?.member ?? null,
    touch(session) {
      const now = Date.now();
      return store.auth.touchSession(hash(session), now, now - touchGrainMs);
    },
    out: (session) => store.auth.deleteSession(hash(session)),
    routes: {
      ...routes,
      /** `/in/<link>`: a member's invitation, kept by this browser for an hour while they sign in. */
      async "/in/:link"(req: BunRequest) {
        if (!(await store.auth.checkInvite(req.params.link!)))
          return new Response("That link opens nothing.", { status: 401 });
        set(req, "invited", req.params.link!, HOUR);
        return new Response(null, { status: 302, headers: { location: "/sign-in", "referrer-policy": "no-referrer" } });
      },
      /** `/session`: which of the member's sessions (`a-session`, in `members`) is this browser's. */
      async "/session"(req: BunRequest) {
        const found = await active(req.cookies.get("session") ?? "");
        if (!found) return new Response("Sign in to come in.", { status: 401 });
        return Response.json({ sid: found.sid }, { headers: { "cache-control": "no-store" } });
      },
    },
  };
}
