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
import { seals } from "./seal.ts";

/** Who someone is by another's service: who says so (`https://accounts.google.com`) and its own name for them
 * (Google's `sub`), never an email address. */
export type Account = { issuer: string; subject: string };
type Route = (req: BunRequest) => Response | Promise<Response>;
/** What AUTH names: routes where someone signs in with another's account, `/sign-in` first, which may wait on
 * others. The last ends with `signedIn(req, account)`, and answers with what it answers. */
export type SignIn = { routes(signedIn: (req: BunRequest, account: Account) => Response): Record<string, Route> };

const DAY = 86_400_000;
const HOUR = 3_600_000;
/** What the store keeps of a session's value: never the value. */
const hash = (value: string) => createHash("sha256").update(value).digest("base64url");

/** The provider for a sign-in: sessions kept in the store, each good for `days` until it is ended, and an
 * invitation (`/in/<link>`) that makes the account someone signs in with next their member's. */
export function sessions(db: Database, signIn: SignIn, { days = 30 } = {}): Provider {
  const { seal } = seals(db);
  const whose = db.query<{ member: number }, [string, number]>(
    `select member from catboat_session where token = ? and made > ?`,
  );
  const bound = db.query<{ member: number }, [string, string]>(
    `select member from catboat_account where issuer = ? and subject = ?`,
  );
  // a person's own link that opens (`member_links` says whose, and none past its end), whose member has no account
  // yet: an agent's, or an agent member's own, has agent = 1, and signs in by no account
  const invitee = db.query<{ who: number }, [string]>(
    `select who from member_links where token = ? and agent = 0 and who not in (select member from catboat_account)`,
  );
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
  function signedIn(req: BunRequest, { issuer, subject }: Account) {
    // a sign-in that names nobody binds nobody: "" would be one account for everyone it failed for
    if (![issuer, subject].every((s) => typeof s === "string" && s.trim()))
      return new Response("The sign-in named no account.", { status: 403 });
    const had = bound.get(issuer, subject)?.member;
    const who = had ?? invitee.get(seal(req.cookies.get("invited") ?? "")!)?.who;
    if (who == null)
      return new Response("Nobody has invited this account: open your invitation, then sign in.", { status: 403 });
    if (had == null)
      db.run(`insert into catboat_account (issuer, subject, member) values (?, ?, ?)`, [issuer, subject, who]);
    const session = randomBytes(32).toString("base64url");
    // what is past its days is let go as another begins
    db.run(`delete from catboat_session where made <= ?`, [Date.now() - days * DAY]);
    db.run(`insert into catboat_session (token, member, made) values (?, ?, ?)`, [hash(session), who, Date.now()]);
    req.cookies.delete({ name: "invited", path: "/" });
    set(req, "session", session, days * DAY);
    return new Response(null, { status: 302, headers: { location: "/" } });
  }

  const routes = signIn.routes(signedIn);
  if (typeof routes?.["/sign-in"] !== "function")
    throw new Error("A sign-in begins at /sign-in, and this one has no such route");
  return {
    cookie: "session",
    who: (session) => whose.get(hash(session), Date.now() - days * DAY)?.member ?? null,
    out: (session) => void db.run(`delete from catboat_session where token = ?`, [hash(session)]),
    routes: {
      ...routes,
      /** `/in/<link>`: a member's invitation, kept by this browser for an hour while they sign in. */
      "/in/:link"(req: BunRequest) {
        if (!invitee.get(seal(req.params.link!)!)) return new Response("That link opens nothing.", { status: 401 });
        set(req, "invited", req.params.link!, HOUR);
        return new Response(null, { status: 302, headers: { location: "/sign-in", "referrer-policy": "no-referrer" } });
      },
    },
  };
}
