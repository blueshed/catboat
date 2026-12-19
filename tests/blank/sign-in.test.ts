// The blank page given a sign-in: where someone signs in is among its routes, and the first member's link
// (ROOT_TOKEN) is their invitation, which sends them to sign in.
import { afterAll, expect, test } from "bun:test";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";

import { folder } from "catboat/files";
import type { SignIn } from "catboat/sign-in";

import { blank } from "../../examples/blank/server.ts";

const dir = `${tmpdir()}/catboat-blank-sign-in-${process.pid}`;
const signIn: SignIn = { routes: () => ({ "/sign-in": () => new Response("signing in") }) };
const { db, server } = blank(`${dir}.sqlite`, { port: 0, root: "foo", store: folder(dir), signIn });

afterAll(async () => {
  await server.stop(true);
  db.close();
  rmSync(dir, { recursive: true, force: true });
  rmSync(`${dir}.sqlite`, { force: true });
});

test("blank takes a sign-in: the first member's link is their invitation, and sends them to sign in", async () => {
  const invited = await fetch(new URL("/in/foo", server.url), { redirect: "manual" });
  expect(invited.status).toBe(302);
  expect(invited.headers.get("location")).toBe("/sign-in");
  expect(await (await fetch(new URL("/sign-in", server.url))).text()).toBe("signing in");
});
