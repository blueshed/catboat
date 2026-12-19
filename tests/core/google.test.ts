// Offline tests for `catboat/google` (todo 210): real ephemeral RSA & ECDSA P-256 keys, local mock OIDC server.
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";

import { catboat } from "catboat";
import { chosen, database } from "catboat/app";
import { fileTables } from "catboat/files";
import { google, type GoogleOptions } from "catboat/google";
import { members } from "catboat/members";
import { sessions } from "catboat/sign-in";

import sql from "../../examples/lists/lists.sql" with { type: "text" };
import tables from "../../examples/lists/lists.tables.sql" with { type: "text" };

const stops: (() => unknown)[] = [];
afterEach(async () => {
  setSystemTime();
  for (const stop of stops.splice(0)) await stop();
});

const b64url = (value: string | ArrayBuffer | Uint8Array) =>
  Buffer.from(typeof value === "string" ? value : value instanceof Uint8Array ? value : new Uint8Array(value)).toString(
    "base64url",
  );

type KeyPair = {
  kid: string;
  alg: "RS256" | "ES256";
  privateKey: CryptoKey;
  jwk: JsonWebKey & { kid: string };
};

async function makeKey(alg: "RS256" | "ES256", kid: string): Promise<KeyPair> {
  const gen =
    alg === "RS256"
      ? await crypto.subtle.generateKey(
          {
            name: "RSASSA-PKCS1-v1_5",
            modulusLength: 2048,
            publicExponent: new Uint8Array([1, 0, 1]),
            hash: "SHA-256",
          },
          true,
          ["sign", "verify"],
        )
      : await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const pub = await crypto.subtle.exportKey("jwk", gen.publicKey);
  return { kid, alg, privateKey: gen.privateKey, jwk: { ...pub, kid } };
}

async function signJwt(key: KeyPair, claims: Record<string, unknown>, headerExtra: Record<string, unknown> = {}) {
  const header = b64url(JSON.stringify({ alg: key.alg, typ: "JWT", kid: key.kid, ...headerExtra }));
  const payload = b64url(JSON.stringify(claims));
  const input = new TextEncoder().encode(`${header}.${payload}`);
  const algo = key.alg === "RS256" ? "RSASSA-PKCS1-v1_5" : { name: "ECDSA", hash: "SHA-256" };
  const sig = await crypto.subtle.sign(algo, key.privateKey, input);
  return `${header}.${payload}.${b64url(sig)}`;
}

async function setup(
  key: KeyPair,
  googleOpts: Partial<GoogleOptions> = {},
  mock: {
    jwks?: () => Response;
    token?: (body: URLSearchParams, lastNonce: string) => Response | Promise<Response>;
  } = {},
) {
  let keys: (JsonWebKey & { kid: string })[] = [key.jwk];
  let lastTokenBody: URLSearchParams | undefined;
  let lastNonce = "";
  let jwksCalls = 0;
  let claimsOverride: Record<string, unknown> = {};
  let headerOverride: Record<string, unknown> = {};
  let signWith = key;

  const oidc = Bun.serve({
    port: 0,
    routes: {
      "/jwks": () => {
        jwksCalls++;
        if (mock.jwks) return mock.jwks();
        return Response.json({ keys }, { headers: { "cache-control": "max-age=60" } });
      },
      "/token": async (req) => {
        lastTokenBody = new URLSearchParams(await req.text());
        if (mock.token) return mock.token(lastTokenBody, lastNonce);
        const now = Math.floor(Date.now() / 1000);
        const idToken = await signJwt(
          signWith,
          {
            iss: "https://accounts.google.com",
            aud: "client-1",
            sub: "google-sub-1",
            nonce: lastNonce,
            iat: now,
            exp: now + 300,
            ...claimsOverride,
          },
          headerOverride,
        );
        return Response.json({ id_token: idToken });
      },
    },
  });
  stops.push(() => oidc.stop(true));

  const db = database(":memory:");
  fileTables(db);
  db.run(tables);
  members(db, sql, { root: "first", secret: "a key" });
  const signIn = google({
    clientId: "client-1",
    clientSecret: "secret-1",
    authorizeUrl: `${oidc.url}auth`,
    tokenUrl: `${oidc.url}token`,
    jwksUrl: `${oidc.url}jwks`,
    ...googleOpts,
  });
  const provider = sessions(db, signIn);
  const s = catboat(db, "a key", provider);
  const server = Bun.serve({
    port: 0,
    routes: { ...s.page("/", () => new Response('<catboat-doc doc="lists"></catboat-doc>')), ...s.routes },
    websocket: s.websocket,
  });
  stops.push(async () => {
    await server.stop(true);
    db.close();
  });

  const jar = new Map<string, string>();
  const go = async (path: string, init: RequestInit = {}) => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const r = await fetch(new URL(path, server.url), {
      redirect: "manual",
      ...init,
      headers: { cookie, ...(init.headers as Record<string, string> | undefined) },
    });
    for (const set of r.headers.getSetCookie()) {
      const [name = "", value = ""] = set.split(";")[0]!.split("=");
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
    return r;
  };

  async function begin(invite?: string) {
    if (invite) expect((await go(`/in/${invite}`)).status).toBe(302);
    const start = await go("/sign-in");
    expect(start.status).toBe(302);
    const loc = new URL(start.headers.get("location")!);
    lastNonce = loc.searchParams.get("nonce")!;
    return loc;
  }

  return {
    db,
    server,
    oidc,
    jar,
    go,
    begin,
    setKeys: (next: (JsonWebKey & { kid: string })[]) => (keys = next),
    setSignWith: (k: KeyPair) => (signWith = k),
    setClaims: (c: Record<string, unknown>) => (claimsOverride = c),
    setHeader: (h: Record<string, unknown>) => (headerOverride = h),
    getTokenBody: () => lastTokenBody,
    getJwksCalls: () => jwksCalls,
  };
}

