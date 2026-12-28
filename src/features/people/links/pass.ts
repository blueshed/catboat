// A pass is a random word that stands in for a link in an address, for a few minutes. A link is never put in an address, where it
// could be copied or logged, so a page's frame, or an agent, is given a pass to read a file with, or a draft's code, or the copy of
// the store that an assembly is tried on.
//
// Passes are kept in memory here, as a store on SQLite has one server. PostgreSQL's are rows of the store
// (`src/features/people/links/postgres/pass.ts`).
import { randomBytes } from "node:crypto";

import type { Catboat } from "../../../runtime/loop.ts";
import { gone } from "../../../runtime/old-names.ts";
import type { Who } from "../../../store/store.ts";

/** What a pass opens: files, the code of an app's page, or the copy of the store that an assembly is tried on. */
type PassScope = "file" | "code" | "try";

type Given = {
  who: Who;
  /** Whether whoever was given the pass may still use it: their link still works, say. */
  holds: () => boolean | Promise<boolean>;
  until: number;
  scope: PassScope;
  /** The copy of the app that the pass is for, if it isn't for the app itself. */
  copy?: Catboat;
};
/** The passes of each app. They are gone when the server stops. */
const given = new WeakMap<Catboat, Map<string, Given>>();
const passesOf = (s: Catboat) => given.get(s) ?? given.set(s, new Map()).get(s)!;

/** Give somebody a pass. It works for some `minutes`, for as long as it `holds`. With a `copy`, it reads through the copy's docs. */
export function pass(
  s: Catboat,
  who: Who,
  holds: () => boolean | Promise<boolean>,
  minutes = 10,
  copy?: Catboat,
  scope: PassScope = "file",
) {
  const passes = passesOf(s);
  for (const [old, { until }] of passes) if (until < Date.now()) passes.delete(old);
  const word = randomBytes(16).toString("hex");
  const until = Date.now() + minutes * 60_000;
  passes.set(word, { who, holds, until, scope, copy });
  return { pass: word, until };
}

/** What a pass was given for, if it still works and opens one of these. */
export async function whosePass(s: Catboat, token: string, ...scopes: PassScope[]) {
  const found = passesOf(s).get(token);
  if (!found || found.until <= Date.now() || !scopes.includes(found.scope)) return undefined;
  return (await found.holds()) ? found : undefined;
}

/** @deprecated It is `whosePass`, which is awaited. This name throws where it is called, as code that didn't await the answer would
 * let everybody in. */
export const heldPass = gone("heldPass(…)", "whosePass(…)") as (s: Catboat, ...given: string[]) => never;
