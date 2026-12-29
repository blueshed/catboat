// The write, alone: refused in the app's words, answered with what was told, and only while the writer still may.
import { afterAll, expect, spyOn, test } from "bun:test";

import { createDocWriter } from "../../../../src/runtime/socket/write.ts";
import { isUnread } from "../../../../src/runtime/tell/open-doc.ts";
import type { Socket } from "../../../../src/runtime/who/auth.ts";
import { runAsync } from "../../../../src/store/in-write.ts";
import { type Invalidation, NOTHING } from "../../../../src/store/invalidation.ts";
import type { DocAcross, Who } from "../../../../src/store/store.ts";
import { FencedError, No, type Outcome, RevokedError, Unchanged, type Write } from "../../../../src/store/write.ts";
import { ANSWERS, auth, fake, page } from "../fake.ts";

const error = spyOn(console, "error").mockImplementation(() => {});
afterAll(() => error.mockRestore());

const add: Write = { doc: "list", kind: "an-item", fields: { text: "bread" } };
const WROTE = { ...NOTHING, tables: ["item"] };
const OTHERS = [{ who: 1, doc: "lists", kind: "a-list", key: 1, fields: { items: 1 } }];
const TOLD = [{ who: 1, doc: "list", kind: "an-item", key: 1, fields: { text: "bread" } }, ...OTHERS];

/** A store that answers a write as `answer` does, given whether its writer still may; and an auth of these `links`, which a
 * write may replace by `next`. */
function start(
  answers: (typeof ANSWERS)[number],
  answer: (may: () => unknown) => Outcome | Promise<Outcome>,
  next: string | null = null,
) {
  const links: Record<string, number> = { a: 1, agent: 1 };
  const on = fake(answers, {
    async write(me, _msg, _skip, writer) {
      if (writer?.renew) await runAsync(writer.renew());
      return answer(() => writer?.who && writer.who() === me);
    },
  });
  const told: unknown[] = [];
  const used: unknown[] = [];
  const teller = {
    async tellWrites(make: () => Promise<{ what: Invalidation; writers: Who[] }>) {
      const { what, writers } = await make();
      await Bun.sleep(1);
      told.push([what, writers]);
      return TOLD;
    },
    watcher: () => {},
  };
  const whoIs = async (ws: Socket) => {
    ws.data.next = undefined;
    return ws.data.who;
  };
  const asked = auth({
    current: (ws) => links[ws.data.link] ?? null,
    whoHas: (link) => links[link!] ?? null,
    renewed: () => next,
    wrote: (ws) => void used.push(ws),
  });
  return {
    links,
    told,
    used,
    ...createDocWriter(on, asked, { whoIs }, { byKey: new Map() }, teller),
  };
}

test.each(ANSWERS)(
  "a write kept is told, whose it is with it, and answers what was told of other docs, kept %s",
  async (answers) => {
    const { told, write } = start(answers, () => ({ wrote: WROTE }));
    expect(await write(1, add)).toEqual(OTHERS);
    expect(told).toEqual([[{ ...WROTE, clock: undefined }, [1]]]);
  },
);

test("a write kept whose doc can't be read is answered with the others alone, and says so", async () => {
  const says = (text?: string) => text && { count: 1, sorted: false, texts: new Map([[0, text]]) };
  for (const [before, after] of [[undefined, "[]"], ["[]"], ["[]", "not JSON"]]) {
    const across = { who: 1, doc: "list", before: says(before), after: says(after) } as DocAcross;
    const { write } = start("at once", () => ({ wrote: WROTE, across }));
    const answer = await write(1, add);
    expect([answer, isUnread(answer)]).toEqual([OTHERS, true]);
  }
  expect(isUnread(await start("at once", () => ({ wrote: WROTE })).write(1, add))).toBe(false);
});

test("a write refused, or that changed nothing, has nothing to tell", async () => {
  const says = async (answer: () => Outcome, msg = add) => {
    const { told, write } = start("at once", answer);
    let said: unknown;
    try {
      await write(1, msg);
    } catch (e) {
      said = e;
    }
    expect(told).toEqual([[{ ...NOTHING, clock: undefined }, [1]]]);
    return said as Error;
  };
  const throws = (e: Error) => () => {
    throw e;
  };
  expect((await says(() => ({ no: "only its maker names a list" }))).message).toBe("only its maker names a list");
  expect((await says(throws(new No("not now")))).message).toBe("not now");
  // the store's own words name its tables
  expect((await says(throws(new Error("no such table: item")))).message).toBe("that couldn't be written");
  expect(await says(() => ({ wrote: null }))).toBeInstanceOf(Unchanged);
  for (const e of [new FencedError(), new RevokedError()]) expect(await says(throws(e))).toBe(e);
  expect((await says(() => ({ wrote: WROTE }), { ...add, patch: [] })).message).toBe(
    "a write sends fields or patch, not both",
  );
});

