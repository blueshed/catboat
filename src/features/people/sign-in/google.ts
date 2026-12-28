// Signing in with Google (`AUTH=catboat/google`), by OpenID Connect. `/sign-in` sends the browser to Google, and Google sends it back
// with a code. The code is exchanged for a token that says which account it is, and who the token is from and for is checked before
// anybody is signed in.
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import type { BunRequest } from "bun";

import { secure } from "../../../runtime/routes.ts";
import type { SignIn } from "./sign-in.ts";

export type GoogleOptions = {
  clientId: string;
  clientSecret: string;
  /** Where Google sends the browser back to, as it is registered at Google. If it isn't given, it is on the host the browser asked. */
  redirectUri?: string;
  /** The Google Workspace domain that an account must belong to, if any. */
  hd?: string;
  /** Used in place of `fetch`, in tests. */
  fetch?: (input: string, init?: RequestInit) => Promise<Response>;
};

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const KEYS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const ISSUER = "https://accounts.google.com";
const CALLBACK = "/auth/google/callback";

/** What a browser keeps in a cookie while it is at Google. It is signed, so that only this app can have made it. */
type Attempt = {
  /** Google sends this back with the browser, which shows that the sign-in was begun here. */
  state: string;
  /** Google puts this in the token, which shows that the token is for this sign-in and not an older one. */
  nonce: string;
  /** Google gives a token only to whoever has this, so a stolen code is no use (PKCE). */
  verifier: string;
  exp: number;
};
const COOKIE = "catboat_google";
const ATTEMPT_MS = 10 * 60_000;

/** One of the keys that Google signs tokens with. */
type Key = JsonWebKey & { kid?: string };
/** What a token says, by the names OpenID Connect gives each. */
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
/** Whether two texts are the same, in a time that doesn't tell how much of them is. */
const isSame = (a: string, b: string) => {
  const [x, y] = [Buffer.from(a), Buffer.from(b)];
  return x.length === y.length && timingSafeEqual(x, y);
};
const parseBase64 = (base64url: string): unknown => {
  try {
    return JSON.parse(Buffer.from(base64url, "base64url").toString());
  } catch {
    return null;
  }
};

/** Whether a token is from Google, for this app and this sign-in, and hasn't ended. */
function isForUs(claims: Claims, clientId: string, nonce: string) {
  const now = Date.now() / 1000;
  const isFromGoogle = claims.iss === ISSUER || claims.iss === "accounts.google.com";
  const isForThisApp = claims.aud === clientId && (claims.azp ?? clientId) === clientId;
  const isCurrent = claims.exp! > now && (claims.nbf ?? 0) <= now;
  return isFromGoogle && isForThisApp && isCurrent && isSame(claims.nonce ?? "", nonce);
}

function checkRedirect(redirectUri: string) {
  const url = URL.parse(redirectUri);
  if (!url) throw new Error(`GOOGLE_REDIRECT_URI must be an absolute http(s) URL ending in ${CALLBACK}`);
  if (!/^https?:$/.test(url.protocol) || url.pathname !== CALLBACK)
    throw new Error(`GOOGLE_REDIRECT_URI must use http(s) and path ${CALLBACK}`);
}

