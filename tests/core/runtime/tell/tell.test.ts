// When what was written is told, alone: the writer first, the rest in turns where they are many, and again a second later
// where it couldn't be.
import { afterEach, expect, jest, spyOn, test } from "bun:test";

import { createReadings } from "../../../../src/runtime/read/parts.ts";
import type { Told } from "../../../../src/runtime/tell/compare.ts";
import type { createOpenDocs } from "../../../../src/runtime/tell/delta.ts";
import type { OpenDoc } from "../../../../src/runtime/tell/open-doc.ts";
import { createTeller } from "../../../../src/runtime/tell/tell.ts";
import { EVERYTHING, type Invalidation, merge, NOTHING } from "../../../../src/store/invalidation.ts";
import { until } from "../../../until.ts";
import { ANSWERS, fake, pass } from "../fake.ts";

const error = spyOn(console, "error").mockImplementation(() => {});
afterEach(() => {
  jest.useRealTimers();
  error.mockClear();
});
const wrote = (...tables: string[]): Invalidation => ({ ...NOTHING, tables });

/** `people` with a list open each, every one behind at each write; and who was told, in the order they were. */
function start(answers: (typeof ANSWERS)[number], people: number, view = (_: number) => "doc_list") {
  const others = { wrote: NOTHING, are: false };
  const touched = { takeChanges: () => others.wrote, othersWrote: () => others.are };
  const on = fake(answers, {}, { touched } as never);
  const lists = Array.from({ length: people }, (_, i) => ({ who: i + 1, doc: "list", view: view(i) }) as OpenDoc);
  const behind = new Set<OpenDoc>();
  const marked: Invalidation[] = [];
  const told: number[][] = [];
  let fails: Error | undefined;
  const docs = {
    byKey: new Map(lists.map((o) => [String(o.who), o])),
    async markStale(what: Invalidation) {
      await Promise.resolve();
      marked.push(what);
      for (const o of lists) behind.add(o);
    },
    behind: () => [...behind],
    askable: () => [...behind],
    readings: createReadings(),
  } as unknown as ReturnType<typeof createOpenDocs>;
  const teller = createTeller(
    on,
    docs,
    { note() {} },
    {
      async deliver(its) {
        await Promise.resolve();
        if (!its.length) return [];
        if (fails) throw fails;
        for (const o of its) behind.delete(o);
        told.push(its.map((o) => o.who as number));
        return its.map((o): Told => ({ who: o.who, doc: o.doc, kind: "a-thing", key: 1, fields: null }));
      },
    },
  );
  return { on, docs, teller, marked, told, behind, others, failWith: (e?: Error) => void (fails = e) };
}

test.each(ANSWERS)("whoever wrote is told first, answered %s", async (answers) => {
  const { teller, told, marked } = start(answers, 3);
  await teller.tellWrites(async () => ({ what: wrote("item"), writers: ["2"] }));
  expect(told).toEqual([[2, 1, 3]]);
  expect(marked).toEqual([wrote("item")]);
});

