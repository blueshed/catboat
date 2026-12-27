// Signing in with Google (`AUTH=catboat/google`), by OpenID Connect: `/sign-in` sends the browser to Google, which
// sends it back with a code; the code is exchanged for an ID token, and the token's signature and claims are checked
// before the account it names is signed in.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import type { BunRequest } from "bun";

import { secure } from "../../../runtime/routes.ts";
import type { SignIn } from "./sign-in.ts";

export type GoogleOptions = {
  clientId: string;
  clientSecret: string;
  /** Where Google sends the browser back, as it is registered there. Unsaid, it is on the host the browser asked. */
  redirectUri?: string;
  /** The Google Workspace domain an account must be of. */
  hd?: string;
  /** Another `fetch`, for a test. */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
};

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUER = "https://accounts.google.com";
const CALLBACK = "/auth/google/callback";

/** What a browser keeps while it is at Google, signed, so that only this app can have given it: the `state` Google
 * brings back, the `nonce` its token must hold, and what proves the code was asked for here (PKCE). */
type Trip = { state: string; nonce: string; verifier: string; exp: number };
const COOKIE = "catboat_google";
const TRIP_MS = 10 * 60_000;

type Key = JsonWebKey & { kid?: string };
type Claims = {
  iss?: string;
  aud?: string;
  azp?: string;
  exp?: number;
  nbf?: number;
  nonce?: string;
  sub?: string;
  hd?: string;
};
const RS256 = { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };

const random = () => randomBytes(32).toString("base64url");
const same = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};
const parsed = (base64url: string): unknown => {
  try {
    return JSON.parse(Buffer.from(base64url, "base64url").toString());
  } catch {
    return null;
  }
};

/** Whether what a token claims was said by Google, now, to this app, of the sign-in begun with `nonce`. */
function isFor({ iss, aud, azp, exp, nbf, nonce: its }: Claims, clientId: string, nonce: string) {
  const now = Date.now() / 1000;
  return (
    (iss === ISSUER || iss === "accounts.google.com") &&
    aud === clientId &&
    (azp ?? clientId) === clientId &&
    exp! > now &&
    (nbf ?? 0) <= now &&
    same(its ?? "", nonce)
  );
}

