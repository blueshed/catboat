// Compute on the page's socket: members' values and formulas, shared between them (`catboat/compute`).
import { Database } from "bun:sqlite";
import { afterEach, expect, test } from "bun:test";

import { catboat } from "catboat";
import { app, database } from "catboat/app";
import { compute } from "catboat/compute";
import { members } from "catboat/members";

import type { Net } from "../../src/credentials.ts";

const stops: (() => unknown)[] = [];
afterEach(async () => {
  for (const stop of stops.splice(0)) await stop();
});

/** An app with compute on `db`: Alice is member 1 (link `alice`), Brenda member 2 (link `brenda`). */
function start(db: Database) {
  const { s } = app(db, "", { root: "alice", compute: true });
  db.run(`insert or ignore into member (id, name, inviter) values (2, 'Brenda', 1);
    insert or ignore into catboat_link (token, member) values (encrypt('brenda'), 2)`);
  return serving(s);
}

function serving(s: ReturnType<typeof catboat>) {
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  stops.push(() => server.stop(true));
  return { page: (link: string) => page(server.port!, link), stop: () => server.stop(true) };
}

/** A page signed in by `link`, asking compute's verbs and hearing what its watches are told. */
async function page(port: number, link: string) {
  const ws = new WebSocket(`ws://localhost:${port}/live`, {
    // @ts-expect-error Bun's WebSocket takes headers
    headers: { cookie: `link=${link}` },
  });
  const replies = new Map<number, (m: any) => void>();
  const events: any[] = [];
  let wake = () => {};
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data).compute;
    if ("watch" in m) {
      events.push(m);
      wake();
    } else replies.get(m.id)?.(m);
  };
  await new Promise((resolve) => (ws.onopen = resolve));
  let n = 0;
  /** Ask a verb, as the page's own. (A draft's, in Preview, is its trial's: `compute-preview.test.ts`.) */
  const asked = (verb: string, args: unknown[]) => {
    const id = ++n;
    ws.send(JSON.stringify({ compute: { id, verb, args } }));
    return new Promise<any>((resolve, reject) =>
      replies.set(id, (m) => (m.error ? reject(new Error(m.error)) : resolve(m.ok))),
    );
  };
  return {
    ask: (verb: string, ...args: unknown[]) => asked(verb, args),
    async told() {
      while (!events.length) await new Promise<void>((resolve) => (wake = resolve));
      return events.shift();
    },
    close: () => ws.close(),
  };
}

test("two members share a formula, and one's change reaches the other's", async () => {
  const { page } = start(database(":memory:"));
  const alice = await page("alice");
  const brenda = await page("brenda");
  await alice.ask("set", "~/invites", ["Dan", "Eve", "Fran"]);
  await alice.ask("share", "~/invites", "2");
  await brenda.ask("def", "~/headcount", "{/1/invites}.length");
  expect(await brenda.ask("get", "~/headcount")).toBe(3);
  await brenda.ask("watch", "~/headcount");
  await alice.ask("set", "~/invites/-", "Gus");
  expect(await brenda.told()).toEqual({ watch: 3, value: 4 });
  // and back again: Alice works out the cost from Brenda's headcount
  await brenda.ask("share", "~/headcount", "1");
  await alice.ask("def", "~/cost", "{/2/headcount} * 50");
  expect(await alice.ask("get", "~/cost")).toBe(200);
  // what isn't shared isn't seen
  await alice.ask("set", "~/secret", "the cake");
  expect(await brenda.ask("ls", "/1/")).toEqual([expect.objectContaining({ name: "invites" })]);
});

test("a formula reaches nothing but the values it names", async () => {
  const { page } = start(database(":memory:"));
  const alice = await page("alice");
  await expect(alice.ask("def", "~/x", "x = 1")).rejects.toThrow();
  await alice.ask("def", "~/env", "process.env");
  const [row] = await alice.ask("ls", "~/env");
  expect(row.error).toMatch(/process/);
  expect(await alice.ask("get", "~/env")).toBeUndefined();
});

test("what a member keeps is in the store, and there again after a restart", async () => {
  const db = database(":memory:");
  const first = start(db);
  const alice = await first.page("alice");
  await alice.ask("set", "~/invites", ["Dan", "Eve"]);
  await alice.ask("def", "~/count", "{./invites}.length");
  await first.stop();
  expect(db.query(`select who from catboat_compute_snapshot`).values().flat()).toEqual(["1"]);
  const again = await start(db).page("alice");
  expect(await again.ask("get", "~/invites")).toEqual(["Dan", "Eve"]);
  expect(await again.ask("get", "~/count")).toBe(2);
});

