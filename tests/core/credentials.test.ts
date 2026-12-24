// A member's credentials (`src/credentials.ts`): checked as they are given, kept encrypted and never told, sent only to
// their own host over https, and a fetch that reaches only a public address, says what went wrong by its host alone,
// and answers JSON or text. They are given and forgotten through the `credentials` doc: `compute.test.ts`.
import { Database } from "bun:sqlite";
import { expect, setSystemTime, spyOn, test } from "bun:test";

import {
  Again,
  credentials,
  credentialTables,
  given,
  isPublic,
  MAX_VALUE,
  NET,
  type Net,
  POST_WAIT,
} from "../../src/credentials.ts";
import { seals } from "../../src/seal.ts";

const KEY = "test-not-a-real-key";

/** What every request says it is. */
const AGENT = { "User-Agent": "catboat" };

/** A store with its secret, and a web that answers as the test says, keeping what it was asked. */
function kept(answer: (url: URL) => Response | Promise<Response> = () => Response.json({ c: 1 })) {
  const db = new Database(":memory:");
  seals(db, "the store's secret");
  credentialTables(db);
  const asked: { url: string; headers: Record<string, string>; method?: string; body?: string }[] = [];
  const net: Net = {
    lookup: (host) =>
      Promise.resolve(host === "inside.example" ? [{ address: "10.0.0.5" }] : [{ address: "93.184.215.14" }]),
    // kept as it was asked for, by its name: the address it reaches is the next test's
    fetch: async (url, { headers: { Host, ...headers }, tls, method, body }) => {
      const named = new URL(url);
      if (tls) named.host = Host!;
      asked.push({ url: named.href, headers, ...(method && { method, body }) });
      return answer(named);
    },
  };
  const keys = credentials(() => db, net);
  /** Keep one as the `credentials` doc does: as `given` says it, encrypted. */
  const keep = (who: string, name: string, said: object) => {
    const { host, header, query, value, posts } = given(name, said, (n) => keys.kept(who, n));
    db.run(
      `insert or replace into catboat_compute_credential (who, name, host, header, query, value, posts)
        values (?, ?, ?, ?, ?, encrypt(?), ?)`,
      [who, name, host, header, query, value, posts ? 1 : 0],
    );
  };
  return { db, asked, keys, keep };
}

test("a credential is kept encrypted, and told by its name, host and where it goes", () => {
  const { db, keys, keep } = kept();
  keep("1", "finnhub", { host: "finnhub.io", header: "X-Finnhub-Token", value: KEY });
  keep("1", "alpha", { host: "www.alphavantage.co", query: "apikey", value: KEY });
  keep("2", "finnhub", { host: "finnhub.io", header: "X-Finnhub-Token", value: "brendas" });
  expect(keys.told("1")).toEqual([
    { name: "alpha", host: "www.alphavantage.co", query: "apikey", posts: false },
    { name: "finnhub", host: "finnhub.io", header: "X-Finnhub-Token", posts: false },
  ]);
  expect(keys.told("2").map((c) => c.name)).toEqual(["finnhub"]);
  const stored = JSON.stringify(db.query(`select * from catboat_compute_credential`).all());
  expect(stored).not.toContain(KEY);
  expect(stored).toContain("sealed.");
});

