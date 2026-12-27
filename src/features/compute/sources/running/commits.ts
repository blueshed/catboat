// Each commit on the store, heard for the members' sources: what they read is looked at again after it, and a doc kept from
// before is forgotten where it changed.
import { isStoreGone } from "../../../../store/fenced.ts";
import { logged } from "../../../../store/store.ts";
import { settle } from "../../cells/settle.ts";
import type { Ground, Read } from "./ground.ts";

export type Commits = ReturnType<typeof commitsOn>;

/** Hear the commits on `ground` from now; one that finds the store gone calls `stop`. */
export function commitsOn(
  ground: Ground,
  { mutate, stopped, stop }: { mutate: Ground["mutate"]; stopped: () => boolean; stop: () => void },
) {
  const { db } = ground;
  /** What looks again after each commit; those that come together are looked at once. */
  const hearing = new Set<() => void>();
  /** What must see every commit, as each is made (a bag's `from`). */
  const seeing = new Set<() => void>();
  let soon: ReturnType<typeof setTimeout> | undefined;
  /** What the members' doc sources last read, by member and doc, until a commit writes a table its view reads. */
  const read = new Map<string, Read>();
  /** How many commits have been heard: what was asked for before one may be from before it. */
  let commits = 0;
  const unwatch = ground.watch((tables) => {
    commits++;
    // one stopped as a commit is told may hear it still
    if (stopped()) return;
    for (const [key, { reads }] of read)
      if (tables.includes("*") || tables.some((t) => reads!.has(t))) read.delete(key);
    try {
      // a cell changed by the app's own SQL (`store.mutate`) is marked, and no write has worked it out
      if (db().query(`select 1 from catboat_cell_dirty limit 1`).get())
        mutate((on) => settle(on, true)).catch((e: unknown) => {
          if (!isStoreGone(e)) logged("working out what the app's SQL changed failed:", e);
        });
      for (const see of [...seeing]) see();
    } catch (e) {
      if (!isStoreGone(e)) throw e;
      return stop();
    }
    soon ??= setTimeout(() => {
      soon = undefined;
      try {
        for (const hear of [...hearing]) hear();
      } catch (e) {
        if (isStoreGone(e)) return stop();
        logged("looking at the members' sources failed, to be tried again after the next write:", e);
      }
    });
  });

  /** A doc as an agent of a member's reads it, so no link reaches a cell. */
  async function docOf(member: number, doc: string) {
    const key = `${member} ${doc}`;
    const kept = read.get(key);
    if (kept) return kept;
    const at = commits;
    const now = await ground.read(`compute/${member}`, doc);
    if (now.reads && at === commits) read.set(key, now);
    return now;
  }

  return {
    docOf,
    /** Look again after each commit, or after those that come together. */
    heard: (hear: () => void) => (hearing.add(hear), () => void hearing.delete(hear)),
    /** See every commit, as each is made. */
    tap: (see: () => void) => (seeing.add(see), () => void seeing.delete(see)),
    end() {
      clearTimeout(soon);
      unwatch();
      hearing.clear();
    },
  };
}
