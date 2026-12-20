// Signing in with an account of another's (Google's, as it might be), where AUTH names a sign-in: its routes prove
// whose account someone has, and end by naming it; catboat keeps the session. A session is a row of the store
// (`catboat_session`) and a cookie that holds a random value whose hash the row keeps, so a copy of the store opens
// nothing. It ends when its row goes: signed out, its days past, its member removed, or their link replaced, which
// signs them out everywhere. An account becomes a member's when their invitation, their own link, is opened before
// they sign in.
import type { Database } from "bun:sqlite";
import { createHash, randomBytes } from "node:crypto";

import type { BunRequest } from "bun";

import { type Provider, secure } from "./catboat.ts";
import { type DocStore, isSqliteDocStore, sqliteAuth } from "./store.ts";

/** Who someone is by another's service: who says so (`https://accounts.google.com`) and its own name for them
 * (Google's `sub`), never an email address. */
export type Account = { issuer: string; subject: string };
type Route = (req: BunRequest) => Response | Promise<Response>;
/** What AUTH names: routes where someone signs in with another's account, `/sign-in` first, which may wait on
 * others. The last ends with `signedIn(req, account)`, and answers with what it answers. */
export type SignIn = {
  routes(signedIn: (req: BunRequest, account: Account) => Response | Promise<Response>): Record<string, Route>;
};

export type SessionOptions = {
  /** Legacy overall lifetime in days (takes precedence over `hours` when set). */
  days?: number;
  /** Overall session lifetime in hours (defaults to 8). */
  hours?: number;
  /** Idle timeout in minutes (`0` disables idle expiry; defaults to 30). */
  idleMinutes?: number;
};

const DAY = 86_400_000;
const HOUR = 3_600_000;
const MINUTE = 60_000;
/** What the store keeps of a session's value: never the value. */
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");

/** Compute overall and idle session limits in milliseconds (`days` disables default idle expiry unless set). */
export function sessionLimits({ days, hours = 8, idleMinutes }: SessionOptions = {}) {
  const maxAgeMs = days != null ? days * DAY : hours * HOUR;
  const resolvedIdle = idleMinutes ?? (days != null ? 0 : 30);
  const idleMs = resolvedIdle > 0 ? resolvedIdle * MINUTE : 0;
  return { maxAgeMs, idleMs };
}

/** The provider for a sign-in: sessions kept in the store via `DocStore.auth` (todo 312), bounded by overall and idle
 * limits (todo 212), reporting session ids for member self-management (todo 213), and locking the store to account
 * mode so a later link-mode start refuses it (todo 208). */
export function sessions(source: Database | DocStore, signIn: SignIn, opts: SessionOptions = {}): Provider {
  const direct = !("auth" in source);
  const auth = direct
    ? sqliteAuth(
        () => source,
        (work) => Promise.resolve(source.transaction(() => work(source))()),
      )
    : source.auth;
  const { maxAgeMs, idleMs } = sessionLimits(opts);
  const touchGrainMs = idleMs > 0 ? Math.min(MINUTE, idleMs / 2) : MINUTE;
  void auth.markAccounts(Date.now(), maxAgeMs, idleMs).catch((e) => console.error("failed to mark account mode:", e));
  let notify: (() => void) | undefined;
  const active = (session: string, tx?: unknown) => {
    const now = Date.now();
    return auth.findSession(hash(session), now - maxAgeMs, idleMs ? now - idleMs : -1, tx);
  };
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
      (await auth.findAccount(issuer, subject)) ??
      (await auth.bindInvite(req.cookies.get("invited") ?? "", issuer, subject));
    if (who == null)
      return new Response("Nobody has invited this account: open your invitation, then sign in.", { status: 403 });
    const prev = req.cookies.get("session");
    const session = randomBytes(32).toString("base64url");
    const sid = randomBytes(8).toString("hex");
    const now = Date.now();
    await auth.createSession(
      hash(session),
      sid,
      who,
      now,
      now - maxAgeMs,
      idleMs ? now - idleMs : -1,
      prev ? hash(prev) : undefined,
    );
    req.cookies.delete({ name: "invited", path: "/" });
    set(req, "session", session, maxAgeMs);
    if (direct) notify?.();
    return new Response(null, { status: 302, headers: { location: "/" } });
  }

  const routes = signIn.routes(signedIn);
  if (typeof routes?.["/sign-in"] !== "function")
    throw new Error("A sign-in begins at /sign-in, and this one has no such route");
  const isSync = direct || isSqliteDocStore(source);
  return {
    cookie: "session",
    who: isSync
      ? (session) => (active(session) as { member: number; sid: string } | null)?.member ?? null
      : () => {
          throw new Error("use whoAsync() on an async store");
        },
    ...(isSync
      ? {}
      : {
          whoAsync: async (session: string, tx?: unknown) => (await active(session, tx))?.member ?? null,
        }),
    touch: (session) => {
      const now = Date.now();
      return auth.touchSession(hash(session), now, now - touchGrainMs);
    },
    out: async (session) => {
      await auth.deleteSession(hash(session));
      if (direct) notify?.();
    },
    attach: (fn) => {
      notify = fn;
    },
    routes: {
      ...routes,
      /** `/in/<link>`: a member's invitation, kept by this browser for an hour while they sign in. */
      async "/in/:link"(req: BunRequest) {
        if (!(await auth.checkInvite(req.params.link!)))
          return new Response("That link opens nothing.", { status: 401 });
        set(req, "invited", req.params.link!, HOUR);
        return new Response(null, { status: 302, headers: { location: "/sign-in", "referrer-policy": "no-referrer" } });
      },
      /** `/session`: the current browser's public session id (`a-session` key in `members`, todo 213). */
      async "/session"(req: BunRequest) {
        const found = await active(req.cookies.get("session") ?? "");
        if (!found) return new Response("Sign in to come in.", { status: 401 });
        return Response.json({ sid: found.sid }, { headers: { "cache-control": "no-store" } });
      },
    },
  };
}
