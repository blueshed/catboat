// A member's credentials (`src/credentials.ts`): kept encrypted and never told, sent only to their own host over https,
// and a fetch that reaches only a public address, says what went wrong by its host alone, and answers JSON or text.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";

import { credentials, credentialTables, isPublic, NET, type Net } from "../../src/credentials.ts";
import { seals } from "../../src/seal.ts";

const KEY = "test-not-a-real-key";

/** A store with its secret, and a web that answers as the test says, keeping what it was asked. */
function kept(answer: (url: URL) => Response | Promise<Response> = () => Response.json({ c: 1 })) {
  const db = new Database(":memory:");
  seals(db, "the store's secret");
  credentialTables(db);
  const asked: { url: string; headers: Record<string, string> }[] = [];
  const net: Net = {
    lookup: (host) =>
      Promise.resolve(host === "inside.example" ? [{ address: "10.0.0.5" }] : [{ address: "93.184.215.14" }]),
    fetch: async (url, init) => (asked.push({ url: url.href, headers: init.headers }), answer(url)),
  };
  return { db, asked, keys: credentials(db, net) };
}

test("a credential is kept encrypted, told by its name, host and where it goes, and forgotten", () => {
  const { db, keys } = kept();
  keys.keep("1", "finnhub", { host: "finnhub.io", header: "X-Finnhub-Token", value: KEY });
  keys.keep("1", "alpha", { host: "www.alphavantage.co", query: "apikey", value: KEY });
  keys.keep("2", "finnhub", { host: "finnhub.io", header: "X-Finnhub-Token", value: "brendas" });
  expect(keys.told("1")).toEqual([
    { name: "alpha", host: "www.alphavantage.co", query: "apikey" },
    { name: "finnhub", host: "finnhub.io", header: "X-Finnhub-Token" },
  ]);
  const stored = JSON.stringify(db.query(`select * from catboat_compute_credential`).all());
  expect(stored).not.toContain(KEY);
  expect(stored).toContain("sealed.");
  // kept again, it is replaced
  keys.keep("1", "alpha", { host: "alphavantage.co", query: "apikey", value: KEY });
  expect(keys.told("1")[0]).toEqual({ name: "alpha", host: "alphavantage.co", query: "apikey" });
  keys.forget("1", "alpha");
  expect(keys.told("1").map((c) => c.name)).toEqual(["finnhub"]);
  expect(keys.told("2").map((c) => c.name)).toEqual(["finnhub"]);
});

test("a credential said wrongly is refused, and says how it is said", () => {
  const { keys } = kept();
  const why = (name: unknown, given: unknown) => {
    try {
      keys.keep("1", name, given);
    } catch (e) {
      return (e as Error).message;
    }
  };
  const ok = { host: "finnhub.io", header: "X-Finnhub-Token", value: KEY };
  expect(why("a b", ok)).toBe("a credential's name is letters, digits, - or _");
  expect(why("q", { ...ok, path: "/" })).toBe("a credential is { host, header or query, value }");
  expect(why("q", undefined)).toBe("host is a host's name, as api.example.com");
  expect(why("q", { ...ok, host: "https://finnhub.io" })).toBe("host is a host's name, as api.example.com");
  expect(why("q", { ...ok, query: "token" })).toBe("a credential goes in a header or a query");
  expect(why("q", { host: "finnhub.io", value: KEY })).toBe("a credential goes in a header or a query");
  expect(why("q", { ...ok, header: "X Token" })).toBe("header is a header's name, as Authorization");
  expect(why("q", { host: "finnhub.io", query: "", value: KEY })).toBe("query is a parameter's name");
  expect(why("q", { ...ok, value: "" })).toBe("value is empty: give the credential, as its service gave it");
  expect(why("q", { ...ok, value: "x".repeat(4097) })).toBe("value is longer than 4096 characters");
});