/** Signing in with Google, as `AUTH` takes it. */
export function google(options: GoogleOptions): SignIn {
  const clientId = options.clientId.trim();
  const clientSecret = options.clientSecret.trim();
  if (!clientId || !clientSecret) throw new Error("catboat/google requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET");
  const hd = options.hd?.trim();
  const redirectUri = options.redirectUri?.trim();
  if (redirectUri) {
    const at = URL.parse(redirectUri);
    if (!at) throw new Error(`GOOGLE_REDIRECT_URI must be an absolute http(s) URL ending in ${CALLBACK}`);
    if (!/^https?:$/.test(at.protocol) || at.pathname !== CALLBACK)
      throw new Error(`GOOGLE_REDIRECT_URI must use http(s) and path ${CALLBACK}`);
  }
  const callbackFor = (req: BunRequest) =>
    redirectUri || `${secure(req) ? "https" : "http"}://${new URL(req.url).host}${CALLBACK}`;

  const sign = (body: string) => createHmac("sha256", clientSecret).update(body).digest("base64url");
  const packed = (trip: Trip) => {
    const body = Buffer.from(JSON.stringify(trip)).toString("base64url");
    return `${body}.${sign(body)}`;
  };
  const tripIn = (cookie: string | null) => {
    const [body = "", mac = ""] = (cookie ?? "").split(".");
    const trip = same(mac, sign(body)) ? (parsed(body) as Trip) : null;
    return trip && trip.exp > Date.now() ? trip : null;
  };

  const ask = async (url: string, init?: RequestInit) => {
    const res = await (options.fetch ?? fetch)(url, init);
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    return res;
  };

  let known = { keys: [] as Key[], until: 0 };
  /** Google's key of this id, from those it gave for as long as it said; one not among them may be newer. */
  async function keyOf(kid: string) {
    const kept = known.until > Date.now() && known.keys.find((key) => key.kid === kid);
    if (kept) return kept;
    const res = await ask(KEYS_URL);
    const { keys } = (await res.json()) as { keys: Key[] };
    const key = keys.find((k) => k.kid === kid);
    const seconds = Number(/max-age=(\d+)/i.exec(res.headers.get("cache-control") ?? "")?.[1] ?? 300);
    known = { keys, until: Date.now() + seconds * 1000 };
    return key;
  }

  /** What an ID token claims, where Google signed it. */
  async function claimsIn(token: string) {
    const [head = "", body = "", signature = "", ...more] = token.split(".");
    const { alg, kid } = (parsed(head) ?? {}) as { alg?: unknown; kid?: unknown };
    if (alg !== "RS256" || typeof kid !== "string" || more.length) return null;
    const jwk = await keyOf(kid);
    if (!jwk) return null;
    const signed = await crypto.subtle
      .importKey("jwk", jwk, RS256, false, ["verify"])
      .then((key) =>
        crypto.subtle.verify(RS256, key, Buffer.from(signature, "base64url"), Buffer.from(`${head}.${body}`)),
      )
      .catch(() => false);
    return signed ? (parsed(body) as Claims) : null;
  }

  return {
    routes: (signedIn) => ({
      "/sign-in"(req) {
        const trip = { state: random(), nonce: random(), verifier: random(), exp: Date.now() + TRIP_MS };
        req.cookies.set(COOKIE, packed(trip), {
          httpOnly: true,
          sameSite: "lax",
          secure: secure(req),
          path: CALLBACK,
          maxAge: TRIP_MS / 1000,
        });
        const asks = new URLSearchParams({
          client_id: clientId,
          redirect_uri: callbackFor(req),
          response_type: "code",
          scope: "openid",
          state: trip.state,
          nonce: trip.nonce,
          code_challenge: createHash("sha256").update(trip.verifier).digest("base64url"),
          code_challenge_method: "S256",
          ...(hd && { hd }),
        });
        return new Response(null, {
          status: 302,
          headers: { location: `${AUTHORIZE_URL}?${String(asks)}`, "cache-control": "no-store" },
        });
      },
      async [CALLBACK](req) {
        const trip = tripIn(req.cookies.get(COOKIE));
        req.cookies.delete({ name: COOKIE, path: CALLBACK });
        const said = new URL(req.url).searchParams;
        if (said.get("error")) return new Response("Google sign-in was cancelled or refused.", { status: 403 });
        const code = said.get("code");
        if (!code || !trip || !same(said.get("state") ?? "", trip.state))
          return new Response("Invalid or expired sign-in state: try signing in again.", { status: 400 });

        let claims: Claims | null;
        try {
          const body = new URLSearchParams({
            grant_type: "authorization_code",
            code,
            client_id: clientId,
            client_secret: clientSecret,
            redirect_uri: callbackFor(req),
            code_verifier: trip.verifier,
          });
          const res = await ask(TOKEN_URL, { method: "POST", body });
          claims = await claimsIn(((await res.json()) as { id_token: string }).id_token);
        } catch {
          return new Response("Google could not complete sign-in.", { status: 502 });
        }

        if (!claims || !isFor(claims, clientId, trip.nonce))
          return new Response("Google sign-in could not be verified.", { status: 403 });
        if (hd && claims.hd !== hd)
          return new Response("This account is not in the allowed Google Workspace domain.", { status: 403 });
        return signedIn(req, { issuer: ISSUER, subject: claims.sub ?? "" });
      },
    }),
  };
}

export default (settings: Record<string, string | undefined> = process.env): SignIn =>
  google({
    clientId: settings.GOOGLE_CLIENT_ID ?? "",
    clientSecret: settings.GOOGLE_CLIENT_SECRET ?? "",
    redirectUri: settings.GOOGLE_REDIRECT_URI,
    hd: settings.GOOGLE_HD,
  });