test("a credential said wrongly is refused, and says how it is said", () => {
  const why = (name: unknown, said: unknown) => {
    try {
      given(name, said);
    } catch (e) {
      return (e as Error).message;
    }
  };
  const ok = { host: "finnhub.io", header: "X-Finnhub-Token", value: KEY };
  expect(why("a b", ok)).toBe("a credential's name is letters, digits, - or _");
  expect(why("q", { ...ok, path: "/" })).toBe("a credential is { host, header or query, value, posts? }");
  expect(why("q", undefined)).toBe("host is a host's name, as api.example.com");
  expect(why("q", { ...ok, host: "https://finnhub.io" })).toBe("host is a host's name, as api.example.com");
  expect(why("q", { ...ok, query: "token" })).toBe("a credential goes in a header or a query");
  expect(why("q", { host: "finnhub.io", value: KEY })).toBe("a credential goes in a header or a query");
  expect(why("q", { ...ok, header: "X Token" })).toBe("header is a header's name, as Authorization");
  for (const header of ["host", "Content-Length", "transfer-encoding"])
    expect(why("q", { ...ok, header })).toBe(
      `${header} is said by the server, of what it sends: a credential goes in another header`,
    );
  expect(why("q", { host: "finnhub.io", query: "", value: KEY })).toBe("query is a parameter's name");
  expect(why("q", { ...ok, value: "" })).toBe("value is empty: give the credential, as its service gave it");
  expect(why("q", { ...ok, value: "x".repeat(4097) })).toBe("value is longer than 4096 characters");
});

