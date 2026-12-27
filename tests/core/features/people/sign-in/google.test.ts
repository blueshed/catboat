// Signing in with Google, as a browser does, with a stand-in for Google that signs with keys of its own.
import { afterEach, expect, setSystemTime, test } from "bun:test";
import { createHash, createHmac } from "node:crypto";

import { catboat } from "catboat";
import { chosen, database } from "catboat/app";
import { fileTables } from "catboat/files";
import { google, type GoogleOptions } from "catboat/google";
import { members } from "catboat/members";
import { sessions } from "catboat/sign-in";
import { sqliteDocStore } from "catboat/store";

import sql from "../../../../../examples/lists/lists.migration.sql" with { type: "text" };

const stops: (() => unknown)[] = [];
afterEach(async () => {
  setSystemTime();
  for (const stop of stops.splice(0)) await stop();
});

const b64url = (value: string | ArrayBuffer) =>
  Buffer.from(typeof value === "string" ? value : new Uint8Array(value)).toString("base64url");

type Key = { privateKey: CryptoKey; jwk: JsonWebKey & { kid: string } };

async function makeKey(kid: string): Promise<Key> {
  const { privateKey, publicKey } = await crypto.subtle.generateKey(
    { name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["sign", "verify"],
  );
  return { privateKey, jwk: { ...(await crypto.subtle.exportKey("jwk", publicKey)), kid } };
}

async function signJwt(key: Key, claims: object, headerExtra: object) {
  const said = [{ alg: "RS256", typ: "JWT", kid: key.jwk.kid, ...headerExtra }, claims]
    .map((part) => b64url(JSON.stringify(part)))
    .join(".");
  return `${said}.${b64url(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key.privateKey, Buffer.from(said)))}`;
}

/** An app whose members sign in with Google, one browser, and Google: `token` and `jwks` answer in its place. */
function setup(
  key: Key,
  options: Partial<GoogleOptions> = {},
  answers: { jwks?: () => Response; token?: () => Response } = {},
) {
  const theirs = {
    keys: [key.jwk],
    signWith: key,
    claims: {} as object,
    header: {} as object,
    nonce: "",
    jwksCalls: 0,
    asked: new URLSearchParams(),
  };
  async function standIn(url: string, init?: RequestInit) {
    if (url === "https://www.googleapis.com/oauth2/v3/certs") {
      theirs.jwksCalls++;
      return answers.jwks?.() ?? Response.json({ keys: theirs.keys }, { headers: { "cache-control": "max-age=60" } });
    }
    expect([url, init?.method]).toEqual(["https://oauth2.googleapis.com/token", "POST"]);
    theirs.asked = init!.body as URLSearchParams;
    if (answers.token) return answers.token();
    const now = Math.floor(Date.now() / 1000);
    const claims = {
      iss: "https://accounts.google.com",
      aud: "client-1",
      sub: "google-sub-1",
      nonce: theirs.nonce,
      iat: now,
      exp: now + 300,
      ...theirs.claims,
    };
    return Response.json({ id_token: await signJwt(theirs.signWith, claims, theirs.header) });
  }

  const db = database(":memory:");
  fileTables(db);
  members(db, "", { migrations: { lists: sql }, root: "first", secret: "a key" });
  const signIn = google({ clientId: "client-1", clientSecret: "secret-1", fetch: standIn, ...options });
  const store = sqliteDocStore(db, { secret: "a key" });
  const s = catboat(store, "a key", sessions(store, signIn));
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  stops.push(async () => {
    await server.stop(true);
    db.close();
  });

  const jar = new Map<string, string>();
  const go = async (path: string) => {
    const cookie = [...jar].map(([k, v]) => `${k}=${v}`).join("; ");
    const r = await fetch(new URL(path, server.url), { redirect: "manual", headers: { cookie } });
    for (const set of r.headers.getSetCookie()) {
      const [name = "", value = ""] = set.split(";")[0]!.split("=");
      if (value) jar.set(name, value);
      else jar.delete(name);
    }
    return r;
  };
  /** The browser sent to Google: what it is asked there. */
  async function begin() {
    const start = await go("/sign-in");
    expect(start.status).toBe(302);
    const at = new URL(start.headers.get("location")!);
    expect(at.origin + at.pathname).toBe("https://accounts.google.com/o/oauth2/v2/auth");
    theirs.nonce = at.searchParams.get("nonce")!;
    return at.searchParams;
  }
  const comeBack = (asks: URLSearchParams) =>
    go(`/auth/google/callback?code=abc&state=${encodeURIComponent(asks.get("state")!)}`);
  /** There and back: how it ends. */
  const signs = async () => (await comeBack(await begin())).status;
  return { db, server, jar, go, begin, comeBack, signs, theirs };
}

test("someone invited signs in with Google, and signs in again; someone nobody invited is refused", async () => {
  const t = setup(await makeKey("k1"));
  await t.go("/in/first");
  const asks = await t.begin();
  expect(Object.fromEntries(asks)).toEqual({
    client_id: "client-1",
    redirect_uri: `${t.server.url}auth/google/callback`,
    response_type: "code",
    scope: "openid",
    state: expect.any(String),
    nonce: expect.any(String),
    code_challenge: expect.any(String),
    code_challenge_method: "S256",
  });
  const done = await t.comeBack(asks);
  expect([done.status, done.headers.get("location")]).toEqual([302, "/"]);
  expect([...t.jar.keys()]).toEqual(["session"]);

  const { code_verifier, ...asked } = Object.fromEntries(t.theirs.asked);
  expect(asked).toEqual({
    grant_type: "authorization_code",
    code: "abc",
    client_id: "client-1",
    client_secret: "secret-1",
    redirect_uri: `${t.server.url}auth/google/callback`,
  });
  expect(createHash("sha256").update(code_verifier!).digest("base64url")).toBe(asks.get("code_challenge")!);
  const account = { issuer: "https://accounts.google.com", subject: "google-sub-1", member: 1 };
  expect(t.db.query(`select issuer, subject, member from catboat_account`).all()).toEqual([account]);

  // Google may name itself without its https, and is the same; its keys are kept meanwhile
  t.theirs.claims = { iss: "accounts.google.com" };
  expect(await t.signs()).toBe(302);
  expect(t.theirs.jwksCalls).toBe(1);

  t.theirs.claims = { sub: "uninvited" };
  expect(await t.signs()).toBe(403);
});

test("a key Google has since made is asked for, and an account must be of the domain GOOGLE_HD names", async () => {
  const [first, next] = [await makeKey("k1"), await makeKey("k2")];
  const redirectUri = "https://app.example/auth/google/callback";
  const t = setup(first, { hd: "example.org", redirectUri });
  await t.go("/in/first");
  const asks = await t.begin();
  expect([asks.get("hd"), asks.get("redirect_uri")]).toEqual(["example.org", redirectUri]);
  t.theirs.claims = { hd: "example.org", azp: "client-1" };
  expect((await t.comeBack(asks)).status).toBe(302);

  t.theirs.keys = [next.jwk];
  t.theirs.signWith = next;
  expect(await t.signs()).toBe(302);
  expect(t.theirs.jwksCalls).toBe(2);

  // an account of no Workspace, and one of another's
  for (const hd of [undefined, "other.org"]) {
    t.theirs.claims = { hd };
    expect(await t.signs()).toBe(403);
  }
});

test("a browser that comes back with another's state, or none, or too late, is not signed in", async () => {
  const t = setup(await makeKey("k1"));
  expect((await t.go("/auth/google/callback?error=access_denied")).status).toBe(403);
  const signed = (body: string) => `${body}.${createHmac("sha256", "secret-1").update(body).digest("base64url")}`;
  const late = b64url(JSON.stringify({ state: "s", nonce: "n", verifier: "v", exp: Date.now() - 1000 }));
  for (const cookie of [undefined, "nodot", "a.b", signed(late)]) {
    if (cookie) t.jar.set("catboat_google", cookie);
    expect((await t.go("/auth/google/callback?code=1&state=s")).status).toBe(400);
  }
  for (const query of ["code=1&state=wrong", "code=1", "state=s"]) {
    await t.begin();
    expect((await t.go(`/auth/google/callback?${query}`)).status).toBe(400);
  }
});

test("a token that isn't Google's, or isn't for this sign-in, is refused", async () => {
  const key = await makeKey("k1");
  const t = setup(key);
  await t.go("/in/first");
  const now = Math.floor(Date.now() / 1000);
  for (const claims of [
    { iss: "https://evil.example" },
    { aud: "other-client" },
    { aud: ["client-1"] },
    { azp: "other-client" },
    { exp: now - 10 },
    { exp: undefined },
    { nbf: now + 60 },
    { nonce: "wrong-nonce" },
    { nonce: undefined },
    { sub: "   " },
    { sub: undefined },
  ]) {
    t.theirs.claims = claims;
    expect([claims, await t.signs()]).toEqual([claims, 403]);
  }
  t.theirs.claims = {};
  for (const header of [
    { alg: "none" },
    { alg: "toString" },
    { alg: "HS256" },
    { alg: "ES256" },
    { kid: "" },
    { kid: undefined },
    { kid: "missing" },
  ]) {
    t.theirs.header = header;
    expect([header, await t.signs()]).toEqual([header, 403]);
  }
  t.theirs.header = {};
  // signed by another's key of the same name
  t.theirs.signWith = await makeKey("k1");
  expect(await t.signs()).toBe(403);
  expect(t.db.query(`select * from catboat_account`).all()).toEqual([]);

  const good = await signJwt(key, {}, {});
  for (const id_token of ["bad.jwt", "no.t.json", `${good}.more`])
    expect(await setup(key, {}, { token: () => Response.json({ id_token }) }).signs()).toBe(403);
  for (const jwk of [
    { kty: "RSA", kid: "k1" },
    { ...key.jwk, kty: "EC" },
  ])
    expect(await setup(key, {}, { jwks: () => Response.json({ keys: [jwk] }) }).signs()).toBe(403);
});

test("a sign-in Google doesn't answer as it should ends in words", async () => {
  const key = await makeKey("k1");
  const down = () => {
    throw new Error("network down");
  };
  for (const answers of [
    { token: () => new Response("fail", { status: 500 }) },
    { token: () => Response.json({}) },
    { token: () => new Response("not-json") },
    { token: down },
    { jwks: down },
    { jwks: () => new Response("err", { status: 503 }) },
    { jwks: () => Response.json({ nope: 1 }) },
  ])
    expect(await setup(key, {}, answers).signs()).toBe(502);

  // keys that don't say how long they are good for are kept a while
  const t = setup(key, {}, { jwks: () => Response.json({ keys: [key.jwk] }) });
  await t.go("/in/first");
  expect([await t.signs(), await t.signs(), t.theirs.jwksCalls]).toEqual([302, 302, 1]);
  setSystemTime(Date.now() + 6 * 60_000);
  expect([await t.signs(), t.theirs.jwksCalls]).toEqual([302, 2]);
});

test("AUTH=catboat/google takes its settings, and stops the start on those it can't use", () => {
  const settings = { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "sec" };
  for (const missing of [{}, { GOOGLE_CLIENT_ID: "id" }])
    expect(() => chosen("catboat/google", missing)).toThrow(
      "catboat/google requires GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET",
    );
  for (const [uri, why] of [
    ["not-a-url", "GOOGLE_REDIRECT_URI must be an absolute http(s) URL ending in /auth/google/callback"],
    ["https://app.example/wrong", "GOOGLE_REDIRECT_URI must use http(s) and path /auth/google/callback"],
    ["ftp://app.example/auth/google/callback", "GOOGLE_REDIRECT_URI must use http(s) and path /auth/google/callback"],
  ] as const)
    expect(() => chosen("catboat/google", { ...settings, GOOGLE_REDIRECT_URI: uri })).toThrow(why);
  const routes = chosen("catboat/google", settings)!.routes(() => new Response());
  expect(Object.keys(routes)).toEqual(["/sign-in", "/auth/google/callback"]);
});