test("where many others are to be told, the write is answered before they are, and none is left out", async () => {
  const { teller, told, behind } = start("at once", 40, (i) => `doc_${i % 2}`);
  await teller.tellWrites(async () => ({ what: wrote("item"), writers: [1] }));
  expect(told).toEqual([[1]]);
  await until(() => !behind.size, "everyone told");
  expect(told.flat().sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
});

test("a server that stops tells everyone first, those left for later too", async () => {
  const { teller, behind } = start("at once", 40);
  await teller.tellWrites(async () => ({ what: wrote("item"), writers: [1] }));
  expect(behind.size).toBe(39);
  await teller.stop();
  expect(behind.size).toBe(0);
});

test("on a store that answers later, one write is told at a time, and what comes in one go is told together", async () => {
  const { teller, marked } = start("later", 2);
  const first = teller.inTurn(async () => {
    await Bun.sleep(5);
    expect(marked).toEqual([]);
  });
  teller.watcher(["a"]);
  teller.watcher(["b"]);
  expect(teller.isBusy()).toBe(true);
  await first;
  await until(() => !teller.isBusy(), "told");
  expect(marked).toEqual([merge(wrote("a"), wrote("b"))]);
  teller.watcher(["*"]);
  await until(() => marked.length === 2, "told of everything");
  expect(marked[1]).toEqual(EVERYTHING);
});

test.each(ANSWERS)(
  "a write is told in the turn it is made in, where only this process writes, answered %s",
  async (answers) => {
    const { teller, marked } = start(answers, 1);
    const kept = Promise.withResolvers<void>();
    const writing = teller.tellWrites(async () => (await kept.promise, { what: wrote("mine"), writers: [1] }));
    const other = teller.tell(wrote("theirs"));
    // elsewhere a write may take long, and the others are told meanwhile
    if (answers === "later") await other;
    kept.resolve();
    await Promise.all([writing, other]);
    expect(marked.map(({ tables }) => tables[0]!)).toEqual(
      answers === "later" ? ["theirs", "mine"] : ["mine", "theirs"],
    );
  },
);

test.each(ANSWERS)("writes made together are told once, whoever wrote them first, answered %s", async (answers) => {
  const { teller, told, marked } = start(answers, 4);
  const answer = await teller.tellWrites(async () => ({ what: wrote("a", "b"), writers: ["2", 4] }));
  expect(answer.map(({ who }) => who)).toEqual([2, 4, 1, 3]);
  expect(told).toEqual([[2, 4, 1, 3]]);
  expect(marked).toEqual([wrote("a", "b")]);
  await teller.tellWrites(async () => ({ what: NOTHING, writers: [] })); // none of them was kept
  expect(marked).toHaveLength(1);
});

test("a write that isn't kept is told to nobody, and says why", async () => {
  const { teller, marked } = start("at once", 1);
  const no = new Error("only its maker names a list");
  expect(await teller.tellWrites(() => Promise.reject(no)).catch((e: unknown) => e)).toBe(no);
  expect(marked).toEqual([]);
});

test("what couldn't be told is told a second later, what another connection wrote too, and the clock's each minute", async () => {
  jest.useFakeTimers();
  const { teller, told, marked, others, docs, failWith } = start("at once", 1);
  teller.startTicking();
  teller.startTicking(); // one clock, however many open
  failWith(new Error("no answer"));
  await teller.tell(wrote("item"));
  expect(error.mock.calls).toEqual([["what changed couldn't be told:", "no answer"]]);
  failWith();
  await pass(1000);
  expect([told, marked.at(-1)!.tables]).toEqual([[[1]], ["item"]]);

  await pass(1000);
  expect(marked).toHaveLength(2); // there was nothing more to tell
  Object.assign(others, { are: true, wrote: wrote("theirs") });
  await pass(1000);
  expect(marked.at(-1)!.tables).toEqual(["theirs"]);
  Object.assign(others, { are: false, wrote: NOTHING });

  jest.setSystemTime(Date.now() + 60_000);
  await pass(1000);
  expect(marked.at(-1)!.clock).toBe(true);
  // none open, nothing is asked
  docs.byKey.clear();
  const had = marked.length;
  await pass(3000);
  expect(marked).toHaveLength(had);
  await teller.stop();
});

test("what couldn't be told, nor as the server began to stop, is told as it ends", async () => {
  const { teller, told, marked, failWith } = start("at once", 2);
  failWith(new Error("no connection"));
  await teller.tellWrites(async () => ({ what: wrote("item"), writers: [1] }));
  await teller.tellAll();
  expect(told).toEqual([]);
  failWith();
  await teller.stop();
  expect([told, marked.at(-1)!.tables]).toEqual([[[1, 2]], ["item"]]);
});

test("a store that is closed is asked no more, and says nothing of it", async () => {
  const { teller, failWith, marked } = start("at once", 1);
  failWith(new RangeError("Cannot use a closed database"));
  await teller.changed();
  await teller.changed();
  expect(marked).toHaveLength(2);
  expect(error).not.toHaveBeenCalled();
});