test("where a kept one goes is changed with its value left out, which is kept; for another host it is given again", async () => {
  const { db, keys, asked, keep } = kept();
  keep("1", "finnhub", { host: "finnhub.io", header: "X-Finnhub-Token", value: KEY });
  keep("1", "finnhub", { host: "finnhub.io", query: "token" });
  keep("1", "finnhub", { host: "finnhub.io", query: "token", value: "" });
  expect(keys.told("1")).toEqual([{ name: "finnhub", host: "finnhub.io", query: "token", posts: false }]);
  await keys.fetched("1", "https://finnhub.io/api", "finnhub");
  expect(asked[0]!.url).toBe(`https://finnhub.io/api?token=${KEY}`);
  const why = (name: string, said: object) => {
    try {
      keep("1", name, said);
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
  // one kept with another server's key can't be opened: it is kept as nothing, to be given again
  db.run(`update catboat_compute_credential set value = 'sealed.not-this-servers'`);
  expect(given("finnhub", { host: "finnhub.io", query: "token" }, (n) => keys.kept("1", n)).value).toBeNull();
});

test("a fetch puts the credential where it goes, to its own host alone, and answers JSON or text", async () => {
  let body = () => Response.json({ c: 271.5 });
  const { keys, asked, keep } = kept(() => body());
  keep("1", "finnhub", { host: "finnhub.io", header: "X-Finnhub-Token", value: KEY });
  keep("1", "alpha", { host: "alphavantage.co", query: "apikey", value: KEY });
  expect(await keys.fetched("1", "https://finnhub.io/api/v1/quote?symbol=AAPL", "finnhub")).toEqual({ c: 271.5 });
  expect(asked[0]).toEqual({
    url: "https://finnhub.io/api/v1/quote?symbol=AAPL",
    headers: { ...AGENT, "X-Finnhub-Token": KEY },
  });
  body = () => new Response("plain words");
  expect(await keys.fetched("1", "https://alphavantage.co/query?symbol=AAPL", "alpha")).toBe("plain words");
  expect(asked[1]!.url).toBe(`https://alphavantage.co/query?symbol=AAPL&apikey=${KEY}`);
  // with no credential named, nothing goes with it
  await keys.fetched("1", "http://example.com/");
  expect(asked[2]).toEqual({ url: "http://example.com/", headers: AGENT });
  const no = (url: string, name?: string, who = "1") => keys.fetched(who, url, name).catch((e: Error) => e.message);
  expect(await no("https://evil.example/", "finnhub")).toBe("finnhub goes only to https://finnhub.io");
  expect(await no("http://finnhub.io/", "finnhub")).toBe("finnhub goes only to https://finnhub.io");
  expect(await no("https://finnhub.io/", "finnhub", "2")).toBe("no credential called finnhub");
  expect(asked.length).toBe(3);
});

test("a post sends its body as JSON, with the headers it says, the credential's own header its own", async () => {
  const { keys, asked, keep } = kept(() => Response.json({ content: [{ type: "text", text: "Force 4" }] }));
  keep("1", "anthropic", { host: "api.anthropic.com", header: "x-api-key", value: KEY, posts: true });
  const body = JSON.stringify({
    model: "claude-opus-5-5",
    max_tokens: 200,
    messages: [{ role: "user", content: "?" }],
  });
  // a header is one whatever its case: the post's own, of any case, give way to the credential's and the server's
  const sent = {
    body,
    headers: {
      "anthropic-version": "2026-10-21",
      "X-Api-Key": "not this one",
      "content-type": "text/plain",
      "user-agent": "the harbour",
    },
  };
  expect(await keys.fetched("1", "https://api.anthropic.com/v1/messages", "anthropic", sent)).toEqual({
    content: [{ type: "text", text: "Force 4" }],
  });
  expect(asked).toEqual([
    {
      url: "https://api.anthropic.com/v1/messages",
      method: "POST",
      body,
      headers: {
        "anthropic-version": "2026-10-21",
        "user-agent": "the harbour",
        "x-api-key": KEY,
        "Content-Type": "application/json",
      },
    },
  ]);
});

test("a credential posts only where its member said it may; a fetch takes it either way", async () => {
  const { keys, asked, keep } = kept();
  const place = { host: "api.example.com", header: "x-api-key", value: KEY };
  keep("1", "one", place);
  const post = () => keys.fetched("1", "https://api.example.com/", "one", { body: "1" }).catch((e: Error) => e.message);
  const held = "one may not post: say it may, in Credentials at your page";
  expect([keys.mayNot("1", "one"), await post(), asked.length]).toEqual([held, held, 0]);
  expect(await keys.fetched("1", "https://api.example.com/", "one")).toEqual({ c: 1 });
  keep("1", "one", { ...place, posts: true });
  expect([keys.mayNot("1", "one"), await post(), asked.length]).toEqual([undefined, { c: 1 }, 2]);
  expect(keys.mayNot("2", "one")).toBe("no credential called one");
  expect(() => given("one", { ...place, posts: "yes" })).toThrow("posts is true or false: whether it may post");
});

test("a post waits longer than a fetch; one the service was too busy for, or never reached, is one to ask again", async () => {
  let answer: () => Response | Promise<Response> = () => Response.json(1);
  const { db, keys } = kept(() => answer());
  const waits = spyOn(AbortSignal, "timeout");
  const asked = (sent?: { body: string }, by = keys) =>
    by.fetched("1", "https://a.example/", undefined, sent).then(
      () => undefined,
      (e: Error & { after?: number }) => [e instanceof Again ? `again ${e.after}` : "no", e.message],
    );
  await asked();
  await asked({ body: "1" });
  expect(waits.mock.calls).toEqual([[10_000], [POST_WAIT]]);
  waits.mockRestore();
  answer = () => new Response("", { status: 429, headers: { "Retry-After": "90" } });
  expect(await asked({ body: "1" })).toEqual(["again 90000", "a.example answered 429"]);
  // or as a date: one to come, or gone by, or no date at all
  const until = async (date: string) => {
    answer = () => new Response("", { status: 529, headers: { "Retry-After": date } });
    return await asked({ body: "1" });
  };
  setSystemTime(new Date("2026-12-21T08:50:00Z"));
  expect(await until("Mon, 21 Dec 2026 09:00:00 GMT")).toEqual(["again 600000", "a.example answered 529"]);
  expect(await until("Mon, 21 Dec 2026 08:00:00 GMT")).toEqual(["again 0", "a.example answered 529"]);
  expect(await until("in a while")).toEqual(["again 0", "a.example answered 529"]);
  setSystemTime();
  answer = () => new Response("", { status: 400 });
  expect(await asked({ body: "1" })).toEqual(["no", "a.example answered 400"]);
  const lost = credentials(() => db, { ...NET, lookup: () => Promise.resolve([]) });
  expect(await asked({ body: "1" }, lost)).toEqual(["again 0", "a.example can't be found"]);
  // what was sent and not answered may have been done: it says so, and isn't one to ask again
  const had = "it may have had what was posted, and charged for it";
  answer = () => Promise.reject(new DOMException("timed out", "TimeoutError"));
  expect(await asked({ body: "1" })).toEqual(["no", `a.example didn't answer in 120 s: ${had}`]);
  answer = () =>
    new Response(new ReadableStream({ start: (c) => (c.enqueue(new Uint8Array(1)), c.error(new Error("reset"))) }));
  expect(await asked({ body: "1" })).toEqual(["no", `a.example stopped as it answered: ${had}`]);
  expect(await asked()).toEqual(["no", "a.example stopped as it answered"]);
});

test("a fetch reaches only a public address, and what goes wrong is said by its host, never its address", async () => {
  let answer: () => Response | Promise<Response> = () => new Response("", { status: 503 });
  const { db, keys, keep } = kept(() => answer());
  keep("1", "alpha", { host: "alphavantage.co", query: "apikey", value: KEY });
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
  answer = () => new Response("x".repeat(MAX_VALUE + 1));
  expect(await no("https://alphavantage.co/")).toBe("alphavantage.co answered more than a value may hold");
  // counted in bytes, not characters: an é is two
  answer = () => new Response("é".repeat(MAX_VALUE / 2 + 1));
  expect(await no("https://alphavantage.co/")).toBe("alphavantage.co answered more than a value may hold");
  // and stopped once it is more, not read whole first
  let pulled = 0;
  answer = () =>
    new Response(
      new ReadableStream<Uint8Array>({
        pull(c) {
          pulled += 64 * 1024;
          c.enqueue(new Uint8Array(64 * 1024));
          if (pulled >= 2 * MAX_VALUE) c.close();
        },
      }),
    );
  expect(await no("https://alphavantage.co/")).toBe("alphavantage.co answered more than a value may hold");
  expect(pulled).toBeLessThan(MAX_VALUE + 256 * 1024);
  // an answer with no body is nothing, in words
  answer = () => new Response(null, { status: 200 });
  expect(await keys.fetched("1", "https://alphavantage.co/")).toBe("");
  // a host that can't be found
  const lost = credentials(() => db, { ...NET, lookup: () => Promise.reject(new Error("ENOTFOUND")) });
  expect(await lost.fetched("1", "https://nowhere.example/").catch((e: Error) => e.message)).toBe(
    "nowhere.example can't be found",
  );
  // a credential kept with another secret can't be opened, and says to give it again
  db.run(`update catboat_compute_credential set value = 'sealed.AAAAAAAAAAAAAAAAAAAAAAAAAAAA'`);
  expect(await no("https://alphavantage.co/", "alpha")).toBe(
    "alpha can't be opened with this server's LINK_KEY: give it again",
  );
});

test("a fetch reaches the address it checked, by its name: a name that answers otherwise when asked again isn't asked", async () => {
  const db = new Database(":memory:");
  seals(db, "the store's secret");
  credentialTables(db);
  // public when checked, this machine after
  const answers = [[{ address: "93.184.215.14" }], [{ address: "127.0.0.1" }]];
  const reached: { url: string; host?: string; tls?: { serverName: string } }[] = [];
  const net: Net = {
    lookup: () => Promise.resolve(answers.shift() ?? []),
    fetch: (url, { headers, tls }) => (
      reached.push({ url: url.href, host: headers.Host, tls }),
      Promise.resolve(Response.json(1))
    ),
  };
  const keys = credentials(() => db, net);
  expect(await keys.fetched("1", "https://rebinds.example:8443/q")).toBe(1);
  expect(reached).toEqual([
    { url: "https://93.184.215.14:8443/q", host: "rebinds.example:8443", tls: { serverName: "rebinds.example" } },
  ]);
  expect(answers).toHaveLength(1); // looked up once
  // an address said as one is reached as it is
  await keys.fetched("1", "http://[2606:4700::1]/");
  expect(reached[1]).toEqual({ url: "http://[2606:4700::1]/", host: undefined, tls: undefined });
});

test("over https, the address looked up is reached and its certificate checked against the host's name", async () => {
  // a server of the test's own, its certificate made for named.example alone (`tls/`, made for this test and nothing
  // else), reached at this machine where the name was looked up as a public address
  const cert = await Bun.file(new URL("tls/test-only.pem", import.meta.url)).text();
  const key = await Bun.file(new URL("tls/test-only.key", import.meta.url)).text();
  const server = Bun.serve({ port: 0, hostname: "127.0.0.1", tls: { cert, key }, fetch: () => Response.json("named") });
  const db = new Database(":memory:");
  seals(db, "the store's secret");
  credentialTables(db);
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: (url, init) => {
      const here = new URL(url);
      here.hostname = "127.0.0.1";
      return fetch(here, { ...init, tls: { ...init.tls, ca: cert } } as RequestInit);
    },
  };
  const keys = credentials(() => db, net);
  try {
    expect(await keys.fetched("1", `https://named.example:${server.port}/`)).toBe("named");
    // a name its certificate isn't for is refused, though the address is the same
    expect(await keys.fetched("1", `https://other.example:${server.port}/`).catch((e: Error) => e.message)).toBe(
      `other.example:${server.port} couldn't be reached`,
    );
  } finally {
    await server.stop(true);
  }
});

test("a host's addresses are each tried in turn until one is reached", async () => {
  const db = new Database(":memory:");
  seals(db, "the store's secret");
  credentialTables(db);
  // an IPv6 address said first, which this machine can't reach, and an IPv4 one it can
  const tried: string[] = [];
  let reachable = new Set(["93.184.215.14"]);
  let why = "ENETUNREACH";
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "2606:4700::1" }, { address: "93.184.215.14" }]),
    fetch: (url) => (
      tried.push(url.hostname),
      reachable.has(url.hostname)
        ? Promise.resolve(Response.json(1))
        : Promise.reject(Object.assign(new TypeError("no"), { code: why }))
    ),
  };
  const keys = credentials(() => db, net);
  expect(await keys.fetched("1", "https://two.example/")).toBe(1);
  expect(tried).toEqual(["[2606:4700::1]", "93.184.215.14"]);
  // none reached, it says so once
  reachable = new Set();
  expect(await keys.fetched("1", "https://two.example/").catch((e: Error) => e.message)).toBe(
    "two.example couldn't be reached",
  );
  // one connected to that answers otherwise than yes (a redirect, a certificate) had what was sent: no other is tried
  for (why of ["UnexpectedRedirect", "EPROTO"]) {
    tried.length = 0;
    const sent = { body: "{}" };
    expect(await keys.fetched("1", "https://two.example/", undefined, sent).catch((e: Error) => e.message)).toBe(
      "two.example couldn't be reached: it may have had what was posted, and charged for it",
    );
    expect(tried).toEqual(["[2606:4700::1]"]);
  }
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
    "192.0.0.192",
    "192.0.2.1",
    "198.51.100.1",
    "203.0.113.1",
    "198.18.0.1",
    "198.19.255.255",
    "168.63.129.16",
    "224.0.0.1",
    "255.255.255.255",
    "::",
    "::1",
    "fc00::1",
    "fd12:3456::1",
    "fe80::1",
    "ff02::1",
    "::ffff:10.0.0.1",
    // an IPv4 address carried in an IPv6 one, as new URL() writes it (hex) and as said (dotted)
    "::ffff:a9fe:a9fe",
    "::ffff:7f00:1",
    "::ffff:a00:1",
    "::ffff:c0a8:101",
    "0:0:0:0:0:ffff:127.0.0.1",
    "::127.0.0.1",
    "::ffff:0:a9fe:a9fe",
    "64:ff9b::a9fe:a9fe",
    "64:ff9b::169.254.169.254",
    "64:ff9b:1::8.8.8.8",
    "2002:a9fe:a9fe::1",
    "2001:0:4136:e378::1",
    "2001:db8::1",
    "fec0::1",
    "FE80::1",
    "100::1",
    "1:2:3",
    "1::2::3",
    "::ffff:300.1.1.1",
    "g::1",
  ])
    expect([inside, isPublic(inside)]).toEqual([inside, false]);
  for (const out of [
    "93.184.215.14",
    "172.32.0.1",
    "100.128.0.1",
    "198.20.0.1",
    "192.0.1.1",
    "198.51.101.1",
    "203.0.114.1",
    "168.63.129.17",
    "8.8.8.8",
    "2606:4700::1111",
    "::ffff:8.8.8.8",
    "::ffff:808:808",
    "64:ff9b::808:808",
    "2002:808:808::1",
    "1:2:3:4:5:6:7:8",
    "100:0:0:1::1",
  ])
    expect([out, isPublic(out)]).toEqual([out, true]);
});