test("where a kept one goes is changed with its value left out, which is kept; for another host it is given again", async () => {
  const { db, keys, asked } = kept();
  keys.keep("1", "finnhub", { host: "finnhub.io", header: "X-Finnhub-Token", value: KEY });
  keys.keep("1", "finnhub", { host: "finnhub.io", query: "token" });
  keys.keep("1", "finnhub", { host: "finnhub.io", query: "token", value: "" });
  expect(keys.told("1")).toEqual([{ name: "finnhub", host: "finnhub.io", query: "token" }]);
  await keys.fetched("1", "https://finnhub.io/api", "finnhub");
  expect(asked[0]!.url).toBe(`https://finnhub.io/api?token=${KEY}`);
  // tried as the dialog says it, its value left out, it goes with the one kept
  await keys.check("1", { name: "finnhub", host: "finnhub.io", header: "Authorization" }, "https://finnhub.io/");
  expect(asked[1]!.headers).toEqual({ Authorization: KEY });
  const why = (name: string, given: object) => {
    try {
      keys.keep("1", name, given);
    } catch (e) {
      return (e as Error).message;
    }
  };
  expect(why("finnhub", { host: "evil.example", header: "X-Finnhub-Token" })).toBe(
    "finnhub's value was given for finnhub.io: give it again for evil.example",
  );
  expect(why("another", { host: "finnhub.io", query: "token" })).toBe(
    "value is empty: give the credential, as its service gave it",
  );
  expect(why("finnhub", { host: "finnhub.io", query: "token", value: 7 })).toBe("value is the credential, in words");
  // one kept with another server's key can't be kept on: it is given again
  db.run(`update catboat_compute_credential set value = 'sealed.not-this-servers'`);
  expect(why("finnhub", { host: "finnhub.io", query: "token" })).toBe(
    "finnhub can't be opened with this server's LINK_KEY: give it again",
  );
});

test("a fetch puts the credential where it goes, to its own host alone, and answers JSON or text", async () => {
  let body = () => Response.json({ c: 271.5 });
  const { keys, asked } = kept(() => body());
  keys.keep("1", "finnhub", { host: "finnhub.io", header: "X-Finnhub-Token", value: KEY });
  keys.keep("1", "alpha", { host: "alphavantage.co", query: "apikey", value: KEY });
  expect(await keys.fetched("1", "https://finnhub.io/api/v1/quote?symbol=AAPL", "finnhub")).toEqual({ c: 271.5 });
  expect(asked[0]).toEqual({ url: "https://finnhub.io/api/v1/quote?symbol=AAPL", headers: { "X-Finnhub-Token": KEY } });
  body = () => new Response("plain words");
  expect(await keys.fetched("1", "https://alphavantage.co/query?symbol=AAPL", "alpha")).toBe("plain words");
  expect(asked[1]!.url).toBe(`https://alphavantage.co/query?symbol=AAPL&apikey=${KEY}`);
  // with no credential named, nothing goes with it
  await keys.fetched("1", "http://example.com/");
  expect(asked[2]).toEqual({ url: "http://example.com/", headers: {} });
  const no = (url: string, name?: string, who = "1") => keys.fetched(who, url, name).catch((e: Error) => e.message);
  expect(await no("https://evil.example/", "finnhub")).toBe("finnhub goes only to https://finnhub.io");
  expect(await no("http://finnhub.io/", "finnhub")).toBe("finnhub goes only to https://finnhub.io");
  expect(await no("https://finnhub.io/", "finnhub", "2")).toBe("no credential called finnhub");
  expect(asked.length).toBe(3);
});

