// Signing in with an account at another service, such as Google. What `AUTH` names (a `SignIn`) has the routes where somebody proves
// which account is theirs. This finds the member the account belongs to, and keeps their session.
//
// An account becomes a member's when they open their invitation, which is their own link, and then sign in. A session is a random word
// in a cookie, and a row of the store (`catboat_session`) that has only a hash of it, so a copy of the store signs nobody in. The
// session ends when its row goes: they sign out, its time is up, they are removed, or their link is replaced.
import { createHash, randomBytes } from "node:crypto";

import type { BunRequest } from "bun";

import { secure } from "../../../runtime/routes.ts";
import { type DocStore } from "../../../store/store.ts";
import { logged } from "../../../store/write.ts";
import { type Provider } from "../catboat.ts";

/** An account at another service: who the service is (`https://accounts.google.com`), and what it calls the account (Google's `sub`),
 * which is never an email address, as that can change hands. */
export type Account = { issuer: string; subject: string };
type Route = (req: BunRequest) => Response | Promise<Response>;
/** The routes where somebody signs in at another service, beginning at `/sign-in`. The last of them answers with
 * `signedIn(req, account)`. */
export type SignIn = {
  routes(signedIn: (req: BunRequest, account: Account) => Response | Promise<Response>): Record<string, Route>;
};

export type SessionOptions = {
  /** How long a session lasts, in hours. It is 8, if neither this nor `days` is given. */
  hours?: number;
  /** The same in days. It is used in place of `hours`. */
  days?: number;
  /** How long a session lasts while it isn't used, in minutes. `0` is no limit. It is 30, or `0` where `days` are given. */
  idleMinutes?: number;
};

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;

const hash = (session: string) => createHash("sha256").update(session).digest("base64url");
const isText = (it: unknown) => typeof it === "string" && it.trim() !== "";

/** Those limits in milliseconds. `idleMs` is `0` if there is none. */
export function sessionLimits({ days, hours = 8, idleMinutes = days == null ? 30 : 0 }: SessionOptions = {}) {
  return { maxAgeMs: days == null ? hours * HOUR : days * DAY, idleMs: Math.max(0, idleMinutes) * MINUTE };
}

/** The `Provider` for a sign-in, for a server that is put together by hand. The store is marked as one whose people sign in with
 * accounts, so that a start without `AUTH` is refused: a link alone would let them in. */
export function sessions(store: DocStore, signIn: SignIn, opts: SessionOptions = {}): Provider {
  const provider = signedInBy(store, signIn, opts);
  const { maxAgeMs, idleMs } = sessionLimits(opts);
  void store.auth.markAccounts(Date.now(), maxAgeMs, idleMs).catch((e) => logged("failed to mark account mode:", e));
  return provider;
}

/** The `Provider` for a sign-in, with its sessions kept in the store. `store.auth` is read only once somebody signs in, so the store may be
 * made after this. */
export function signedInBy(store: Pick<DocStore, "auth">, signIn: SignIn, opts: SessionOptions = {}): Provider {
  const { maxAgeMs, idleMs } = sessionLimits(opts);
  /** A session's last use is written no more often than this, as a page may write many times a minute. */
  const touchEveryMs = idleMs ? Math.min(MINUTE, idleMs / 2) : MINUTE;
  /** A session has ended if it was made, or last used, no later than these. */
  const endedBy = (now: number) => [now - maxAgeMs, idleMs ? now - idleMs : -1] as const;
  /** When the first of the sessions found since it was last reached is over, unless it is used meanwhile. */
  let firstEnds = Infinity;
  const findHashed = (hashed: string, tx?: unknown) => {
    const found = store.auth.findSession(hashed, ...endedBy(Date.now()), tx);
    return found instanceof Promise ? found.then(noteEnd) : noteEnd(found);
  };
  function noteEnd<T extends { made: number; used: number } | null>(found: T): T {
    if (found) firstEnds = Math.min(firstEnds, found.made + maxAgeMs, idleMs ? found.used + idleMs : Infinity);
    return found;
  }
  const findSession = (session: string, tx?: unknown) => findHashed(hash(session), tx);

  const setCookie = (req: BunRequest, name: string, value: string, ms: number) =>
    req.cookies.set(name, value, {
      httpOnly: true,
      sameSite: "lax",
      secure: secure(req),
      path: "/",
      maxAge: ms / 1000,
    });

  /** Begin a session for whoever has this account. If nobody has, it becomes the account of the member whose invitation this browser
   * opened. */
  async function beginSession(req: BunRequest, { issuer, subject }: Account) {
    // with an empty name, everybody whose sign-in went wrong would have the one account
    if (!isText(issuer) || !isText(subject)) return new Response("The sign-in named no account.", { status: 403 });
    const member =
      (await store.auth.findAccount(issuer, subject)) ??
      (await store.auth.bindInvite(req.cookies.get("invited") ?? "", issuer, subject));
    const isNobodys = () =>
      new Response("Nobody has invited this account: open your invitation, then sign in.", { status: 403 });
    if (member == null) return isNobodys();

    const session = randomBytes(32).toString("base64url");
    const publicId = randomBytes(8).toString("hex");
    const replaced = req.cookies.get("session") ?? "";
    const now = Date.now();
    await store.auth.createSession(hash(session), publicId, member, now, ...endedBy(now), hash(replaced), {
      issuer,
      subject,
    });
    // the member was taken away meanwhile, or invited again to sign in with another account, and has no session
    if (!(await findSession(session))) return isNobodys();
    req.cookies.delete({ name: "invited", path: "/" });
    setCookie(req, "session", session, maxAgeMs);
    return new Response(null, { status: 302, headers: { location: "/" } });
  }

  /** `/in/<link>`: a member opens their invitation. This browser keeps it for an hour, while they sign in. */
  async function openInvitation(req: BunRequest) {
    const link = req.params.link!;
    if (!(await store.auth.checkInvite(link))) return new Response("That link opens nothing.", { status: 401 });
    setCookie(req, "invited", link, HOUR);
    return new Response(null, { status: 302, headers: { location: "/sign-in", "referrer-policy": "no-referrer" } });
  }

  /** `/session`: which of the member's sessions this browser has. The doc `members` lists them, as each `a-session`. */
  async function whichSession(req: BunRequest) {
    const found = await findSession(req.cookies.get("session") ?? "");
    if (!found) return new Response("Sign in to come in.", { status: 401 });
    return Response.json({ sid: found.sid }, { headers: { "cache-control": "no-store" } });
  }

  const routes = signIn.routes(beginSession);
  if (typeof routes?.["/sign-in"] !== "function")
    throw new Error("A sign-in begins at /sign-in, and this one has no such route");
  return {
    cookie: "session",
    who(session) {
      const found = findSession(session);
      if (found instanceof Promise) throw new Error("use whoAsync() on an async store");
      return found?.member ?? null;
    },
    whoAsync: async (session, tx) => (await findSession(session, tx))?.member ?? null,
    mayHaveEnded({ whole, tables }) {
      const isTime = Date.now() >= firstEnds;
      // every page is asked about now, and each session that goes on says again when it ends
      if (isTime) firstEnds = Infinity;
      return isTime || whole || tables.includes("catboat_session");
    },
    touch(session) {
      const now = Date.now();
      return store.auth.touchSession(hash(session), now, now - touchEveryMs);
    },
    out: (session) => store.auth.deleteSession(hash(session)),
    hashed: { hash, who: async (hashed) => (await findHashed(hashed))?.member ?? null },
    routes: { ...routes, "/in/:link": openInvitation, "/session": whichSession },
  };
}