/** Signing in with Google, for `AUTH`. */
export function google(options: GoogleOptions): SignIn {
  const clientId = options.clientId.trim();
  const clientSecret = options.clientSecret.trim();
  if (!clientId || !clientSecret) throw new Error("catboat/google requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET");
  const hd = options.hd?.trim();
  const redirectUri = options.redirectUri?.trim();
  if (redirectUri) checkRedirect(redirectUri);
  const callbackFor = (req: BunRequest) =>
    redirectUri || `${secure(req) ? "https" : "http"}://${new URL(req.url).host}${CALLBACK}`;

  const sign = (body: string) => createHmac("sha256", clientSecret).update(body).digest("base64url");
  function toCookie(attempt: Attempt) {
    const body = Buffer.from(JSON.stringify(attempt)).toString("base64url");
    return `${body}.${sign(body)}`;
  }
  function fromCookie(cookie: string | null) {
    const [body = "", signature = ""] = (cookie ?? "").split(".");
    const attempt = isSame(signature, sign(body)) ? (parseBase64(body) as Attempt) : null;
    return attempt && attempt.exp > Date.now() ? attempt : null;
  }

  async function askGoogle(url: string, init?: RequestInit) {
    const res = await (options.fetch ?? fetch)(url, init);
    if (!res.ok) throw new Error(`${url} answered ${res.status}`);
    return res;
  }

  let known = { keys: [] as Key[], until: 0 };
  /** Google's key with this id. The keys are kept for as long as Google says, and asked for again if this one isn't among them, as it
   * may be new. */
  async function findKey(kid: string) {
    const kept = known.until > Date.now() && known.keys.find((key) => key.kid === kid);
    if (kept) return kept;
    const res = await askGoogle(KEYS_URL);
    const { keys } = (await res.json()) as { keys: Key[] };
    const found = keys.find((key) => key.kid === kid);
    const seconds = Number(/max-age=(\d+)/i.exec(res.headers.get("cache-control") ?? "")?.[1] ?? 300);
    known = { keys, until: Date.now() + seconds * 1000 };
    return found;
  }

  /** What a token says, or null if Google didn't sign it. */
  async function readToken(token: string) {
    const [head = "", body = "", signature = "", ...more] = token.split(".");
    const { alg, kid } = (parseBase64(head) ?? {}) as { alg?: unknown; kid?: unknown };
    if (alg !== "RS256" || typeof kid !== "string" || more.length) return null;
    const found = await findKey(kid);
    if (!found) return null;
    const isSigned = await crypto.subtle
      .importKey("jwk", found, RS256, false, ["verify"])
      .then((key) =>
        crypto.subtle.verify(RS256, key, Buffer.from(signature, "base64url"), Buffer.from(`${head}.${body}`)),
      )
      .catch(() => false);
    return isSigned ? (parseBase64(body) as Claims) : null;
  }

  async function exchangeCode(code: string, { verifier }: Attempt, req: BunRequest) {
    const body = new URLSearchParams({
      grant_type: "authorization_code",
      code,
      client_id: clientId,
      client_secret: clientSecret,
      redirect_uri: callbackFor(req),
      code_verifier: verifier,
    });
    const res = await askGoogle(TOKEN_URL, { method: "POST", body });
    return readToken(((await res.json()) as { id_token: string }).id_token);
  }

  /** `/sign-in`: send the browser to Google. */
  function begin(req: BunRequest) {
    const attempt = { state: random(), nonce: random(), verifier: random(), exp: Date.now() + ATTEMPT_MS };
    req.cookies.set(COOKIE, toCookie(attempt), {
      httpOnly: true,
      sameSite: "lax",
      secure: secure(req),
      path: CALLBACK,
      maxAge: ATTEMPT_MS / 1000,
    });
    const query = new URLSearchParams({
      client_id: clientId,
      redirect_uri: callbackFor(req),
      response_type: "code",
      scope: "openid",
      state: attempt.state,
      nonce: attempt.nonce,
      code_challenge: createHash("sha256").update(attempt.verifier).digest("base64url"),
      code_challenge_method: "S256",
      ...(hd && { hd }),
    });
    return new Response(null, {
      status: 302,
      headers: { location: `${AUTHORIZE_URL}?${String(query)}`, "cache-control": "no-store" },
    });
  }

  return {
    routes: (signedIn) => ({
      "/sign-in": begin,
      /** Google sends the browser back here, with a code. */
      async [CALLBACK](req) {
        const attempt = fromCookie(req.cookies.get(COOKIE));
        req.cookies.delete({ name: COOKIE, path: CALLBACK });
        const query = new URL(req.url).searchParams;
        if (query.get("error")) return new Response("Google sign-in was cancelled or refused.", { status: 403 });
        const code = query.get("code");
        if (!code || !attempt || !isSame(query.get("state") ?? "", attempt.state))
          return new Response("Invalid or expired sign-in state: try signing in again.", { status: 400 });

        let claims: Claims | null;
        try {
          claims = await exchangeCode(code, attempt, req);
        } catch {
          return new Response("Google could not complete sign-in.", { status: 502 });
        }
        if (!claims || !isForUs(claims, clientId, attempt.nonce))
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
