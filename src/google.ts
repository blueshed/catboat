// Google OIDC sign-in (`AUTH=catboat/google`): two routes implementing the authorisation code flow with PKCE,
// `state`, `nonce`, and JWKS signature verification using Web Crypto and `node:crypto` only (zero dependencies).
import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import type { BunRequest } from "bun";

import { secure } from "./catboat.ts";
import type { SignIn } from "./sign-in.ts";

export type GoogleOptions = {
  clientId: string;
  clientSecret: string;
  redirectUri?: string;
  /** Optional Google Workspace hosted domain (`hd`): sent as a hint and required in the verified ID token. */
  hd?: string;
  authorizeUrl?: string;
  tokenUrl?: string;
  jwksUrl?: string;
  issuer?: string;
  fetch?: (input: string | URL | Request, init?: RequestInit) => Promise<Response>;
};

const AUTHORIZE_URL = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL = "https://oauth2.googleapis.com/token";
const JWKS_URL = "https://www.googleapis.com/oauth2/v3/certs";
const GOOGLE_ISSUER = "https://accounts.google.com";
const CALLBACK = "/auth/google/callback";
const COOKIE = "catboat_google";
const TX_TTL_MS = 10 * 60_000;
const DEFAULT_JWKS_MAX_AGE_MS = 300_000;

