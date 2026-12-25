// The blank page given a sign-in: where someone signs in is among its routes, and the first member's link
// (ROOT_TOKEN) is their invitation, which sends them to sign in.
import { expect, test } from "bun:test";

import type { SignIn } from "catboat/sign-in";

import { started } from "./started.ts";

const signIn: SignIn = { routes: () => ({ "/sign-in": () => new Response("signing in") }) };
const { at } = started("sign-in", { signIn });

test("blank takes a sign-in: the first member's link is their invitation, and sends them to sign in", async () => {
  const invited = await fetch(`${at}/in/foo`, { redirect: "manual" });
  expect(invited.status).toBe(302);
  expect(invited.headers.get("location")).toBe("/sign-in");
  expect(await (await fetch(`${at}/sign-in`)).text()).toBe("signing in");
});