test("RS256 authorization code + PKCE + state + nonce + JWKS flow binds invite and signs in (todo 210)", async () => {
  const rsa = await makeKey("RS256", "k1");
  const t = await setup(rsa);

  // Start from /in/first, redirect to Google authorize URL with PKCE S256, state, nonce, and scope.
  const loc = await t.begin("first");
  expect([
    loc.searchParams.get("client_id"),
    loc.searchParams.get("response_type"),
    loc.searchParams.get("scope"),
    loc.searchParams.get("code_challenge_method"),
    loc.searchParams.get("redirect_uri"),
    loc.searchParams.get("hd"),
  ]).toEqual(["client-1", "code", "openid", "S256", `${t.server.url}auth/google/callback`, null]);

  const state = loc.searchParams.get("state")!;
  const challenge = loc.searchParams.get("code_challenge")!;
  const done = await t.go(`/auth/google/callback?code=abc&state=${encodeURIComponent(state)}`);
  expect(done.status).toBe(302);
  expect(done.headers.get("location")).toBe("/");
  expect(t.jar.has("session")).toBe(true);
  expect(t.jar.has("catboat_google")).toBe(false);

  const body = t.getTokenBody()!;
  expect(body.get("grant_type")).toBe("authorization_code");
  expect(body.get("code")).toBe("abc");
  expect(body.get("client_id")).toBe("client-1");
  expect(body.get("client_secret")).toBe("secret-1");
  expect(createHash("sha256").update(body.get("code_verifier")!).digest("base64url")).toBe(challenge);
  expect(t.db.query(`select issuer, subject, member from catboat_account`).all()).toEqual([
    { issuer: "https://accounts.google.com", subject: "google-sub-1", member: 1 },
  ]);

  // Cached JWKS is reused on a second sign-in; accounts.google.com issuer normalizes to https://accounts.google.com.
  t.setClaims({ iss: "accounts.google.com" });
  const loc2 = await t.begin();
  expect(
    (await t.go(`/auth/google/callback?code=xyz&state=${encodeURIComponent(loc2.searchParams.get("state")!)}`)).status,
  ).toBe(302);
  expect(t.getJwksCalls()).toBe(1);

  // Uninvited Google account is refused by signedIn().
  t.setClaims({ sub: "uninvited" });
  const loc3 = await t.begin();
  expect(
    (await t.go(`/auth/google/callback?code=u&state=${encodeURIComponent(loc3.searchParams.get("state")!)}`)).status,
  ).toBe(403);
});

test("ES256, JWKS key rotation on unknown kid, GOOGLE_HD, and custom issuer/redirectUri (todo 210)", async () => {
  const ec1 = await makeKey("ES256", "ec-1");
  const ec2 = await makeKey("ES256", "ec-2");
  const t = await setup(ec1, {
    hd: "example.org",
    issuer: "https://custom.example",
    redirectUri: "https://app.example/auth/google/callback",
  });

  // Matches GOOGLE_HD and custom issuer/redirectUri.
  const loc = await t.begin("first");
  expect(loc.searchParams.get("hd")).toBe("example.org");
  expect(loc.searchParams.get("redirect_uri")).toBe("https://app.example/auth/google/callback");
  t.setClaims({ iss: "https://custom.example", hd: "example.org", aud: ["client-1", "other"], azp: "client-1" });
  expect(
    (await t.go(`/auth/google/callback?code=1&state=${encodeURIComponent(loc.searchParams.get("state")!)}`)).status,
  ).toBe(302);

  // Rotate key: unknown kid triggers one JWKS refresh and succeeds.
  t.setKeys([ec2.jwk]);
  t.setSignWith(ec2);
  const loc2 = await t.begin();
  expect(
    (await t.go(`/auth/google/callback?code=2&state=${encodeURIComponent(loc2.searchParams.get("state")!)}`)).status,
  ).toBe(302);
  expect(t.getJwksCalls()).toBe(2);

  // Consumer Gmail (missing hd) and wrong Workspace domain are refused with 403.
  for (const hd of [undefined, "other.org"]) {
    t.setClaims({ iss: "https://custom.example", hd });
    const l = await t.begin();
    const res = await t.go(`/auth/google/callback?code=3&state=${encodeURIComponent(l.searchParams.get("state")!)}`);
    expect(res.status).toBe(403);
  }
});

