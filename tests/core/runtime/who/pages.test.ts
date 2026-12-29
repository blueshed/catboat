// The pages that are here, alone: who is present, and which pages are shut out as links and sessions end.
import { afterAll, expect, spyOn, test } from "bun:test";

import type { Auth } from "../../../../src/runtime/who/auth.ts";
import { NOT_ASKED } from "../../../../src/runtime/who/close-codes.ts";
import { createPages } from "../../../../src/runtime/who/pages.ts";
import { runAsync } from "../../../../src/store/in-write.ts";
import { type Moment, type StoreHooks, type Who } from "../../../../src/store/store.ts";
import { FencedError } from "../../../../src/store/write.ts";
import { ANSWERS, auth, fake, page } from "../fake.ts";

const SHUT = [4401, "That link opens nothing."] as const;
const error = spyOn(console, "error").mockImplementation(() => {});
afterAll(() => error.mockRestore());

/** Pages that came by `links`, on a store which keeps who is here in `here`. */
function start(
  answers: (typeof ANSWERS)[number],
  links: Record<string, Who>,
  more: Partial<Auth> = {},
  hooks: Partial<StoreHooks> = {},
) {
  const here: [Who, boolean][] = [];
  const says: Partial<StoreHooks> = {
    presence: true,
    present: async (who, isHere) => void here.push([who, isHere]),
    ...hooks,
  };
  const touched = { isUnchanged: () => true };
  const on = fake(answers, says, { db: { run: () => {} }, touched } as never);
  const its = auth({
    current: (ws) => links[ws.data.link] ?? null,
    mayChange: () => true,
    shut: SHUT,
    ...more,
  });
  const pages = createPages(on, its);
  const moment = { apart: (work) => runAsync(work(moment)) } as Moment;
  /** Close those who are shut out, as they are when what they have open is read. */
  const closeShutOut = async (at = moment) => (await runAsync(pages.askAfterAll()(at)))();
  return { pages, here, closeShutOut };
}

test.each(ANSWERS)("someone is present from their first page to their last, kept %s", async (answers) => {
  const { pages, here } = start(answers, {});
  const [one, two] = [page("1").ws, page(1).ws];
  // a store in this process has nobody else to tell of it, so whoever asks is told to
  const toTell = [pages.add(one), pages.add(two), pages.remove(one), pages.remove(two), pages.remove(two)];
  await Bun.sleep(0);
  expect(here).toEqual([
    [1, true],
    [1, false],
  ]);
  expect(toTell).toEqual(answers === "at once" ? [true, false, false, true, false] : Array(5).fill(false));
});

test.each(ANSWERS)(
  "a page whose link is gone is closed, and the page that replaced its own goes on, asked %s",
  async (answers) => {
    const links: Record<string, Who> = { a: 1, b: 2 };
    const { pages, closeShutOut } = start(answers, links);
    const [ann, other, ben] = [page(1, { link: "a" }), page(1, { link: "a" }), page(2, { link: "b" })];
    for (const p of [ann, other, ben]) pages.add(p.ws);
    delete links.a;
    links["a new one"] = 1;
    ann.ws.data.next = "a new one"; // its own write gave it that, as it was kept
    await closeShutOut();
    expect([ann.closed, other.closed, ben.closed]).toEqual([[], [[...SHUT]], []]);
    expect(ann.ws.data.link).toBe("a new one");
  },
);

test("a page that replaces its own link twice, as it is asked whose it is, is still its own", async () => {
  const links: Record<string, Who> = { a: 1 };
  const ann = page(1, { link: "a" });
  const replaced = ["b", "c"];
  const { pages } = start("later", links, {
    async current(ws) {
      const { link } = ws.data;
      await Promise.resolve();
      // each write is kept while the page is asked after by the link before
      const next = replaced.shift();
      if (next) {
        delete links[link];
        links[next] = 1;
        ws.data.next = next;
      }
      return links[link] ?? null;
    },
  });
  expect(await pages.whoIs(ann.ws)).toBe(1);
  expect(ann.ws.data.link).toBe("c");
  delete links.c;
  expect(await pages.whoIs(ann.ws)).toBe(null);
});

test("where only this process writes, nobody is asked after if nothing written may have shut them out", async () => {
  let [asked, may] = [0, false];
  const { pages, closeShutOut } = start("at once", {}, { mayChange: () => (asked++, may) });
  await closeShutOut();
  expect([asked, await pages.maySomeBeShut()]).toEqual([0, false]);
  const ann = page(1, { link: "gone" });
  pages.add(ann.ws);
  await closeShutOut();
  expect([asked, ann.closed]).toEqual([1, []]);
  may = true;
  await closeShutOut();
  expect(ann.closed).toEqual([[...SHUT]]);
});

