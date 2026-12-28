// The settings that an app takes from its process, where the app's own code gives none (`.env.example` says each).
import type { SignIn } from "../features/people/sign-in/sign-in.ts";

/** Whether this is somebody's own machine: anywhere that NODE_ENV isn't `production`. A page is then read from disk each time
 * it is asked for, and the first member's link has a default. */
export const dev = process.env.NODE_ENV !== "production";

/** The first member's link (ROOT_TOKEN), which is `foo` on your own machine. Anywhere else it must be given. */
export const ROOT = process.env.ROOT_TOKEN?.trim() || (dev ? "foo" : "");

/** What links are encrypted with in the store (LINK_KEY). Without it they are kept as they are. */
export const SECRET = process.env.LINK_KEY ?? "";

/** How people sign in with a browser (AUTH). Unset, or `links`, it is by each person's link. Otherwise it names a module, a
 * package or a file of the app's (`./auth.ts`), whose default export takes the settings and gives a sign-in
 * (`catboat/sign-in`), at once and not as a promise. One that can't be loaded stops the start: the app never falls back
 * to links. */
export function chosen(
  name = process.env.AUTH ?? "",
  settings: Record<string, string | undefined> = process.env,
): SignIn | undefined {
  if (name === "" || name === "links") return undefined;
  let made: unknown;
  try {
    const module = require(Bun.resolveSync(name, process.cwd())) as { default?: unknown };
    made = module.default;
  } catch (e) {
    throw new Error(`AUTH=${name} can't be loaded: ${(e as Error).message}`, { cause: e });
  }
  const signIn =
    typeof made === "function"
      ? (made as (settings: Record<string, string | undefined>) => SignIn | undefined)(settings)
      : undefined;
  if (typeof signIn?.routes !== "function")
    throw new Error(
      `AUTH=${name} makes no sign-in: its default export is a function of the settings that gives one at once`,
    );
  return signIn;
}
