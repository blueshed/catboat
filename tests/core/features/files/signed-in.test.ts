// Files where people sign in with accounts: each is kept, and read, by whoever's session it is, asked each time.
import { expect, test } from "bun:test";
import { tmpdir } from "node:os";

import { catboat, type Who } from "catboat";
import { files, folder } from "catboat/files";

import { serve } from "../people/household.ts";
import { holding } from "./held.ts";

test("the provider is asked when keeping a file and each time it is read", async () => {
  const { s, db } = holding();
  const accepted = new Map<string, Who>([
    ["desk", 1],
    ["phone", 1],
  ]);
  const signed = catboat(db, undefined, { cookie: "session", who: (session) => accepted.get(session) ?? null });
  const { at } = serve(signed, files(signed, folder(tmpdir())));
  const visit = (session: string | null, path: string, more: RequestInit = {}) =>
    fetch(at + path, { headers: session ? { cookie: `session=${session}` } : {}, ...more });
  const put = { method: "PUT", body: "recipe" };
  expect((await visit("second", "/file/milk.txt", put)).status).toBe(401);
  const kept = await visit("desk", "/file/milk.txt", put);
  expect(kept.status).toBe(201);
  const file = await kept.text();
  await s.write(1, { doc: "list/1", kind: "an-item", fields: { text: "milk", file } });
  const path = `/file/${file}?doc=list/1`;
  expect(await (await visit("desk", path)).text()).toBe("recipe");
  accepted.delete("desk");
  expect((await visit("desk", path)).status).toBe(401);
  // what is in an address is no one's: a session there opens nothing, and a link there changes nothing
  accepted.set("desk", 1);
  expect((await visit(null, path + "&link=desk")).status).toBe(401);
  expect((await visit("phone", path + "&link=nobody")).status).toBe(200);
});