test("members who share with each other are both there again after a restart, and still shared", async () => {
  const db = database(":memory:");
  const first = start(db);
  const alice = await first.page("alice");
  const brenda = await first.page("brenda");
  await alice.ask("set", "~/guests", 3);
  await alice.ask("share", "~/guests", "2");
  await brenda.ask("set", "~/guests", 2);
  await brenda.ask("share", "~/guests", "1");
  await alice.ask("def", "~/total", "{~/guests} + {/2/guests}");
  await brenda.ask("def", "~/total", "{~/guests} + {/1/guests}");
  await first.stop();
  // each, opened again, tells the other where it is: neither waits on the other to have opened first
  const again = start(db);
  const alice2 = await again.page("alice");
  expect(await alice2.ask("get", "~/total")).toBe(5);
  const brenda2 = await again.page("brenda");
  await brenda2.ask("set", "~/guests", 4);
  await brenda2.ask("watch", "~/total");
  await alice2.ask("watch", "~/total");
  await alice2.ask("set", "~/guests", 1);
  expect(await alice2.told()).toEqual({ watch: 2, value: 5 });
  expect(await brenda2.told()).toEqual({ watch: 2, value: 5 });
});

test("a second writer on the same person is refused, not let through", async () => {
  const db = database(":memory:");
  const one = await start(db).page("alice");
  const two = await start(db).page("alice");
  await one.ask("ls", "~/");
  await two.ask("ls", "~/");
  await one.ask("set", "~/n", 1);
  await expect(two.ask("set", "~/n", 2)).rejects.toThrow(/another writer/);
});

test("someone who isn't a member is told compute is a member's", async () => {
  const db = new Database(":memory:");
  members(db, "", { root: "first" });
  const s = catboat(db, undefined, { cookie: "link", who: () => "visitor" });
  compute(s);
  const visitor = await serving(s).page("anything");
  await expect(visitor.ask("get", "~/x")).rejects.toThrow("compute is a member's");
});

test("a person the store can't give back is said, and a page that comes again tries again", async () => {
  const db = database(":memory:");
  const { page } = start(db);
  db.run(`insert into catboat_compute_snapshot (who, n, json) values ('2', 0, 'not json')`);
  const brenda = await page("brenda");
  await expect(brenda.ask("get", "~/x")).rejects.toThrow();
  await expect(brenda.ask("get", "~/x")).rejects.toThrow();
  brenda.close();
  db.run(`delete from catboat_compute_snapshot where who = '2'`);
  const again = await page("brenda");
  expect(await again.ask("get", "~/x")).toBeUndefined();
});

test("a member with no page open is shared with, and sees it when they come; no one else can be", async () => {
  const { page } = start(database(":memory:"));
  const alice = await page("alice");
  await alice.ask("set", "~/invites", ["Dan"]);
  await alice.ask("share", "~/invites", "2");
  await expect(alice.ask("share", "~/invites", "9")).rejects.toThrow("no member called 9");
  const brenda = await page("brenda");
  expect(await brenda.ask("get", "/1/invites")).toEqual(["Dan"]);
});

test("what each member shares with everyone is gathered by a pattern, once looked at, and kept up", async () => {
  const { page } = start(database(":memory:"));
  const alice = await page("alice");
  const brenda = await page("brenda");
  await alice.ask("set", "~/guests", 2);
  await alice.ask("share", "~/guests", "*");
  await alice.ask("share", "~/guests", "*");
  await brenda.ask("set", "~/guests", 3);
  await brenda.ask("share", "~/guests", "*");
  await brenda.ask("get", "/1/guests");
  await brenda.ask("def", "~/total", "Object.values({/*/guests}).reduce((a, n) => a + n, 0)");
  expect(await brenda.ask("get", "~/total")).toBe(5);
  await brenda.ask("watch", "~/total");
  await alice.ask("set", "~/guests", 4);
  expect(await brenda.told()).toEqual(expect.objectContaining({ value: 7 }));
});

test("a member's sources run from when the server starts, with no page open", async () => {
  const db = database(":memory:");
  const first = start(db);
  const alice = await first.page("alice");
  await alice.ask("set", "~/sources/morning", { kind: "cron", at: "0 9 * * *", into: "~/morning" });
  await first.stop();
  // started again, on a clock whose first wait comes at once: no page comes, and Alice's morning is kept
  const { s } = app(db, "", { root: "alice" });
  let waited = 0;
  const now = () => new Date("2026-12-21T09:00:00Z");
  compute(s, { timers: { now, after: (_, run) => (waited++ === 0 && queueMicrotask(run), () => undefined) } });
  const kept = () => db.query(`select json from catboat_compute_change where who = '1'`).values().flat().join();
  for (let i = 0; i < 200 && !kept().includes("2026-12-21T09:00:00.000Z"); i++) await Bun.sleep(5);
  expect(kept()).toContain("2026-12-21T09:00:00.000Z");
});

