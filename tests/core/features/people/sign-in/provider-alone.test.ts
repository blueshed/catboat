// Sessions of a provider's, alone: whose a session is, of a request, a page and an agent, from a store that answers at once
// and one that answers later; and what a provider that fails does.
import { afterEach, expect, spyOn, test } from "bun:test";

import type { Provider } from "catboat";
import { FencedError } from "catboat/snapshot";

import { byProvider } from "../../../../../src/features/people/sign-in/provider.ts";
import { ANSWERS, fake, page } from "../../../runtime/fake.ts";
import { provider, request, says } from "../ways-in.ts";

const error = spyOn(console, "error").mockImplementation(() => {});
afterEach(() => error.mockClear());

test.each(ANSWERS)("a session says who, and a guest and an agent come by a link, answered %s", async (answers) => {
  const on = fake(answers, says);
  const signs = provider({ s1: 1, any: "anyone" });
  const { visitor, whoHas, current, renewed } = byProvider(signs)(on);
  expect(await on.run(whoHas("s1"))).toBe(1);
  expect(await on.run(whoHas(""))).toBeNull();
  expect(await on.run(whoHas(null))).toBeNull();
  expect(await on.run(whoHas("any"))).toBeNull(); // nobody signs in as anyone
  expect(await on.run(whoHas("ann's agent", true))).toBe(1); // an agent has a link still
  expect(await on.run(renewed(1))).toBeNull();
  const guest = await on.run(visitor(request("/?link=guest", { session: "s1" }), true));
  expect(guest).toEqual({ me: "g", token: "guest", kept: "sealed guest", isGuest: true });
  const own = await on.run(visitor(request("/?link=no", { session: "s1" }), true));
  expect(own).toEqual({ me: 1, token: "s1", kept: "sealed s1", isGuest: false });

  // a page is its own who's alone, and a guest's as long as guests may come in
  expect(await on.run(current(page(1, { link: "sealed s1" }).ws))).toBe(1);
  expect(await on.run(current(page(2, { link: "sealed s1" }).ws))).toBeNull();
  const guests = page("g", { link: "sealed guest", guest: true }).ws;
  expect(await on.run(current(guests))).toBe("g");
  expect(await on.run(byProvider(signs, false)(on).current(guests))).toBeNull();
});

test("a provider that fails lets nobody in, and its words aren't logged; a store that is another's now says so", async () => {
  const on = fake("later", says);
  const failing = (e: Error) => byProvider(provider({}, { whoAsync: () => Promise.reject(e) }))(on);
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
  const { wrote } = byProvider(signs)(fake("at once", says));
  const ann = page(1, { link: "sealed s1" });
  wrote(page("g", { link: "sealed guest", guest: true }).ws);
  wrote(ann.ws);
  fails = new Error("s1");
  wrote(ann.ws);
  await Bun.sleep(0);
  expect(error.mock.calls).toEqual([["the browser sign-in provider failed"]]);
  fails = new FencedError();
  wrote(ann.ws);
  await Bun.sleep(0);
  expect(used).toEqual(["s1", "s1", "s1"]);
  expect(ann.closed).toEqual([[1001, "Store lease lost: reconnect."]]);
});

test("a session ended shuts its pages, whatever its provider does; one nobody has asks nothing", async () => {
  const ended: string[] = [];
  const out: Provider["out"] = (session) => {
    ended.push(session);
    if (session === "s1") throw new Error("s1 is bad");
  };
  const shut: string[] = [];
  const open = new Set(["sealed s1"]);
  const routes = byProvider(provider({ s1: 1, s2: 2 }, { out }))(fake("later", says)).routes({
    some: (kept) => open.has(kept),
    shut: (kept) => void shut.push(kept),
  });
  const leave = async (session: string) => {
    const req = request("/out", { session }, { method: "POST" });
    const { status } = await routes["/out"](req);
    return [status, req.cookies.get("session")];
  };
  for (const session of ["s1", "s2", "nobody's"]) expect(await leave(session)).toEqual([303, null]);
  expect(ended).toEqual(["s1", "s2"]);
  expect(shut).toEqual(["sealed s1", "sealed s2"]);
});
