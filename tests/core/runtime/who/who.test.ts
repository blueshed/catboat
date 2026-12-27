// Who comes in, alone: whose a link or a session is, of a request, a page and an agent, from a store that answers at
// once and one that answers later.
import { afterEach, expect, spyOn, test } from "bun:test";

import type { BunRequest } from "bun";
import { FencedError } from "catboat/snapshot";

import { whoComesIn } from "../../../../src/runtime/who/who.ts";
import { ANSWERS, fake, page, provider } from "../fake.ts";

const LINKS: Record<string, string | number> = { ann: 1, "ann's agent": 1, guest: "g" };
/** A store sealing its links, where an agent's link opens only the door. */
const says = {
  seal: (link: string | null) => link && `sealed ${link}`,
  unseal: (kept: string | null) => kept?.replace("sealed ", "") ?? null,
  who: (kept: string, agent: boolean) =>
    kept.endsWith("agent") === agent ? (LINKS[kept.replace("sealed ", "")] ?? null) : null,
  guestWhose: (kept: string) => (kept === "sealed guest" ? "g" : null),
};
const request = (url: string, cookies: Record<string, string> = {}) =>
  Object.assign(new Request(`http://localhost${url}`), {
    cookies: new Map(Object.entries(cookies)),
  }) as unknown as BunRequest;

const error = spyOn(console, "error").mockImplementation(() => {});
afterEach(() => error.mockClear());

test.each(ANSWERS)("a link opens as whose it is, and an agent's only the door, answered %s", async (answers) => {
  const on = fake(answers, says);
  const { whoHas } = whoComesIn(on);
  expect(await on.run(whoHas("ann"))).toBe(1);
  expect(await on.run(whoHas("ann's agent"))).toBeNull();
  expect(await on.run(whoHas("ann's agent", true))).toBe(1);
  expect(await on.run(whoHas(undefined))).toBeNull();
});

test.each(ANSWERS)(
  "a guest page takes the link in its address, any other only the cookie, answered %s",
  async (answers) => {
    const on = fake(answers, says);
    const { visitor } = whoComesIn(on);
    const both = request("/?link=guest", { link: "ann" });
    expect(await on.run(visitor(both, true))).toEqual({
      me: "g",
      token: "guest",
      kept: "sealed guest",
      isGuest: false,
    });
    expect(await on.run(visitor(both, false))).toEqual({ me: 1, token: "ann", kept: "sealed ann", isGuest: false });
    const shut = whoComesIn(on, undefined, false);
    expect((await on.run(shut.visitor(both, true))).me).toBe(1);
  },
);

test.each(ANSWERS)(
  "where people sign in, a session says who, and a guest comes in by a link, answered %s",
  async (answers) => {
    const on = fake(answers, says);
    const { visitor, whoHas, current } = whoComesIn(on, provider({ s1: 1, any: "anyone" }));
    expect(await on.run(whoHas("s1"))).toBe(1);
    expect(await on.run(whoHas("any"))).toBeNull(); // nobody signs in as anyone
    expect(await on.run(whoHas("ann's agent", true))).toBe(1); // an agent has a link still
    const guest = await on.run(visitor(request("/?link=guest", { session: "s1" }), true));
    expect(guest).toEqual({ me: "g", token: "guest", kept: "sealed guest", isGuest: true });
    const own = await on.run(visitor(request("/?link=no", { session: "s1" }), true));
    expect(own).toEqual({ me: 1, token: "s1", kept: "sealed s1", isGuest: false });

    // a page is its own who's alone, and a guest's as long as guests may come in
    expect(await on.run(current(page(1, { link: "sealed s1" }).ws))).toBe(1);
    expect(await on.run(current(page(2, { link: "sealed s1" }).ws))).toBeNull();
    const guests = page("g", { link: "sealed guest", guest: true }).ws;
    expect(await on.run(current(guests))).toBe("g");
    expect(await on.run(whoComesIn(on, undefined, false).current(guests))).toBeNull();
  },
);

test("a provider that fails lets nobody in, and its words aren't logged; a store that is another's now says so", async () => {
  const on = fake("later", says);
  const failing = (e: Error) => whoComesIn(on, provider({}, { whoAsync: () => Promise.reject(e) }));
  expect(await on.run(failing(new Error("session s1 is bad")).whoHas("s1"))).toBeNull();
  expect(error.mock.calls).toEqual([["the browser sign-in provider failed"]]);
  expect(async () => on.run(failing(new FencedError()).whoHas("s1"))).toThrow(FencedError);
});

test("a session's use is noted, but not a guest's; what fails is logged, and a store that is another's closes the page", async () => {
  const used: string[] = [];
  let fails: Error | undefined;
  const signs = provider(
    { s1: 1 },
    {
      touch(session) {
        used.push(session);
        if (fails) throw fails;
      },
    },
  );
  const { touch } = whoComesIn(fake("at once", says), signs);
  const ann = page(1, { link: "sealed s1" });
  touch(page("g", { link: "sealed guest", guest: true }).ws);
  touch(ann.ws);
  fails = new Error("s1");
  touch(ann.ws);
  await Bun.sleep(0);
  expect(error.mock.calls).toEqual([["the browser sign-in provider failed"]]);
  fails = new FencedError();
  touch(ann.ws);
  await Bun.sleep(0);
  expect(used).toEqual(["s1", "s1", "s1"]);
  expect(ann.closed).toEqual([[1001, "Store lease lost: reconnect."]]);
});
