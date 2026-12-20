// Copied from blueshed/shinko src/allow.ts at 915f4fd (v0.13.0 and after), its imports given .ts for catboat's bundler; keep in step by hand
/**
 * Allow: what a connection may do, as a policy for serve(person, send, { allow }).
 *
 * A person served to a page is the person: it may do anything the person may. A
 * person served to an agent, or a script, or a guest, is not to be trusted with
 * all of that, and a policy says how much. It has four parts, and each is
 * optional (left out, it is no limit):
 *
 *   verbs   the verbs it may use: get, set, def, rm, ls, watch, share, unshare
 *           (unwatch is always allowed: it only stops what a watch started)
 *   read    where it may read (get, ls, watch, and what a formula it defines reads)
 *   write   where it may change (set, def and rm; and share and unshare, unless
 *           it has a list of its own)
 *   share   where it may share and unshare: so a connection can show and hide a
 *           sheet it may not edit, and not share what it may edit
 *
 * Where is a list of paths, written as a person writes them: ~/sheet, /bob/sheet,
 * or / for everywhere. A path allows itself and what is inside it, by name and
 * not by text (~/work is not ~/workings), and ~/x and /alice/x are one place for
 * alice. A * is any one name, so /*\/sheet is everyone's sheet, and a pattern in
 * a request (/*\/sheet/B1) is only allowed where every place it means is.
 *
 * A formula is a read: defining one that reads where the connection may not read
 * would be a way round the limit (define it, then read what it says), so it is
 * refused. What a formula that was already there reads is its owner's business:
 * they put it where the connection may look.
 *
 * A policy can be a function, read for each request, so what is allowed can be
 * given and taken back while the connection is open. Taking it back reaches a
 * watch that was started before: it is asked again when it has something to say,
 * and if it may no longer be told, it is ended, and the connection is told why
 * (serve() in wire.ts).
 */
import * as core from "./core.ts";
import { refs } from "./formula.ts";
import type { Request } from "./wire.ts";

const VERBS = ["get", "set", "def", "rm", "ls", "watch", "share", "unshare"] as const;
export type Verb = (typeof VERBS)[number];

export type Allow = {
  /** The verbs it may use. */
  verbs?: readonly Verb[];
  /** Where it may read. */
  read?: readonly string[];
  /** Where it may change (and where it may share, if it has no `share`). */
  write?: readonly string[];
  /** Where it may share and unshare. */
  share?: readonly string[];
};

const READS = new Set<string>(["get", "ls", "watch"]);
const SHARES = new Set<string>(["share", "unshare"]);

/** A policy that has been checked: its verbs, and where it may read and write, as tokens of pointers. */
type Rules = { verbs?: Set<string>; read?: string[][]; write?: string[][]; share?: string[][] };

/** Check a policy is one (a mistake in it is refused now, not silently allowed), and resolve its paths for this person. */
function compile(me: string, policy: Allow): Rules {
  if (policy === null || typeof policy !== "object") throw new Error("a policy is an object: { verbs, read, write }");
  for (const key of Object.keys(policy))
    if (!["verbs", "read", "write", "share"].includes(key))
      throw new Error(`${key} is not part of a policy (verbs, read, write, share)`);
  const { verbs, read, write, share } = policy;
  if (verbs !== undefined) {
    if (!Array.isArray(verbs)) throw new Error("verbs is a list of verbs");
    for (const verb of verbs)
      if (!(VERBS as readonly unknown[]).includes(verb))
        throw new Error(`${String(verb)} is not a verb (${VERBS.join(", ")})`);
  }
  const where = (name: string, paths: readonly string[] | undefined) => {
    if (paths === undefined) return undefined;
    if (!Array.isArray(paths)) throw new Error(`${name} is a list of paths`);
    return paths.map((path) => core.parse(core.pointerFor(me, path)));
  };
  return {
    verbs: verbs && new Set<string>(verbs),
    read: where("read", read),
    write: where("write", write),
    share: where("share", share),
  };
}

/** Is `at` one of these places, or inside one? A * in a place is any one name. */
const inside = (places: string[][], at: string[]) =>
  places.some((place) => place.length <= at.length && place.every((token, i) => token === at[i] || token === "*"));

/** Why the request may not run under these rules, if it may not. */
function check(me: string, { verbs, read, write, share }: Rules, { verb, args }: Request): string | undefined {
  if (verb === "unwatch") return;
  if (verbs && !verbs.has(verb)) return `${verb} is not one of the things this connection may do`;
  const path = args[0];
  if (typeof path !== "string") return "a path is text";
  let at: string[];
  try {
    at = core.parse(core.pointerFor(me, path));
  } catch (error) {
    return (error as Error).message; // core.pointerFor says what is wrong with it
  }
  if (READS.has(verb)) {
    if (read && !inside(read, at)) return `${path} is outside what this connection may read`;
    return;
  }
  if (SHARES.has(verb) && share) {
    if (!inside(share, at)) return `${path} is outside what this connection may share`;
  } else if (write && !inside(write, at)) return `${path} is outside what this connection may change`;
  if (verb === "def" && read) {
    const formula = args[1];
    if (typeof formula !== "string") return "a formula is text";
    const out = core.pointerFor(me, path);
    for (const { ref } of refs(formula, true)) {
      const pointer = /^[~/]/.test(ref) ? core.pointerFor(me, ref) : core.resolve(ref, out); // ./ and ../ are from where the formula is
      if (!inside(read, core.parse(pointer)))
        return `that formula reads ${ref}, which is outside what this connection may read`;
    }
  }
}

/**
 * A policy for serve: `serve(person, send, { allow: allowing(person, policy) })`.
 * A policy that is written down is checked now. One given as a function is
 * checked each time it is read, and a request is refused if it isn't a policy.
 */
export function allowing(
  who: { name: string },
  policy: Allow | (() => Allow),
): (request: Request) => string | undefined {
  const fixed = typeof policy === "function" ? undefined : compile(who.name, policy);
  return (request) => check(who.name, fixed ?? compile(who.name, (policy as () => Allow)()), request);
}