test("the platform's web finds a name, and fetches, saying it is catboat and not Bun, which some servers refuse", async () => {
  expect((await NET.lookup("localhost")).map((a) => a.address)).toContain("127.0.0.1");
  const server = Bun.serve({ port: 0, fetch: (req) => new Response(req.headers.get("user-agent")) });
  try {
    const url = new URL(`http://localhost:${server.port}/`);
    const res = await NET.fetch(url, { headers: AGENT, redirect: "error", signal: AbortSignal.timeout(5000) });
    expect(await res.text()).toBe("catboat");
  } finally {
    await server.stop(true);
  }
});

test("a credential is checked by how its host answers, never by what it says", async () => {
  let answer = () => new Response(`{"echo":"${KEY}"}`, { status: 401, statusText: "Unauthorized" });
  const { keys, asked, keep } = kept(() => answer());
  keep("1", "finnhub", { host: "finnhub.io", header: "X-Finnhub-Token", value: KEY });
  // answered otherwise than yes, it is refused, as a fetch is
  expect(
    await keys.check("1", "finnhub", "https://finnhub.io/api/v1/quote?symbol=AAPL").catch((e: Error) => e.message),
  ).toBe("finnhub.io answered 401 Unauthorized: it refused the credential");
  expect(asked[0]!.headers).toEqual({ ...AGENT, "X-Finnhub-Token": KEY });
  const no = (name: string, url: unknown) => keys.check("1", name, url).catch((e: Error) => e.message);
  // an address that isn't there says nothing of the credential, and isn't taken to
  answer = () => new Response("", { status: 404, statusText: "Not Found" });
  expect(await no("finnhub", "https://finnhub.io/")).toBe(
    "finnhub.io answered 404 Not Found, which doesn't say whether the credential is right: try an address its service answers",
  );
  // a source's fetch says it too, but only where it took one
  answer = () => new Response("", { status: 403 });
  const fetched = (name?: string) => keys.fetched("1", "https://finnhub.io/", name).catch((e: Error) => e.message);
  expect([await fetched("finnhub"), await fetched()]).toEqual([
    "finnhub.io answered 403: it refused the credential",
    "finnhub.io answered 403",
  ]);
  answer = () => new Response("", { status: 200 });
  expect(await keys.check("1", "finnhub", "https://finnhub.io/")).toBe("finnhub.io answered 200");
  expect(await no("finnhub", "https://evil.example/")).toBe("finnhub goes only to https://finnhub.io");
  expect(await no("alpha", "https://alphavantage.co/")).toBe("no credential called alpha");
  expect(await no("finnhub", 5)).toBe("url is an http or https address");
});

test("a store kept before credentials were checked gains where a check is asked, how it was answered and whether it posts", () => {
  const db = new Database(":memory:");
  db.run(`create table catboat_compute_credential (who text not null, name text not null, host text not null,
    header text, query text, value text not null, primary key (who, name))`);
  credentialTables(db);
  credentialTables(db);
  expect(
    db.query<{ name: string }, []>(`select name from pragma_table_info('catboat_compute_credential')`).values().flat(),
  ).toEqual(expect.arrayContaining(["checked", "posts"]));
});