test("an agent at the door asks compute as the member it works for, and watches nothing", async () => {
  const db = database(":memory:");
  const { s } = app(db, "", { root: "alice", compute: true, mcp: true });
  db.run(`insert into catboat_link (token, member, label) values (encrypt('alices-agent'), 1, 'claude')`);
  const { page } = serving(s);
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  stops.push(() => server.stop(true));
  const door = async (method: string, params: object) =>
    (
      await (
        await fetch(`http://localhost:${server.port}/mcp/alices-agent`, {
          method: "POST",
          body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        })
      ).json()
    ).result;
  const ask = async (verb: unknown, args: unknown) => {
    const result = await door("tools/call", { name: "compute", arguments: { verb, args } });
    return result.isError ? { no: result.content[0].text } : result.structuredContent.value;
  };
  expect((await door("tools/list", {})).tools.map((t: { name: string }) => t.name)).toContain("compute");
  await ask("set", ["~/guests", 3]);
  await ask("def", ["~/total", "{~/guests} * 2"]);
  expect(await ask("get", ["~/total"])).toBe(6);
  // its text is its whole answer, and a verb that answers nothing says `{}`
  const said = async (verb: string, args: unknown[]) =>
    (await door("tools/call", { name: "compute", arguments: { verb, args } })).content[0].text;
  expect(await said("get", ["~/total"])).toBe('{"value":6}');
  expect(await said("set", ["~/y", 1])).toBe("{}");
  expect(await ask("ls", ["~/"])).toEqual(expect.arrayContaining([expect.objectContaining({ name: "total" })]));
  // what the agent said is Alice's: her page sees it
  const alice = await page("alice");
  expect(await alice.ask("get", "~/total")).toBe(6);
  expect(await ask("watch", ["~/total"])).toEqual({
    no: "a verb is one of get, set, def, rm, ls, share, unshare, credentials, check",
  });
  expect(await ask("get", "~/total")).toEqual({ no: "args is a list, as the verb takes them: get's is [path]" });
  expect(await ask("def", ["~/x", "x = 1"])).toMatchObject({ no: expect.any(String) });
  // a door without compute lists no such tool; and one who is no member asks nothing
  const other = database(":memory:");
  const { s: plain } = app(other, "", { root: "alice", mcp: true });
  other.run(`insert into catboat_link (token, member, label) values (encrypt('alices-agent'), 1, 'claude')`);
  const plainServer = Bun.serve({ port: 0, routes: plain.routes, websocket: plain.websocket });
  stops.push(() => plainServer.stop(true));
  const listed = await (
    await fetch(`http://localhost:${plainServer.port}/mcp/alices-agent`, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list", params: {} }),
    })
  ).json();
  expect(listed.result.tools.map((t: { name: string }) => t.name)).not.toContain("compute");
  expect(
    await compute(plain)
      .ask(99, "get", ["~/x"])
      .catch((e: Error) => e.message),
  ).toBe("compute is a member's");
});

test("compute is asked in no Preview trial at the door, as on the page", async () => {
  const db = database(":memory:");
  const { s } = app(db, "", {
    root: "alice",
    compute: true,
    mcp: true,
    preview: () => ({ t: s, refuses: () => false }),
  });
  db.run(`insert into catboat_link (token, member, label) values (encrypt('alices-agent'), 1, 'claude')`);
  const server = Bun.serve({ port: 0, routes: s.routes, websocket: s.websocket });
  stops.push(() => server.stop(true));
  const { result } = await (
    await fetch(`http://localhost:${server.port}/mcp/alices-agent`, {
      method: "POST",
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: { name: "compute", arguments: { verb: "set", args: ["~/x", 1], trial: "t" } },
      }),
    })
  ).json();
  expect(result.content[0].text).toBe("That operation is unavailable in a trial.");
  expect(db.query(`select count(*) from catboat_compute_change`).values()[0]![0]).toBe(0);
});

