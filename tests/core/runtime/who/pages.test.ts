// The pages that are here, alone: who is present, and which pages are shut out as links and sessions end.
import { afterAll, expect, spyOn, test } from "bun:test";

import type { Auth } from "../../../../src/runtime/who/auth.ts";
import { createPages } from "../../../../src/runtime/who/pages.ts";
import { NOTHING } from "../../../../src/store/invalidation.ts";
import { type StoreHooks, type Who } from "../../../../src/store/store.ts";
import { FencedError } from "../../../../src/store/write.ts";
import { ANSWERS, auth, fake, page } from "../fake.ts";

const SHUT = [4401, "That link opens nothing."] as const;
const error = spyOn(console, "error").mockImplementation(() => {});
afterAll(() => error.mockRestore());

/** What a page that goes leaves written. */
const PRESENT = { ...NOTHING, tables: ["catboat_present"] };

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
    read: (work) => work(undefined),
    present: async (who, isHere) => void here.push([who, isHere]),
    ...hooks,
  };
  const touched = { takeChanges: () => PRESENT };
  const on = fake(answers, says, { db: { run: () => {} }, touched } as never);
  const its = auth({
    current: (ws) => links[ws.data.link] ?? null,
    mayChange: () => true,
    shut: SHUT,
    ...more,
  });
  return { pages: createPages(on, its), here };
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
    const { pages } = start(answers, links);
    const [ann, other, ben] = [page(1, { link: "a" }), page(1, { link: "a" }), page(2, { link: "b" })];
    for (const p of [ann, other, ben]) pages.add(p.ws);
    delete links.a;
    links["a new one"] = 1;
    ann.ws.data.next = "a new one"; // its own write gave it that, as it was kept
    await pages.closeShutOut();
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

test("when one page goes, those whose link asked it to be there are checked again, and what their going wrote is answered", async () => {
  const links: Record<string, Who> = { b: 2 };
  const { pages } = start("at once", links);
  const [ann, ben] = [page(1, { link: "a" }), page(2, { link: "b" })];
  for (const { ws } of [ann, ben]) pages.add(ws);
  // Ben's link opens while Ann is here; a socket says it has closed as it is closed
  const close = ann.ws.close.bind(ann.ws);
  ann.ws.close = (code, why) => {
    close(code, why);
    delete links.b;
    pages.remove(ann.ws);
  };
  expect(await pages.closeShutOut()).toMatchObject(PRESENT);
  expect(ben.closed).toEqual([[...SHUT]]);
  expect(await pages.closeShutOut()).toEqual(NOTHING);
});

test("nothing is asked where a write changed nobody's way in, or no page is here", async () => {
  let asked = 0;
  const mayChange = () => (asked++, false);
  const { pages } = start("at once", {}, { mayChange });
  expect(await pages.closeShutOut()).toEqual(NOTHING);
  expect(asked).toBe(0);
  const ann = page(1, { link: "gone" });
  pages.add(ann.ws);
  expect(await pages.closeShutOut()).toEqual(NOTHING);
  expect([asked, ann.closed]).toEqual([1, []]);
});

test.each(ANSWERS)(
  "a page that can't be checked is closed to come back, and the rest are checked, asked %s",
  async (answers) => {
    const fails: Record<string, Error> = { a: new Error("no answer"), b: new FencedError() };
    const { pages } = start(
      answers,
      {},
      {
        async current({ data: { link } }) {
          if (fails[link]) throw fails[link];
          return await Promise.resolve(3);
        },
      },
    );
    const all = [page(1, { link: "a" }), page(2, { link: "b" }), page(3, { link: "c" })];
    for (const { ws } of all) pages.add(ws);
    await pages.closeShutOut();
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
    const { pages } = start(answers, links);
    const ann = page(1, { link: "a", next: "a new one" });
    pages.add(ann.ws);
    const asked = [pages.whoIs(ann.ws), pages.whoIs(ann.ws), pages.closeShutOut(), pages.whoIs(ann.ws)];
    expect(await Promise.all(asked)).toEqual([1, 1, NOTHING, 1]);
    expect(ann.closed).toEqual([]);
    delete links["a new one"];
    expect(await Promise.all([pages.whoIs(ann.ws), pages.whoIs(ann.ws)])).toEqual([null, null]);
  },
);

test("where other servers write, pages are asked after again only if what was read may hold a write not heard of", async () => {
  let [asks, readAt]: [number, string | undefined] = [0, "1"];
  const moments = {
    now: () => Promise.resolve("1"),
    isAllHeard: (before: string, after: string) => before === after,
  };
  const links: Record<string, Who> = { a: 1 };
  const current = (ws: { data: { link: string } }) => (asks++, links[ws.data.link] ?? null);
  const { pages } = start("later", links, { current }, { moments });
  const ann = page(1, { link: "a" });
  pages.add(ann.ws);
  const asked = async () => {
    asks = 0;
    await pages.closeShutOutSince(readAt);
    return asks;
  };
  expect(await asked()).toBe(1); // nobody was asked after before
  expect(await asked()).toBe(0);
  readAt = undefined;
  expect(await asked()).toBe(1);
  delete links.a;
  readAt = "2";
  await asked();
  expect(ann.closed).toEqual([[...SHUT]]);
});
