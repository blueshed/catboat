// Sign-in links, alone: whose a link is, of a request, a page and an agent, from a store that answers at once and one that
// answers later.
import { expect, test } from "bun:test";

import { byLinks } from "../../../../../src/features/people/links/links.ts";
import { ANSWERS, fake, page } from "../../../runtime/fake.ts";
import { links, request, says } from "../ways-in.ts";

const NOBODY = { some: () => false, shut() {} };

test.each(ANSWERS)("a link opens as whose it is, and an agent's only the door, answered %s", async (answers) => {
  const on = fake(answers, says);
  const { whoHas, current, renewed } = byLinks()(on);
  expect(await on.run(whoHas("ann"))).toBe(1);
  expect(await on.run(whoHas("ann's agent"))).toBeNull();
  expect(await on.run(whoHas("ann's agent", true))).toBe(1);
  expect(await on.run(whoHas(undefined))).toBeNull();
  expect(await on.run(current(page(1, { link: "sealed ann" }).ws))).toBe(1);
  expect(await on.run(current(page(1, { link: "sealed gone" }).ws))).toBeNull();
  expect(await on.run(renewed(1))).toBe("sealed ann");
});

test.each(ANSWERS)(
  "a guest page takes the link in its address, any other only the cookie, answered %s",
  async (answers) => {
    const on = fake(answers, says);
    const both = request("/?link=guest", { link: "ann" });
    const { visitor } = byLinks()(on);
    const guest = { me: "g", token: "guest", kept: "sealed guest", isGuest: false };
    expect(await on.run(visitor(both, true))).toEqual(guest);
    expect(await on.run(visitor(both, false))).toEqual({ me: 1, token: "ann", kept: "sealed ann", isGuest: false });
    expect((await on.run(byLinks(false)(on).visitor(both, true))).me).toBe(1);
  },
);

test("a person's own link signs their browser in, and the way out signs it out, asked by this site's page", async () => {
  const routes = byLinks()(fake("later", says)).routes(NOBODY);
  const into = (link: string) => {
    const req = Object.assign(request(`/in/${link}`), { params: { link } });
    return { req, answer: routes["/in/:link"](req as never) };
  };
  const ann = into("ann");
  expect((await ann.answer).headers.get("location")).toBe("/");
  expect(ann.req.cookies.get("link")).toBe("ann");
  const nobody = into("nobody");
  const no = await nobody.answer;
  expect([no.status, await no.text(), nobody.req.cookies.get("link")]).toEqual([401, "That link opens nothing.", null]);

  const out = async (more: object) => {
    const req = request("/out", { link: "ann" }, more);
    const { status } = await routes["/out"](req);
    return [status, req.cookies.get("link")];
  };
  expect(await out({ method: "GET" })).toEqual([405, "ann"]);
  expect(await out({ method: "POST", headers: { origin: "http://elsewhere", host: "localhost" } })).toEqual([
    403,
    "ann",
  ]);
  expect(await out({ method: "POST" })).toEqual([303, null]);
});

test("a store whose people have accounts, or that can't say whose a link is, doesn't start by links", () => {
  expect(() => byLinks()(fake("at once", { links: { ...links, hasAccountMode: true } }))).toThrow(
    "refusing to start in link mode",
  );
  expect(() => byLinks()(fake("at once", { links: { ...links, hasValidLink: false } }))).toThrow(
    `"link" does not have the columns`,
  );
});