test.each(ANSWERS)(
  "whether the writer still may is asked as the write is kept: of an agent by its link, answered %s",
  async (answers) => {
    const may: unknown[] = [];
    const { links, write } = start(answers, (its) => (may.push(its()), { wrote: WROTE }));
    await write(1, add);
    await write(1, add, undefined, "agent");
    delete links.agent;
    await write(1, add, undefined, "agent");
    expect(await Promise.all(may)).toEqual([undefined, true, false]);
  },
);

test("a page whose own write replaced what it came with is given what it goes on with, if there is any", async () => {
  const { ws } = page(1, { link: "gone" });
  const may: unknown[] = [];
  const by = (next?: string) => start("at once", (its) => (may.push(its()), { wrote: WROTE }), next);
  const linked = by("a new one");
  await linked.write(1, add, ws);
  expect(ws.data.next).toBe("a new one");
  ws.data.next = undefined;
  const signed = by();
  await signed.write(1, add, ws);
  expect(ws.data.next).toBeUndefined();
  ws.data.link = "a";
  await linked.write(1, add, ws);
  expect(ws.data.next).toBeUndefined();
  expect(may).toEqual([false, false, true]);
  expect(linked.used).toEqual([ws, ws]);
});

test.each(ANSWERS)(
  "pages' writes that wait together are made in order and told once, and each hears of its own after, kept %s",
  async (answers) => {
    const happened: string[] = [];
    const wrote = (table: string) => ({ wrote: { ...NOTHING, tables: [table] } });
    const outcomes = [wrote("a"), wrote("b"), { no: "it is taken" }, wrote("c"), wrote("d"), wrote("e")];
    let made = 0;
    const { told, used, write, writeFromPage, takePlace, done } = start(answers, () => {
      happened.push(`made ${made}`);
      return outcomes[made++]!;
    });
    const pages = Array.from({ length: 5 }, (_, i) => page(i + 1).ws);
    const says = (i: number, p: Promise<unknown>) =>
      p.then(
        () => happened.push(`done ${i}`),
        (e: Error) => happened.push(`${i}: ${e.message}`),
      );
    const byPage = async (i: number, by = i) => {
      const { before, placed } = takePlace();
      await before;
      const writing = says(i, writeFromPage(by + 1, add, pages[by]!));
      placed();
      return writing;
    };
    // code's goes between, and is told alone, as its writer hasn't the doc open
    const all = [byPage(0), byPage(1), byPage(2), byPage(3), says(4, write(1, add)), byPage(5, 4)];
    await done();
    await Promise.all(all);
    // the first finds nothing before it, and those that come as it is told wait together
    expect(told).toEqual([
      [{ ...NOTHING, tables: ["a"], clock: undefined }, [1]],
      [{ ...NOTHING, tables: ["b", "c"], clock: undefined }, [2, 3, 4]], // whoever is refused is told of it first too
      [wrote("d").wrote, [1]],
      [{ ...NOTHING, tables: ["e"], clock: undefined }, [5]],
    ]);
    expect(happened.filter((what) => what.startsWith("made"))).toEqual([0, 1, 2, 3, 4, 5].map((i) => `made ${i}`));
    const placeOf = (what: string) => happened.indexOf(what);
    for (const answer of ["done 1", "2: it is taken", "done 3"]) {
      expect(placeOf(answer)).toBeGreaterThan(placeOf("made 3"));
      expect(placeOf(answer)).toBeLessThan(placeOf("made 5"));
    }
    expect(used).toEqual([pages[0], pages[1], pages[3], pages[4]]);
  },
);

test("pages' writes that take long to make are told before more are made, and none is left out", async () => {
  const { told, writeFromPage } = start("later", () => Bun.sleep(60).then(() => ({ wrote: WROTE })));
  await Promise.all([1, 2, 3].map((who) => writeFromPage(who, add, page(who).ws)));
  expect(told.map((one) => (one as unknown[])[1])).toEqual([[1, 2], [3]]);
});