test("a fetch reaches only a public address, and what goes wrong is said by its host, never its address", async () => {
  let answer: () => Response | Promise<Response> = () => new Response("", { status: 503 });
  const { db, keys } = kept(() => answer());
  keys.keep("1", "alpha", { host: "alphavantage.co", query: "apikey", value: KEY });
  const no = (url: string, name?: string) => keys.fetched("1", url, name).catch((e: Error) => e.message);
  expect(await no("not an address")).toBe("url is an http or https address");
  expect(await no("file:///etc/passwd")).toBe("url is an http or https address");
  expect(await no("http://127.0.0.1:3499/mcp/x")).toBe("127.0.0.1 is not a public address");
  expect(await no("http://[::1]/")).toBe("[::1] is not a public address");
  expect(await no("http://inside.example/")).toBe("inside.example is not a public address");
  expect(await no("https://alphavantage.co/", "alpha")).toBe("alphavantage.co answered 503");
  answer = () => Promise.reject(new Error(`can't connect to https://alphavantage.co/?apikey=${KEY}`));
  expect(await no("https://alphavantage.co/", "alpha")).toBe("alphavantage.co couldn't be reached");
  answer = () => Promise.reject(new DOMException("timed out", "TimeoutError"));
  expect(await no("https://alphavantage.co/", "alpha")).toBe("alphavantage.co didn't answer in 10 s");
  answer = () => new Response("x".repeat((1 << 20) + 1));
  expect(await no("https://alphavantage.co/")).toBe("alphavantage.co answered more than a value may hold");
  // a host that can't be found
  const lost = credentials(db, { ...NET, lookup: () => Promise.reject(new Error("ENOTFOUND")) });
  expect(await lost.fetched("1", "https://nowhere.example/").catch((e: Error) => e.message)).toBe(
    "nowhere.example can't be found",
  );
  // a credential kept with another secret can't be opened, and says to give it again
  db.run(`update catboat_compute_credential set value = 'sealed.AAAAAAAAAAAAAAAAAAAAAAAAAAAA'`);
  expect(await no("https://alphavantage.co/", "alpha")).toBe(
    "alpha can't be opened with this server's LINK_KEY: give it again",
  );
});

test("a public address is out on the internet: not this machine, its network, a link's own or one for many", () => {
  for (const inside of [
    "0.0.0.0",
    "10.1.2.3",
    "100.64.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "172.16.0.1",
    "172.31.255.255",
    "192.168.1.1",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "ff02::1",
    "::ffff:10.0.0.1",
  ])
    expect([inside, isPublic(inside)]).toEqual([inside, false]);
  for (const out of ["93.184.215.14", "172.32.0.1", "100.128.0.1", "8.8.8.8", "2606:4700::1111", "::ffff:8.8.8.8"])
    expect([out, isPublic(out)]).toEqual([out, true]);
});

test("the platform's web finds a name, and fetches", async () => {
  expect((await NET.lookup("localhost")).map((a) => a.address)).toContain("127.0.0.1");
  const server = Bun.serve({ port: 0, fetch: () => new Response("here") });
  try {
    const url = new URL(`http://localhost:${server.port}/`);
    const res = await NET.fetch(url, { headers: {}, redirect: "error", signal: AbortSignal.timeout(5000) });
    expect(await res.text()).toBe("here");
  } finally {
    await server.stop(true);
  }
});

test("a credential is checked, kept or only given, by how its host answers, never by what it says", async () => {
  let answer = () => new Response(`{"echo":"${KEY}"}`, { status: 401, statusText: "Unauthorized" });
  const { keys, asked } = kept(() => answer());
  keys.keep("1", "finnhub", { host: "finnhub.io", header: "X-Finnhub-Token", value: KEY });
  // answered otherwise than yes, it is refused, as a fetch is
  expect(
    await keys.check("1", "finnhub", "https://finnhub.io/api/v1/quote?symbol=AAPL").catch((e: Error) => e.message),
  ).toBe("finnhub.io answered 401 Unauthorized");
  expect(asked[0]!.headers).toEqual({ "X-Finnhub-Token": KEY });
  // given and not kept, it is checked as it would go, and kept nowhere
  answer = () => new Response("", { status: 200 });
  const given = { name: "alpha", host: "alphavantage.co", query: "apikey", value: KEY };
  expect(await keys.check("1", given, "https://alphavantage.co/query?function=GLOBAL_QUOTE&symbol=AAPL")).toBe(
    "alphavantage.co answered 200",
  );
  expect(asked[1]!.url).toContain(`apikey=${KEY}`);
  expect(keys.told("1").map((c) => c.name)).toEqual(["finnhub"]);
  const no = (credential: unknown, url: unknown) => keys.check("1", credential, url).catch((e: Error) => e.message);
  expect(await no("finnhub", "https://evil.example/")).toBe("finnhub goes only to https://finnhub.io");
  expect(await no({ ...given, name: "a b" }, "https://alphavantage.co/")).toBe(
    "a credential's name is letters, digits, - or _",
  );
  expect(await no(undefined, "https://alphavantage.co/")).toBe("a credential's name is letters, digits, - or _");
  expect(await no("finnhub", 5)).toBe("url is an http or https address");
});