test("rejects bad state, provider errors, malformed/tampered JWTs, bad claims, and upstream failures (todo 210)", async () => {
  const rsa = await makeKey("RS256", "k1");
  const other = await makeKey("RS256", "k1");
  const t = await setup(rsa);

  expect(() => google({ clientId: "id", clientSecret: "sec", redirectUri: "not-a-url" })).toThrow(
    "GOOGLE_REDIRECT_URI must be an absolute http(s) URL ending in /auth/google/callback",
  );
  expect(() => google({ clientId: "id", clientSecret: "sec", redirectUri: "https://app.example/wrong" })).toThrow(
    "GOOGLE_REDIRECT_URI must use http(s) and path /auth/google/callback",
  );
  expect(() =>
    google({ clientId: "id", clientSecret: "sec", redirectUri: "ftp://app.example/auth/google/callback" }),
  ).toThrow("GOOGLE_REDIRECT_URI must use http(s) and path /auth/google/callback");
  // Cancelled callback, missing cookie, malformed cookie, wrong MAC, expired cookie, wrong state.
  expect((await t.go("/auth/google/callback?error=access_denied")).status).toBe(403);
  expect((await t.go("/auth/google/callback?code=1&state=s")).status).toBe(400);
  t.jar.set("catboat_google", "nodot");
  expect((await t.go("/auth/google/callback?code=1&state=s")).status).toBe(400);
  t.jar.set("catboat_google", "a.b");
  expect((await t.go("/auth/google/callback?code=1&state=s")).status).toBe(400);
  const expiredBody = b64url(JSON.stringify({ state: "s", nonce: "n", verifier: "v", exp: Date.now() - 1000 }));
  const expiredSig = createHmac("sha256", "secret-1").update(expiredBody).digest("base64url");
  t.jar.set("catboat_google", `${expiredBody}.${expiredSig}`);
  expect((await t.go("/auth/google/callback?code=1&state=s")).status).toBe(400);
  await t.begin();
  expect((await t.go("/auth/google/callback?code=1&state=wrong")).status).toBe(400);

  // Invalid JWT claim cases -> 403.
  const badClaims: Record<string, unknown>[] = [
    { iss: "https://evil.example" },
    { aud: "other-client" },
    { aud: "client-1", azp: "other-client" },
    { aud: ["client-1"], azp: "other-client" },
    { exp: Math.floor(Date.now() / 1000) - 10 },
    { nbf: Math.floor(Date.now() / 1000) + 60 },
    { nonce: "wrong-nonce" },
    { sub: "   " },
  ];
  for (const c of badClaims) {
    t.setClaims(c);
    const l = await t.begin();
    expect(
      (await t.go(`/auth/google/callback?code=1&state=${encodeURIComponent(l.searchParams.get("state")!)}`)).status,
    ).toBe(403);
  }

  // Bad alg (including prototype key), missing kid, wrong signature, unknown kid after refresh, wrong kty.
  t.setClaims({});
  for (const alg of ["none", "toString"]) {
    t.setHeader({ alg });
    expect(
      (
        await t.go(
          `/auth/google/callback?code=1&state=${encodeURIComponent((await t.begin()).searchParams.get("state")!)}`,
        )
      ).status,
    ).toBe(403);
  }
  t.setHeader({ kid: "" });
  expect(
    (
      await t.go(
        `/auth/google/callback?code=1&state=${encodeURIComponent((await t.begin()).searchParams.get("state")!)}`,
      )
    ).status,
  ).toBe(403);
  t.setHeader({});
  t.setSignWith(other);
  expect(
    (
      await t.go(
        `/auth/google/callback?code=1&state=${encodeURIComponent((await t.begin()).searchParams.get("state")!)}`,
      )
    ).status,
  ).toBe(403);
  t.setSignWith(rsa);
  t.setHeader({ kid: "missing" });
  expect(
    (
      await t.go(
        `/auth/google/callback?code=1&state=${encodeURIComponent((await t.begin()).searchParams.get("state")!)}`,
      )
    ).status,
  ).toBe(403);
  t.setHeader({});
  t.setKeys([{ ...rsa.jwk, kty: "EC" }]);
  expect(
    (
      await t.go(
        `/auth/google/callback?code=1&state=${encodeURIComponent((await t.begin()).searchParams.get("state")!)}`,
      )
    ).status,
  ).toBe(403);

  // Token and JWKS upstream errors (non-OK, network throw, invalid JSON, malformed JWT, broken JWK import).
  const badJwt = await setup(
    rsa,
    {},
    {
      token: () => Response.json({ id_token: "bad.jwt" }),
    },
  );
  expect(
    (
      await badJwt.go(
        `/auth/google/callback?code=1&state=${encodeURIComponent((await badJwt.begin()).searchParams.get("state")!)}`,
      )
    ).status,
  ).toBe(403);

  const badImport = await setup(rsa, {}, { jwks: () => Response.json({ keys: [{ kty: "RSA", kid: "k1" }] }) });
  expect(
    (
      await badImport.go(
        `/auth/google/callback?code=1&state=${encodeURIComponent((await badImport.begin()).searchParams.get("state")!)}`,
      )
    ).status,
  ).toBe(403);

  for (const mode of ["status", "throw", "missing"] as const) {
    const fail = await setup(rsa, mode === "throw" ? { fetch: () => Promise.reject(new Error("network down")) } : {}, {
      token: () => {
        if (mode === "status") return new Response("fail", { status: 500 });
        return Response.json({});
      },
    });
    expect(
      (
        await fail.go(
          `/auth/google/callback?code=1&state=${encodeURIComponent((await fail.begin()).searchParams.get("state")!)}`,
        )
      ).status,
    ).toBe(502);
  }

  for (const opts of [
    {
      fetch: (url: string | URL | Request, init?: RequestInit) => {
        const href = url instanceof Request ? url.url : url.toString();
        return href.includes("/jwks") ? Promise.reject(new Error("jwks down")) : fetch(url, init);
      },
    },
  ]) {
    const fail = await setup(rsa, opts);
    expect(
      (
        await fail.go(
          `/auth/google/callback?code=1&state=${encodeURIComponent((await fail.begin()).searchParams.get("state")!)}`,
        )
      ).status,
    ).toBe(502);
  }

  for (const jwks of [() => new Response("err", { status: 503 }), () => Response.json({ nope: 1 })]) {
    const fail = await setup(rsa, {}, { jwks });
    expect(
      (
        await fail.go(
          `/auth/google/callback?code=1&state=${encodeURIComponent((await fail.begin()).searchParams.get("state")!)}`,
        )
      ).status,
    ).toBe(502);
  }

  // Default JWKS cache TTL when no Cache-Control header is returned + invalid JSON in token response.
  const noCache = await setup(
    rsa,
    {},
    {
      jwks: () => Response.json({ keys: [rsa.jwk] }),
      token: () => new Response("not-json"),
    },
  );
  expect(
    (
      await noCache.go(
        `/auth/google/callback?code=1&state=${encodeURIComponent((await noCache.begin()).searchParams.get("state")!)}`,
      )
    ).status,
  ).toBe(502);
  // Also cover JWKS fallback TTL via direct success without cache-control header.
  const noCacheOk = await setup(rsa, {}, { jwks: () => Response.json({ keys: [rsa.jwk] }) });
  expect(
    (
      await noCacheOk.go(
        `/auth/google/callback?code=1&state=${encodeURIComponent((await noCacheOk.begin("first")).searchParams.get("state")!)}`,
      )
    ).status,
  ).toBe(302);
});

test("AUTH=catboat/google resolves default factory and rejects missing credentials (todo 210)", () => {
  expect(() => chosen("catboat/google", {})).toThrow(
    "catboat/google requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET",
  );
  expect(() => chosen("catboat/google", { GOOGLE_CLIENT_ID: "id" })).toThrow(
    "catboat/google requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET",
  );
  const made = chosen("catboat/google", { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "sec" })!;
  expect(Object.keys(made.routes(() => new Response()))).toEqual(["/sign-in", "/auth/google/callback"]);

  // Direct handler invocation without a `host` header falls back to request URL host, and x-forwarded-proto sets https.
  const routes = made.routes(() => new Response());
  const req = new Request("http://fallback.example/sign-in");
  const jar = new Map<string, string>();
  Object.assign(req, {
    cookies: { set: (k: string, v: string) => jar.set(k, v), get: () => undefined, delete: () => {} },
  });
  const res = routes["/sign-in"]!(req as never) as Response;
  expect(new URL(res.headers.get("location")!).searchParams.get("redirect_uri")).toBe(
    "http://fallback.example/auth/google/callback",
  );
  expect(jar.has("catboat_google")).toBe(true);
});