test("a page that comes, or is given another link, as a moment is read may have a link newer than it", async () => {
  const links: Record<string, Who> = { a: 1 };
  const { pages } = start("later", links);
  const [ann, ben] = [page(1, { link: "a" }), page(2, { link: "b" })];
  pages.add(ann.ws);
  const ask = pages.askAfterAll();
  pages.add(ben.ws);
  ann.ws.data.link = "a newer one";
  (await runAsync(ask({} as Moment)))();
  expect(ben.closed).toEqual([]);
  expect(ann.closed.map(([code]) => code)).toEqual([1011]); // to come again, and not for good
});

test.each(ANSWERS)(
  "a page that can't be checked is closed to come back, and the rest are checked, asked %s",
  async (answers) => {
    const fails: Record<string, Error> = { a: new Error("no answer"), b: new FencedError() };
    const { pages, closeShutOut } = start(
      answers,
      {},
      {
        current({ data: { link } }) {
          if (fails[link]) throw fails[link];
          return 3;
        },
      },
    );
    const all = [page(1, { link: "a" }), page(2, { link: "b" }), page(3, { link: "c" })];
    for (const { ws } of all) pages.add(ws);
    await closeShutOut();
    expect(all.map((p) => p.closed[0]?.[0])).toEqual([1011, 1001, undefined]);
    expect(error.mock.lastCall).toEqual(["a page couldn't be checked:", "no answer"]);
  },
);

test("the pages that came by one way in are shut together, and not a guest's; and all may be closed", () => {
  const { pages } = start("at once", {});
  const [ann, guest] = [page(1, { link: "a" }), page("g", { link: "a", guest: true })];
  for (const { ws } of [ann, guest]) pages.add(ws);
  expect([pages.cameBy.some("a"), pages.cameBy.some("b")]).toEqual([true, false]);
  pages.cameBy.shut("a");
  expect([ann.closed, guest.closed]).toEqual([[[...SHUT]], []]);
  pages.closeAll();
  expect(guest.closed).toEqual([[1001, "Store lease lost: reconnect."]]);
});

test.each(ANSWERS)(
  "several who ask at once whose a page is, as its link is replaced, are all told, asked %s",
  async (answers) => {
    const links: Record<string, Who> = { "a new one": 1 };
    const { pages, closeShutOut } = start(answers, links);
    const ann = page(1, { link: "a", next: "a new one" });
    pages.add(ann.ws);
    const asked = [pages.whoIs(ann.ws), pages.whoIs(ann.ws), closeShutOut(), pages.whoIs(ann.ws)];
    expect(await Promise.all(asked)).toEqual([1, 1, undefined, 1]);
    expect(ann.closed).toEqual([]);
    delete links["a new one"];
    expect(await Promise.all([pages.whoIs(ann.ws), pages.whoIs(ann.ws)])).toEqual([null, null]);
  },
);

test("where other servers write, every page is asked after each time, as one may be shut out unheard of", async () => {
  const links: Record<string, Who> = { a: 1 };
  const { pages, closeShutOut } = start("later", links, { mayChange: () => false });
  const ann = page(1, { link: "a" });
  pages.add(ann.ws);
  await closeShutOut();
  expect(ann.closed).toEqual([]);
  delete links.a;
  await closeShutOut();
  expect(ann.closed).toEqual([[...SHUT]]);
});

test("where the store answers nothing more once it has failed for one page, that one alone is closed", async () => {
  const links: Record<string, Who> = { a: 1, b: 2, c: 3 };
  let asked: string[] = [];
  const { pages, closeShutOut } = start("later", links, {
    current: async (ws) => {
      asked.push(ws.data.link);
      return asked.includes("b") ? null : links[ws.data.link]!;
    },
  });
  let isGoneFirst = false;
  const at = {
    // as PostgreSQL ends a savepoint in which something failed
    async apart(work) {
      asked = [];
      if (isGoneFirst) throw new Error("no connection");
      await runAsync(work(at));
      if (asked.includes("b")) throw new Error("the transaction is aborted");
    },
  } as Moment;
  const [ann, ben, cat] = [page(1, { link: "a" }), page(2, { link: "b" }), page(3, { link: "c" })];
  for (const p of [ann, ben, cat]) pages.add(p.ws);
  await closeShutOut(at);
  expect([ann.closed, ben.closed, cat.closed]).toEqual([[], [[...SHUT]], []]);

  // one that can't be asked after at all comes back
  const alone = start("later", links);
  const dan = page(1, { link: "a" });
  alone.pages.add(dan.ws);
  isGoneFirst = true;
  await alone.closeShutOut(at);
  expect(dan.closed).toEqual([[...NOT_ASKED]]);
});
