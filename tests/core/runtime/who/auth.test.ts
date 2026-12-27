// The auth the loop has unless it is given another: everyone comes in, as one `who`.
import { expect, test } from "bun:test";

import { everyone } from "../../../../src/runtime/who/auth.ts";
import { ANSWERS, fake, page } from "../fake.ts";

test.each(ANSWERS)(
  "everyone is let through as one who, and the store is asked nothing, answered %s",
  async (answers) => {
    const on = fake(answers, {});
    const auth = everyone("ann")(on);
    const { ws } = page("ann");
    expect(await on.run(auth.visitor({} as never, true))).toEqual({ me: "ann", token: "", kept: "", isGuest: false });
    expect(await on.run(auth.current(ws))).toBe("ann");
    expect(await on.run(auth.whoHas("any link", true))).toBe("ann");
    expect(await on.run(auth.renewed("ann"))).toBeNull();
    expect(auth.mayChange({ whole: true, blind: false, tables: [] })).toBe(false);
    expect([auth.loaded(""), auth.wrote(ws)]).toEqual([undefined, undefined]);
  },
);

test("the ways in and out lead to the page, as there is nobody to be", async () => {
  const routes = everyone()(fake("at once", {})).routes({ some: () => false, shut() {} });
  for (const path of ["/in/:link", "/out"] as const) {
    const { status, headers } = await routes[path]({} as never);
    expect([status, headers.get("location")]).toEqual([303, "/"]);
  }
});
