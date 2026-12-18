// `catboat/app`'s store, held by one server at a time: started twice on one store, the second is refused in
// words; one left by a process that has gone, or by another machine, is taken over.
import { Database } from "bun:sqlite";
import { afterAll, expect, spyOn, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";

import { database } from "catboat/app";

const dir = mkdtempSync(`${tmpdir()}/catboat-app-`);
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const said = (file: string) => readFileSync(`${file}.pid`, "utf8");

test("a store copied as the guide says while its server holds it has its last write, which a plain copy may not", () => {
  const file = `${dir}/backed.sqlite`;
  const db = database(file);
  db.run(`create table t (x)`);
  db.run(`pragma wal_checkpoint(truncate)`);
  db.run(`insert into t values (1)`);
  writeFileSync(`${dir}/plain.sqlite`, readFileSync(file));
  // as `docs/guide.md` says it: a connection of its own, `vacuum into` a new file
  Bun.spawnSync([
    "bun",
    "-e",
    'new (require("bun:sqlite").Database)(process.argv[1]).run("vacuum into ?", [process.argv[2]])',
    file,
    `${dir}/copy.sqlite`,
  ]);
  const rows = (at: string) => new Database(at).query(`select count(*) n from t`).get();
  expect(rows(`${dir}/plain.sqlite`)).toEqual({ n: 0 });
  expect(rows(`${dir}/copy.sqlite`)).toEqual({ n: 1 });
  db.close();
});

test("blank started twice on one store: the second is refused, and says by which process", async () => {
  const file = `${dir}/blank.sqlite`;
  const start = () =>
    Bun.spawn(["bun", "examples/blank/main.ts"], {
      env: { ...process.env, BLANK: file, PORT: "0" },
      stdout: "pipe",
      stderr: "pipe",
    });
  const first = start();
  try {
    // it is up once it says where it is
    await first.stdout.getReader().read();
    expect(said(file)).toBe(`${first.pid} ${hostname()}\n`);
    const second = start();
    expect(await second.exited).toBe(1);
    expect(await new Response(second.stderr).text()).toContain(
      `${file} is open in another server already (process ${first.pid}): stop it, or take away ${file}.pid`,
    );
  } finally {
    first.kill();
    await first.exited;
  }
});

test("a store's process gone, or another machine's, or said in no words, is taken over; in memory, none is", async () => {
  const file = `${dir}/store.sqlite`;
  const held = (words: string) => {
    writeFileSync(`${file}.pid`, words);
    database(file).close();
    return said(file);
  };
  const mine = `${process.pid} ${hostname()}\n`;
  // a process that has gone
  const gone = Bun.spawn(["true"]);
  await gone.exited;
  expect(held(`${gone.pid} ${hostname()}`)).toBe(mine);
  // one living on another machine (a container before this one) isn't this one's to ask
  const living = Bun.spawn(["sleep", "30"]);
  try {
    expect(held(`${living.pid} elsewhere`)).toBe(mine);
    // living here, it has the store
    expect(() => held(`${living.pid} ${hostname()}`)).toThrow(`${file} is open in another server already`);
  } finally {
    living.kill();
  }
  // one not ours to signal lives too: the first process
  expect(() => held(`1 ${hostname()}`)).toThrow("is open in another server already");
  // nothing that says a process, and its own, are taken over
  expect([held("not a process"), held(mine)]).toEqual([mine, mine]);
  database(":memory:").close();
  expect(existsSync(":memory:.pid")).toBe(false);
});

test("a store's process that ends takes its own away, and leaves one another has (review 024)", async () => {
  const end = async (file: string, then = "") => {
    const run = `const { database } = await import("catboat/app"); database(${JSON.stringify(file)}); ${then}`;
    expect(await Bun.spawn(["bun", "-e", run]).exited).toBe(0);
    return existsSync(`${file}.pid`);
  };
  expect(await end(`${dir}/ends.sqlite`)).toBe(false);
  const taken = `${dir}/taken.sqlite`;
  expect(await end(taken, `require("node:fs").writeFileSync("${taken}.pid", "another")`)).toBe(true);
  expect(said(taken)).toBe("another");
  // here too: what it leaves to be done as this process ends takes its own away, once, and leaves another's
  const here = `${dir}/here.sqlite`;
  database(here).close();
  const ends = process.listeners("exit").at(-1) as () => void;
  writeFileSync(`${here}.pid`, "another");
  ends();
  expect(said(here)).toBe("another");
  database(here).close();
  (process.listeners("exit").at(-1) as () => void)();
  expect(existsSync(`${here}.pid`)).toBe(false);
  // and in a store a rename checks every view, on a Mac as on Linux, where it runs
  const db = database(":memory:");
  expect(db.query(`pragma legacy_alter_table`).get()).toEqual({ legacy_alter_table: 0 });
  db.close();
});

test("a server told to stop by a signal exits, and takes its own away; started again, it has the store (todo 246)", async () => {
  const file = `${dir}/signalled.sqlite`;
  for (const signal of ["SIGTERM", "SIGINT"] as const) {
    const server = Bun.spawn(["bun", "examples/blank/main.ts"], {
      env: { ...process.env, BLANK: file, PORT: "0" },
      stdout: "pipe",
      stderr: "pipe",
    });
    await server.stdout.getReader().read();
    expect(said(file)).toBe(`${server.pid} ${hostname()}\n`);
    server.kill(signal);
    expect(await server.exited).toBe(0);
    expect(existsSync(`${file}.pid`)).toBe(false);
  }
  // here: each signal is listened for once, however many stores are held, and its listener exits
  database(`${dir}/one.sqlite`).close();
  const listening = [process.listenerCount("SIGTERM"), process.listenerCount("SIGINT")];
  database(`${dir}/two.sqlite`).close();
  expect([process.listenerCount("SIGTERM"), process.listenerCount("SIGINT")]).toEqual(listening);
  const exit = spyOn(process, "exit").mockImplementation((() => {}) as never);
  try {
    for (const signal of ["SIGTERM", "SIGINT"]) (process.listeners(signal).at(-1) as () => void)();
    expect(exit.mock.calls).toEqual([[0], [0]]);
  } finally {
    exit.mockRestore();
  }
});
