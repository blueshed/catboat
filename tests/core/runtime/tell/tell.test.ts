// When what was written is told, alone: the writer first, the rest in turns where they are many, and again a second later
// where it couldn't be.
import { afterEach, expect, jest, spyOn, test } from "bun:test";

import type { openDocs } from "../../../../src/runtime/tell/delta.ts";
import type { OpenDoc } from "../../../../src/runtime/tell/open-doc.ts";
import { telling } from "../../../../src/runtime/tell/tell.ts";
import { EVERYTHING, type Invalidation, merged, NOTHING } from "../../../../src/store/sqlite/write/touched.ts";
import { of } from "../../../../src/store/step.ts";
import { until } from "../../../until.ts";
import { ANSWERS, fake } from "../fake.ts";

const error = spyOn(console, "error").mockImplementation(() => {});
afterEach(() => {
  jest.useRealTimers();
  error.mockClear();
});
const wrote = (...tables: string[]): Invalidation => ({ ...NOTHING, tables });

/** `people` with a list open each, every one behind at each write; and who was told, in the order they were. */
function start(answers: (typeof ANSWERS)[number], people: number, view = (_: number) => "doc_list") {
  const others = { wrote: NOTHING, are: false };
  const touched = { take: () => others.wrote, others: () => others.are };
  const on = fake(answers, {}, { touched } as never);
  const lists = Array.from({ length: people }, (_, i) => ({ who: i + 1, doc: "list", view: view(i) }) as OpenDoc);
  const behind = new Set<OpenDoc>();
  const marked: Invalidation[] = [];
  const told: number[][] = [];
  let fails: Error | undefined;
  const docs = {
    opened: new Map(lists.map((o) => [String(o.who), o])),
    *mark(what: Invalidation) {
      yield* of(undefined);
      marked.push(what);
      for (const o of lists) behind.add(o);
    },
    behind: () => [...behind],
    askable: () => [...behind],
  } as unknown as ReturnType<typeof openDocs>;
  const teller = telling(
    on,
    docs,
    {
      *check() {
        yield* of(undefined);
        return false;
      },
    },
    {
      *deliver(its) {
        yield* of(undefined);
        if (!its.length) return [];
        if (fails) throw fails;
        for (const o of its) behind.delete(o);
        told.push(its.map((o) => o.who as number));
        return [];
      },
    },
  );
  return { on, docs, teller, marked, told, behind, others, failWith: (e?: Error) => void (fails = e) };
}

test.each(ANSWERS)("whoever wrote is told first, answered %s", async (answers) => {
  const { teller, told, marked } = start(answers, 3);
  await teller.tellAll(wrote("item"), { writer: "2" });
  expect(told).toEqual([[2], [1, 3]]);
  expect(marked).toEqual([wrote("item")]);
});

test("where many others are to be told, the write is answered before they are, and none is left out", async () => {
  const { teller, told, behind } = start("at once", 40, (i) => `doc_${i % 2}`);
  void teller.tellAll(wrote("item"), { writer: 1 });
  expect(told).toEqual([[1]]);
  await until(() => !behind.size, "everyone told");
  expect(told.flat().sort((a, b) => a - b)).toEqual(Array.from({ length: 40 }, (_, i) => i + 1));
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
  expect(marked).toEqual([merged(wrote("a"), wrote("b"))]);
  teller.watcher(["*"]);
  await until(() => marked.length === 2, "told of everything");
  expect(marked[1]).toEqual(EVERYTHING);
});

test("what couldn't be told is told a second later, what another connection wrote too, and the clock's each minute", async () => {
  jest.useFakeTimers();
  const { teller, told, marked, others, docs, failWith } = start("at once", 1);
  teller.keepTime();
  teller.keepTime(); // one clock, however many open
  failWith(new Error("no answer"));
  void teller.tellAll(wrote("item"));
  expect(error.mock.calls).toEqual([["what changed couldn't be told:", "no answer"]]);
  failWith();
  jest.advanceTimersByTime(1000);
  expect([told, marked.at(-1)!.tables]).toEqual([[[1]], ["item"]]);

  jest.advanceTimersByTime(1000);
  expect(marked).toHaveLength(2); // there was nothing more to tell
  Object.assign(others, { are: true, wrote: wrote("theirs") });
  jest.advanceTimersByTime(1000);
  expect(marked.at(-1)!.tables).toEqual(["theirs"]);
  Object.assign(others, { are: false, wrote: NOTHING });

  jest.setSystemTime(Date.now() + 60_000);
  jest.advanceTimersByTime(1000);
  expect(marked.at(-1)!.clock).toBe(true);
  // none open, nothing is asked
  docs.opened.clear();
  const had = marked.length;
  jest.advanceTimersByTime(3000);
  expect(marked).toHaveLength(had);
  await teller.stop();
});

test("a store that is closed is asked no more, and says nothing of it", async () => {
  const { teller, failWith, marked } = start("at once", 1);
  failWith(new RangeError("Cannot use a closed database"));
  teller.changed();
  await teller.changedAsync();
  expect(marked).toHaveLength(2);
  expect(error).not.toHaveBeenCalled();
});
