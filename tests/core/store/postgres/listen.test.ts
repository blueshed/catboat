// What a write on PostgreSQL tells the other servers, and what is heard of theirs (`src/store/postgres/write/listen.ts`), without a
// database: `NOTIFY` and `LISTEN` are the test's own.
import { expect, spyOn, test } from "bun:test";

import type { SQL, TransactionSQL } from "bun";

import { createListener } from "../../../../src/store/postgres/write/listen.ts";

/** A database that only listens and notifies: a notice reaches every server, the one that sent it too, as PostgreSQL's does. */
function wire() {
  const servers: { heard: (notice: string) => void; listening: () => void }[] = [];
  const sent: string[] = [];
  const sql = {
    listen: (_channel: string, heard: (notice: string) => void, listening: () => void) => {
      const server = { heard, listening };
      servers.push(server);
      listening();
      return Promise.resolve({ unlisten: () => Promise.resolve(void servers.splice(servers.indexOf(server), 1)) });
    },
  } as unknown as SQL;
  // the one thing asked in a write: to send a notice, with the number of the write
  const tx = (_sql: TemplateStringsArray, _channel: string, notice: string) => {
    const xid = String(sent.length + 1);
    sent.push(JSON.stringify({ ...(JSON.parse(notice) as object), xid }));
    for (const s of [...servers]) s.heard(sent.at(-1)!);
    return Promise.resolve([{ xid }]);
  };
  return { sql, servers, sent, tx: tx as unknown as TransactionSQL };
}

/** A server on `sql`: what its watcher was told, and how often it forgot what it knew of the views. */
async function server(sql: SQL, instance: string) {
  const told: string[][] = [];
  const seen = { told, forgot: 0, back: 0 };
  const writes: string[] = [];
  const heard = await createListener(
    sql,
    { channel: "catboat", instance, listen: true },
    () => void seen.forgot++,
    (xid) => void writes.push(xid),
  );
  const watcher = (tables: string[]) => void told.push(tables);
  const stop = heard.watch(watcher, () => void seen.back++);
  return { ...heard, seen, writes, watcher, stop };
}

test("a write is told to the other servers, and not heard again by its own", async () => {
  const { sql, tx } = wire();
  const [a, b] = [await server(sql, "a"), await server(sql, "b")];
  expect(await a.tellServers(tx, ["item"])).toBe("1");
  expect(a.seen.told).toEqual([]);
  expect([a.writes, b.writes]).toEqual([[], ["1"]]); // its own is heard of once it says so itself
  expect(b.seen.told).toEqual([["item"]]);
  a.tellWatchers(["item"], a.watcher, "1");
  expect(a.writes).toEqual(["1"]);
  expect(a.seen.told).toEqual([]);
  a.tellWatchers(["item"]);
  expect(a.seen.told).toEqual([["item"]]);
  a.stop();
  a.tellWatchers(["item"]);
  expect(a.seen.told).toHaveLength(1);
});

test("a trigger's notice names its table; one with no tables, that can't be read, or is too long to send, is any of them", async () => {
  const { sql, servers, sent, tx } = wire();
  const [a, b] = [await server(sql, "a"), await server(sql, "b")];
  servers[1]!.heard("item,list");
  servers[1]!.heard("");
  const log = spyOn(console, "error").mockImplementation(() => {});
  servers[1]!.heard("{not json");
  expect(log).toHaveBeenCalledTimes(1);
  log.mockRestore();
  await a.tellServers(
    tx,
    Array.from({ length: 1000 }, (_, i) => `a_table_${i}`),
  );
  expect(Buffer.byteLength(sent[0]!)).toBeLessThan(8000);
  expect(b.seen.told).toEqual([["item", "list"], ["*"], ["*"], ["*"]]);
  expect(b.seen.forgot).toBe(3);
});

test("listening again after the connection was lost, all is asked again; and closed, nothing is heard", async () => {
  const { sql, servers } = wire();
  const a = await server(sql, "a");
  const line = servers[0]!;
  expect(a.seen).toMatchObject({ forgot: 0, back: 0 });
  line.listening();
  expect(a.seen).toMatchObject({ forgot: 1, back: 1 });
  await a.close();
  expect(servers).toEqual([]);
  line.heard("item");
  line.listening();
  expect(a.seen).toEqual({ told: [], forgot: 1, back: 1 });
});

test("a watcher that fails doesn't keep the others from being told", async () => {
  const a = await server(wire().sql, "a");
  const told: string[][] = [];
  a.watch(() => {
    throw new Error("no");
  });
  a.watch((tables) => void told.push(tables));
  const log = spyOn(console, "error").mockImplementation(() => {});
  a.tellWatchers(["item"]);
  expect(log).toHaveBeenCalledWith("store watcher failed:", "no");
  log.mockRestore();
  expect(told).toEqual([["item"]]);
});

test("one that doesn't listen, as a trial's copy doesn't, still tells its own watchers", async () => {
  const { sql, servers } = wire();
  const heard = await createListener(sql, { channel: "catboat", instance: "a", listen: false }, () => {});
  expect(servers).toEqual([]);
  const told: string[][] = [];
  heard.watch((tables) => void told.push(tables));
  heard.tellWatchers(["item"]);
  expect(told).toEqual([["item"]]);
  await heard.close();
});
