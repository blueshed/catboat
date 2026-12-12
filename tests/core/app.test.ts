// `lightsail/app`'s store, held by one server at a time: started twice on one store, the second is refused in
// words; one left by a process that has gone, or by another machine, is taken over.
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { hostname, tmpdir } from "node:os";

import { database } from "lightsail/app";

const dir = mkdtempSync(`${tmpdir()}/lightsail-app-`);
afterAll(() => rmSync(dir, { recursive: true, force: true }));
const said = (file: string) => readFileSync(`${file}.pid`, "utf8");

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