type AlgSpec = {
  kty: "RSA" | "EC";
  key: RsaHashedImportParams | EcKeyImportParams;
  verify: AlgorithmIdentifier | EcdsaParams;
};
const ALGS: Record<string, AlgSpec> = {
  RS256: {
    kty: "RSA",
    key: { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" },
    verify: "RSASSA-PKCS1-v1_5",
  },
  ES256: {
    kty: "EC",
    key: { name: "ECDSA", namedCurve: "P-256" },
    verify: { name: "ECDSA", hash: "SHA-256" },
  },
};

type Tx = { state: string; nonce: string; verifier: string; exp: number };
type Jwk = JsonWebKey & { kid?: string; kty?: string };
type Claims = {
  iss?: unknown;
  aud?: unknown;
  azp?: unknown;
  exp?: unknown;
  nbf?: unknown;
  nonce?: unknown;
  sub?: unknown;
  hd?: unknown;
};

class JwksError extends Error {}

const safeEqual = (a: string, b: string) => {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
};

const b64url = (value: string) => Buffer.from(value, "base64url");
const parseJson = (text: string): unknown => {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
};

const sign = (secret: string, body: string) => createHmac("sha256", secret).update(body).digest("base64url");
const packTx = (secret: string, tx: Tx) => {
  const body = Buffer.from(JSON.stringify(tx)).toString("base64url");
  return `${body}.${sign(secret, body)}`;
};
const unpackTx = (secret: string, raw: string | null | undefined): Tx | null => {
  if (!raw) return null;
  const dot = raw.indexOf(".");
  if (dot <= 0) return null;
  const body = raw.slice(0, dot);
  const mac = raw.slice(dot + 1);
  if (!safeEqual(mac, sign(secret, body))) return null;
  const parsed = parseJson(b64url(body).toString("utf8")) as Partial<Tx> | undefined;
  if (
    !parsed ||
    typeof parsed.state !== "string" ||
    typeof parsed.nonce !== "string" ||
    typeof parsed.verifier !== "string" ||
    typeof parsed.exp !== "number" ||
    parsed.exp <= Date.now()
  )
    return null;
  return parsed as Tx;
};

const maxAgeMs = (res: Response) => {
  const match = /(?:^|,)\s*max-age=(\d+)/i.exec(res.headers.get("cache-control") ?? "");
  return match ? Number(match[1]) * 1000 : DEFAULT_JWKS_MAX_AGE_MS;
};

/** Create a Google OIDC `SignIn` module using authorization code + PKCE, `state`, `nonce`, and JWKS verification. */
export function google(options: GoogleOptions): SignIn {
  const clientId = options.clientId.trim();
  const clientSecret = options.clientSecret.trim();
  if (!clientId || !clientSecret) throw new Error("catboat/google requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET");
  const hd = options.hd?.trim() || undefined;
  const authorizeUrl = options.authorizeUrl ?? AUTHORIZE_URL;
  const tokenUrl = options.tokenUrl ?? TOKEN_URL;
  const jwksUrl = options.jwksUrl ?? JWKS_URL;
  const customIssuer = options.issuer?.trim() || undefined;
  const canonicalIssuer = customIssuer ?? GOOGLE_ISSUER;
  const fetcher = options.fetch ?? fetch;

  const redirectUri = options.redirectUri?.trim() || undefined;
  if (redirectUri) {
    let parsed: URL;
    try {
      parsed = new URL(redirectUri);
    } catch {
      throw new Error(`GOOGLE_REDIRECT_URI must be an absolute http(s) URL ending in ${CALLBACK}`);
    }
    if ((parsed.protocol !== "https:" && parsed.protocol !== "http:") || parsed.pathname !== CALLBACK)
      throw new Error(`GOOGLE_REDIRECT_URI must use http(s) and path ${CALLBACK}`);
  }
  const callbackFor = (req: BunRequest) =>
    redirectUri || `${secure(req) ? "https" : "http"}://${req.headers.get("host") ?? new URL(req.url).host}${CALLBACK}`;

  let jwksCache: { keys: Jwk[]; expires: number } | undefined;
  async function loadJwks(force = false): Promise<Jwk[]> {
    if (!force && jwksCache && jwksCache.expires > Date.now()) return jwksCache.keys;
    let res: Response;
    try {
      res = await fetcher(jwksUrl);
    } catch (e) {
      throw new JwksError("JWKS fetch failed", { cause: e });
    }
    if (!res.ok) throw new JwksError(`JWKS returned ${res.status}`);
    const body = parseJson(await res.text()) as { keys?: unknown } | undefined;
    if (!body || !Array.isArray(body.keys)) throw new JwksError("JWKS response invalid");
    const keys = body.keys as Jwk[];
    jwksCache = { keys, expires: Date.now() + maxAgeMs(res) };
    return keys;
  }

  async function findKey(kid: string): Promise<Jwk | undefined> {
    const cached = await loadJwks(false);
    const hit = cached.find((k) => k.kid === kid);
    if (hit) return hit;
    const fresh = await loadJwks(true);
    return fresh.find((k) => k.kid === kid);
  }

  async function verifyIdToken(
    token: string,
    expectedNonce: string,
  ): Promise<{ sub: string; hd?: unknown } | Response> {
    const parts = token.split(".");
    if (parts.length !== 3 || parts.some((p) => !p))
      return new Response("Google sign-in could not be verified.", { status: 403 });
    const [headerB64, payloadB64, sigB64] = parts as [string, string, string];
    const header = parseJson(b64url(headerB64).toString("utf8")) as { alg?: unknown; kid?: unknown } | undefined;
    const claims = parseJson(b64url(payloadB64).toString("utf8")) as Claims | undefined;
    const spec = typeof header?.alg === "string" && Object.hasOwn(ALGS, header.alg) ? ALGS[header.alg] : undefined;
    if (!spec || typeof header?.kid !== "string" || !header.kid || !claims || typeof claims !== "object")
      return new Response("Google sign-in could not be verified.", { status: 403 });

    let jwk: Jwk | undefined;
    try {
      jwk = await findKey(header.kid);
    } catch {
      return new Response("Google could not complete sign-in.", { status: 502 });
    }
    if (!jwk || jwk.kty !== spec.kty) return new Response("Google sign-in could not be verified.", { status: 403 });

    let valid: boolean;
    try {
      const key = await crypto.subtle.importKey("jwk", jwk, spec.key, false, ["verify"]);
      valid = await crypto.subtle.verify(
        spec.verify,
        key,
        new Uint8Array(b64url(sigB64)),
        new TextEncoder().encode(`${headerB64}.${payloadB64}`),
      );
    } catch {
      return new Response("Google sign-in could not be verified.", { status: 403 });
    }
    if (!valid) return new Response("Google sign-in could not be verified.", { status: 403 });

    const now = Date.now();
    const issOk = customIssuer
      ? claims.iss === customIssuer
      : claims.iss === "https://accounts.google.com" || claims.iss === "accounts.google.com";
    const audOk =
      (claims.aud === clientId && (claims.azp === undefined || claims.azp === clientId)) ||
      (Array.isArray(claims.aud) && claims.aud.includes(clientId) && claims.azp === clientId);
    const expOk = typeof claims.exp === "number" && claims.exp * 1000 > now;
    const nbfOk = claims.nbf === undefined || (typeof claims.nbf === "number" && claims.nbf * 1000 <= now);
    const nonceOk = typeof claims.nonce === "string" && safeEqual(claims.nonce, expectedNonce);
    const subOk = typeof claims.sub === "string" && claims.sub.trim() !== "";
    if (!issOk || !audOk || !expOk || !nbfOk || !nonceOk || !subOk)
      return new Response("Google sign-in could not be verified.", { status: 403 });
    if (hd && claims.hd !== hd)
      return new Response("This account is not in the allowed Google Workspace domain.", { status: 403 });
    return { sub: claims.sub as string, hd: claims.hd };
  }

  return {
    routes: (signedIn) => ({
      "/sign-in"(req: BunRequest) {
        const state = randomBytes(24).toString("base64url");
        const nonce = randomBytes(24).toString("base64url");
        const verifier = randomBytes(32).toString("base64url");
        const challenge = createHash("sha256").update(verifier).digest("base64url");
        req.cookies.set(COOKIE, packTx(clientSecret, { state, nonce, verifier, exp: Date.now() + TX_TTL_MS }), {
          httpOnly: true,
          sameSite: "lax",
          secure: secure(req),
          path: CALLBACK,
          maxAge: TX_TTL_MS / 1000,
        });
        const target = new URL(authorizeUrl);
        target.search = new URLSearchParams({
          client_id: clientId,
          redirect_uri: callbackFor(req),
          response_type: "code",
          scope: "openid",
          state,
          nonce,
          code_challenge: challenge,
          code_challenge_method: "S256",
          ...(hd && { hd }),
        }).toString();
        return new Response(null, {
          status: 302,
          headers: { location: target.toString(), "cache-control": "no-store" },
        });
      },
      async [CALLBACK](req: BunRequest) {
        const rawCookie = req.cookies.get(COOKIE);
        req.cookies.delete({ name: COOKIE, path: CALLBACK });
        const params = new URL(req.url).searchParams;
        if (params.get("error")) return new Response("Google sign-in was cancelled or refused.", { status: 403 });
        const code = params.get("code");
        const state = params.get("state");
        const tx = unpackTx(clientSecret, rawCookie);
        if (!code || !state || !tx || !safeEqual(state, tx.state))
          return new Response("Invalid or expired sign-in state: try signing in again.", { status: 400 });

        let tokenRes: Response;
        try {
          tokenRes = await fetcher(tokenUrl, {
            method: "POST",
            headers: { "content-type": "application/x-www-form-urlencoded" },
            body: new URLSearchParams({
              grant_type: "authorization_code",
              code,
              client_id: clientId,
              client_secret: clientSecret,
              redirect_uri: callbackFor(req),
              code_verifier: tx.verifier,
            }),
          });
        } catch {
          return new Response("Google could not complete sign-in.", { status: 502 });
        }
        if (!tokenRes.ok) return new Response("Google could not complete sign-in.", { status: 502 });
        const tokens = parseJson(await tokenRes.text()) as { id_token?: unknown } | undefined;
        if (typeof tokens?.id_token !== "string")
          return new Response("Google could not complete sign-in.", { status: 502 });

        const verified = await verifyIdToken(tokens.id_token, tx.nonce);
        if (verified instanceof Response) return verified;
        return signedIn(req, { issuer: canonicalIssuer, subject: verified.sub });
      },
    }),
  };
}

export default function (settings: Record<string, string | undefined> = process.env): SignIn {
  return google({
    clientId: settings.GOOGLE_CLIENT_ID ?? "",
    clientSecret: settings.GOOGLE_CLIENT_SECRET ?? "",
    redirectUri: settings.GOOGLE_REDIRECT_URI,
    hd: settings.GOOGLE_HD,
  });
}
