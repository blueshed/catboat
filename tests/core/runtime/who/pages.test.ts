// The pages that are here, alone: who is present, and which pages are shut out as links and sessions end.
import { afterAll, expect, spyOn, test } from "bun:test";

import type { Who } from "catboat";
import { FencedError } from "catboat/snapshot";

import { pagesOn } from "../../../../src/runtime/who/pages.ts";
import { whoComesIn } from "../../../../src/runtime/who/who.ts";
import type { StoreHooks } from "../../../../src/store/store.ts";
import { ANSWERS, fake, page, provider } from "../fake.ts";

const SHUT = [4401, "That link opens nothing."] as const;
const error = spyOn(console, "error").mockImplementation(() => {});
afterAll(() => error.mockRestore());

/** A store whose links are `links`, and which keeps who is here in `here`. */
function start(answers: (typeof ANSWERS)[number], links: Record<string, Who>, more: Partial<StoreHooks> = {}) {
  const here: [Who, boolean][] = [];
  const says: Partial<StoreHooks> = {
    presence: true,
    who: (kept) => links[kept] ?? null,
    ownToken: (who) => Object.keys(links).find((l) => links[l] === who) ?? null,
    authTouched: () => true,
    read: (work) => work(undefined),
    present: (who, isHere) => void here.push([who, isHere]),
    ...more,
  };
  const on = fake(answers, says, { db: { run: () => {} } as never });
  const pages = pagesOn(on, { ...whoComesIn(on), shut: SHUT });
  return { on, pages, here };
}

test.each(ANSWERS)("someone is present from their first page to their last, kept %s", async (answers) => {
  const { pages, here } = start(answers, {});
  const [one, two] = [page("1").ws, page(1).ws];
  // a store in this process has nobody else to tell of it, so whoever asks is told to
  const toTell = [pages.came(one), pages.came(two), pages.left(one), pages.left(two), pages.left(two)];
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
    const { on, pages } = start(answers, links);
    const [ann, other, ben] = [page(1, { link: "a" }), page(1, { link: "a" }), page(2, { link: "b" })];
    for (const p of [ann, other, ben]) pages.came(p.ws);
    delete links.a;
    links["a new one"] = 1;
    await on.run(pages.check(undefined, ann.ws));
    expect([ann.closed, other.closed, ben.closed]).toEqual([[], [[...SHUT]], []]);
    expect(ann.ws.data.link).toBe("a new one");
  },
);

test("when one page goes, those whose link asked it to be there are checked again, and someone is said to have left", () => {
  const links: Record<string, Who> = { b: 2 };
  const { on, pages } = start("at once", links);
  const [ann, ben] = [page(1, { link: "a" }), page(2, { link: "b" })];
  for (const { ws } of [ann, ben]) pages.came(ws);
  // Ben's link opens while Ann is here; a socket says it has closed as it is closed
  const close = ann.ws.close.bind(ann.ws);
  ann.ws.close = (code, why) => {
    close(code, why);
    delete links.b;
    pages.left(ann.ws);
  };
  expect(on.run(pages.check())).toBe(true);
  expect(ben.closed).toEqual([[...SHUT]]);
  expect(on.run(pages.check())).toBe(false);
});

test("nothing is asked where a write reached no link, or no page is here", () => {
  let asked = 0;
  const authTouched = () => (asked++, false);
  const { on, pages } = start("at once", {}, { authTouched });
  expect(on.run(pages.check())).toBe(false);
  expect(asked).toBe(0);
  const ann = page(1, { link: "gone" });
  pages.came(ann.ws);
  expect(on.run(pages.check())).toBe(false);
  expect([asked, ann.closed]).toEqual([1, []]);
});

test.each(ANSWERS)(
  "a page that can't be checked is closed to come back, and the rest are checked, asked %s",
  async (answers) => {
    const fails: Record<string, Error> = { a: new Error("no answer"), b: new FencedError() };
    const { on, pages } = start(
      answers,
      { c: 3 },
      {
        who(kept) {
          if (fails[kept]) throw fails[kept];
          return kept === "c" ? 3 : null;
        },
      },
    );
    const all = [page(1, { link: "a" }), page(2, { link: "b" }), page(3, { link: "c" })];
    for (const { ws } of all) pages.came(ws);
    await on.run(pages.check());
    expect(all.map((p) => p.closed[0]?.[0])).toEqual([1011, 1001, undefined]);
    expect(error.mock.lastCall).toEqual(["a page couldn't be checked:", "no answer"]);
  },
);

test("a session ended closes its pages, whatever its provider does, and not a guest's; one nobody has asks nothing", async () => {
  const ended: string[] = [];
  const signs = provider(
    { s1: 1, s2: 2 },
    {
      out(session) {
        ended.push(session);
        if (session === "s1") throw new Error("s1 is bad");
      },
    },
  );
  const on = fake("at once", { presence: false });
  const pages = pagesOn(on, { ...whoComesIn(on, signs), provider: signs, shut: SHUT });
  const [ann, guest] = [page(1, { link: "s1" }), page("g", { link: "s1", guest: true })];
  for (const { ws } of [ann, guest]) pages.came(ws);
  await pages.endSession("s1");
  await pages.endSession("s2"); // with no page open
  await pages.endSession("nobody's");
  expect(ended).toEqual(["s1", "s2"]);
  expect([ann.closed, guest.closed]).toEqual([[[...SHUT]], []]);
  pages.closeAll();
  expect(guest.closed).toEqual([[1001, "Store lease lost: reconnect."]]);
});
