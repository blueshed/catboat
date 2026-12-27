// The write, alone: refused in the app's words, answered with what was told, and only while the writer still may.
import { afterAll, expect, spyOn, test } from "bun:test";

import { No, Unchanged, type Write } from "catboat";
import { FencedError } from "catboat/snapshot";

import { writingTo } from "../../../../src/runtime/socket/write.ts";
import { whoComesIn } from "../../../../src/runtime/who/who.ts";
import { NOTHING } from "../../../../src/store/sqlite/write/touched.ts";
import { type Outcome, RevokedError } from "../../../../src/store/store.ts";
import { ANSWERS, fake, page, provider } from "../fake.ts";

const error = spyOn(console, "error").mockImplementation(() => {});
afterAll(() => error.mockRestore());

const add: Write = { doc: "list", kind: "an-item", fields: { text: "bread" } };
const WROTE = { ...NOTHING, tables: ["item"] };
const TOLD = [{ who: 1, doc: "list", kind: "an-item", key: 1, fields: { text: "bread" } }];

/** A store that answers a write as `answer` does, given whether its writer still may. */
function start(
  answers: (typeof ANSWERS)[number],
  answer: (may: () => unknown) => Outcome | Promise<Outcome>,
  signs?: Parameters<typeof whoComesIn>[1],
) {
  const links: Record<string, number> = { a: 1, agent: 1 };
  const on = fake(answers, {
    who: (kept) => links[kept] ?? null,
    ownToken: () => "a new one",
    write: (_me, _msg, _skip, may) => answer(() => may?.(undefined, true)),
  });
  const told: unknown[] = [];
  const teller = {
    tellAll: (what: unknown, to: unknown) => (told.push([what, to]), TOLD),
    watcher: () => {},
  };
  return { on, links, told, write: writingTo(on, whoComesIn(on, signs), teller, signs) };
}

test.each(ANSWERS)("a write kept is told, whose it is with it, and answers what was told, kept %s", async (answers) => {
  const { on, told, write } = start(answers, () => ({ wrote: WROTE }));
  expect(await on.run(write(1, add))).toEqual(TOLD);
  expect(told).toEqual([[WROTE, { writer: 1, by: undefined }]]);
});

test("a write refused, or that changed nothing, tells nobody", () => {
  const says = (answer: () => Outcome, msg = add) => {
    const { on, told, write } = start("at once", answer);
    let said: unknown;
    try {
      void on.run(write(1, msg));
    } catch (e) {
      said = e;
    }
    expect(told).toEqual([]);
    return said as Error;
  };
  const throws = (e: Error) => () => {
    throw e;
  };
  expect(says(() => ({ no: "only its maker names a list" })).message).toBe("only its maker names a list");
  expect(says(throws(new No("not now"))).message).toBe("not now");
  // the store's own words name its tables
  expect(says(throws(new Error("no such table: item"))).message).toBe("that couldn't be written");
  expect(says(() => ({ wrote: null }))).toBeInstanceOf(Unchanged);
  for (const e of [new FencedError(), new RevokedError()]) expect(says(throws(e))).toBe(e);
  expect(says(() => ({ wrote: WROTE }), { ...add, patch: [] }).message).toBe("a write sends fields or patch, not both");
});

test.each(ANSWERS)(
  "whether the writer still may is asked as the write is kept: of an agent by its link, answered %s",
  async (answers) => {
    const may: unknown[] = [];
    const { on, links, write } = start(answers, (its) => (may.push(its()), { wrote: WROTE }));
    await on.run(write(1, add));
    await on.run(write(1, add, undefined, "agent"));
    delete links.agent;
    await on.run(write(1, add, undefined, "agent"));
    expect(await Promise.all(may)).toEqual([undefined, true, false]);
  },
);

test("a page whose own write replaced its link is given the new one; where people sign in there is none to give", async () => {
  const { ws } = page(1, { link: "gone" });
  const may: unknown[] = [];
  const by = (signs?: Parameters<typeof whoComesIn>[1]) =>
    start("at once", (its) => (may.push(its()), { wrote: WROTE }), signs);
  const linked = by();
  void linked.on.run(linked.write(1, add, ws));
  expect(ws.data.next).toBe("a new one");
  ws.data.next = undefined;
  const signed = by(provider({}));
  void signed.on.run(signed.write(1, add, ws));
  expect(ws.data.next).toBeUndefined();
  ws.data.link = "a";
  void linked.on.run(linked.write(1, add, ws));
  expect(may).toEqual([false, false, true]);
});
