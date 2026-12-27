// A pass: words in an address, in place of a link, by which a page's frame or an agent reads a file, a draft's code, or the
// copy of the store an assembly is tried on, for a few minutes. Kept in memory, as a store on SQLite is one server's
// (`src/features/people/links/postgres/pass.ts` keeps PostgreSQL's in the store).
import { randomBytes } from "node:crypto";

import type { Catboat } from "../../../runtime/loop.ts";
import { gone } from "../../../runtime/old-names.ts";
import type { Who } from "../../../store/store.ts";

/** What a pass opens: files, the code of an app's page, or the copy of the store an assembly is tried on. */
type PassScope = "file" | "code" | "try";

/** A pass given: who it is for, whether what gave it holds still (`holds`), when it ends, what it opens, and the copy
 * of the app it is for, if it is a copy's. */
type Given = { who: Who; holds: () => boolean | Promise<boolean>; until: number; scope: PassScope; copy?: Catboat };
/** The passes given, for each app. Kept here and nowhere else: a start forgets them. */
const given = new WeakMap<Catboat, Map<string, Given>>();
const passes = (s: Catboat) => given.get(s) ?? given.set(s, new Map()).get(s)!;

/** A pass: words that say who asks for a file or module, put in an address in place of a link (a link is never put in
 * another address), good while what gave it `holds`, for a while (minutes). Answers it, and when it ends. A copy's
 * reads through the copy's docs, and keeps nothing. */
export function pass(
  s: Catboat,
  who: Who,
  holds: () => boolean | Promise<boolean>,
  minutes = 10,
  copy?: Catboat,
  scope: PassScope = "file",
) {
  const all = passes(s);
  for (const [p, { until }] of all) if (until < Date.now()) all.delete(p);
  const p = randomBytes(16).toString("hex");
  const until = Date.now() + minutes * 60_000;
  all.set(p, { who, holds, until, scope, copy });
  return { pass: p, until };
}

/** What a pass was given for, while it is good, if it opens one of these. */
export async function whosePass(s: Catboat, token: string, ...scopes: PassScope[]) {
  const held = passes(s).get(token);
  return held && held.until > Date.now() && scopes.includes(held.scope) && (await held.holds()) ? held : undefined;
}

/** @deprecated `whosePass`, awaited: it asks before something is given, so the old name fails where it is called. */
export const heldPass = gone("heldPass(…)", "whosePass(…)") as (s: Catboat, ...given: string[]) => never;

/** Where a pass keeps a file and reads one: `NAME` is the file's name, and `DOC` the doc that holds it. */
export const addresses = (at: string, { pass, until }: { pass: string; until: number }) => ({
  keep: `${at}/file/NAME?pass=${pass}`,
  read: `${at}/file/NAME?doc=DOC&pass=${pass}`,
  until: new Date(until).toISOString(),
});

/** For the door (`mcp(s, words, paths(s))`): where an agent keeps a file and reads one, by a pass good for a while
 * (ten minutes) while the agent's link opens the door. */
export const paths =
  (s: Catboat, minutes = 10) =>
  (me: Who, at: string, link: string) =>
    addresses(
      at,
      pass(s, me, async () => (await s.whoHas(link, true)) === me, minutes),
    );