test("a member keeps a credential at their page, and a fetch of theirs takes it to its host, unseen", async () => {
  const db = database(":memory:");
  const { s } = app(db, "", { root: "alice", secret: "the store's secret" });
  const asked: { url: string; headers: Record<string, string> }[] = [];
  const net: Net = {
    lookup: () => Promise.resolve([{ address: "93.184.215.14" }]),
    fetch: (url, init) => (
      asked.push({ url: url.href, headers: init.headers }),
      Promise.resolve(Response.json({ c: 271.5 }))
    ),
  };
  const { ask } = compute(s, { net });
  db.run(`insert into catboat_link (token, member, label) values (encrypt('alices-agent'), 1, 'claude')`);
  const agent = `agent/${db.query<{ id: number }, []>(`select id from catboat_link where label = 'claude'`).get()!.id}`;
  const alice = await serving(s).page("alice");
  const key = "test-not-a-real-key";
  expect(
    await alice.ask("credential", "finnhub", { host: "finnhub.io", header: "X-Finnhub-Token", value: key }),
  ).toBeNull();
  await alice.ask("def", "~/price", "{~/aapl}.c");
  await alice.ask("set", "~/sources/aapl", {
    kind: "fetch",
    url: "https://finnhub.io/api/v1/quote?symbol=AAPL",
    every: 60_000,
    into: "~/aapl",
    credential: "finnhub",
  });
  for (let i = 0; i < 100 && (await alice.ask("get", "~/price")) === undefined; i++) await Bun.sleep(5);
  expect(await alice.ask("get", "~/price")).toBe(271.5);
  expect(asked[0]).toEqual({ url: "https://finnhub.io/api/v1/quote?symbol=AAPL", headers: { "X-Finnhub-Token": key } });
  // told by its name, host and where it goes, to the page and the door; given and forgotten at the page alone
  const told = [{ name: "finnhub", host: "finnhub.io", header: "X-Finnhub-Token" }];
  expect(await alice.ask("credentials")).toEqual(told);
  expect(await ask(agent, "credentials", [])).toEqual(told);
  expect(await ask(agent, "credential", ["x", {}]).catch((e: Error) => e.message)).toBe(
    "a credential is given and forgotten at the member's own page, never through the door",
  );
  expect(await alice.ask("credential", "bad name", {}).catch((e: Error) => e.message)).toBe(
    "a credential's name is letters, digits, - or _",
  );
  // checked by how its host answers, at the page kept or only given, at the door by its name alone
  const quote = "https://finnhub.io/api/v1/quote?symbol=AAPL";
  expect(await alice.ask("check", "finnhub", quote)).toBe("finnhub.io answered 200");
  expect(
    await alice.ask(
      "check",
      { name: "alpha", host: "alphavantage.co", query: "apikey", value: key },
      "https://alphavantage.co/q",
    ),
  ).toBe("alphavantage.co answered 200");
  expect(asked.at(-1)!.url).toBe(`https://alphavantage.co/q?apikey=${key}`);
  expect(await ask(agent, "check", ["finnhub", quote])).toBe("finnhub.io answered 200");
  expect(await ask(agent, "check", [{ name: "a" }, quote]).catch((e: Error) => e.message)).toBe(
    "at the door a credential is checked by its name: check [name, url]",
  );
  expect(await ask(agent, "check", "finnhub").catch((e: Error) => e.message)).toBe(
    "at the door a credential is checked by its name: check [name, url]",
  );
  expect(await alice.ask("credentials")).toEqual(told);
  // nowhere it is kept or told says it: not a cell, the store's compute, or its credentials
  expect(JSON.stringify(await alice.ask("get", "~/"))).not.toContain(key);
  const stored = JSON.stringify([
    db.query(`select * from catboat_compute_change`).all(),
    db.query(`select * from catboat_compute_credential`).all(),
  ]);
  expect(stored).not.toContain(key);
  await alice.ask("forget", "finnhub");
  expect(await alice.ask("credentials")).toEqual([]);
});

test("a doc source reads the doc as its member may, and again when a write changes it", async () => {
  const db = database(":memory:");
  const { s } = app(db, "", { root: "alice", compute: true });
  db.run(`insert or ignore into member (id, name, inviter) values (2, 'Brenda', 1), (3, 'Cara', 2);
    insert or ignore into catboat_link (token, member) values (encrypt('brenda'), 2), (encrypt('caras-own'), 3)`);
  const { page } = serving(s);
  const alice = await page("alice");
  const brenda = await page("brenda");
  await alice.ask("set", "~/sources/members", { kind: "doc", doc: "members", into: "~/members" });
  await brenda.ask("set", "~/sources/members", { kind: "doc", doc: "members", into: "~/members" });
  await brenda.ask("set", "~/sources/nothing", { kind: "doc", doc: "nowhere", into: "~/nothing" });
  await Bun.sleep(20);
  const names = async (who: typeof alice) =>
    ((await who.ask("get", "~/members")) as { kind: string; fields: { name: string } }[])
      .filter((t) => t.kind === "a-member")
      .map((t) => t.fields.name);
  expect(await names(alice)).toEqual(["Root", "Brenda", "Cara"]);
  // Cara's link is said to whose it is and who invited her (Brenda), and not to Alice
  expect(JSON.stringify(await brenda.ask("get", "~/members"))).toContain("caras-own");
  expect(JSON.stringify(await alice.ask("get", "~/members"))).not.toContain("caras-own");
  expect(await brenda.ask("get", "~/sources/nothing/error")).toBe("no doc called nowhere");
  // a write through the doc is heard, and the cell reads it
  s.write(1, { doc: "members", kind: "a-member", key: 1, fields: { name: "Alice" } });
  await Bun.sleep(20);
  expect(await names(brenda)).toEqual(["Alice", "Brenda", "Cara"]);
});
