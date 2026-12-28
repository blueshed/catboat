// Tells the members' sources of each commit on the store, and keeps the docs they read until a commit changes them.
import { isStoreGone, logged } from "../../../../store/write.ts";
import { settle } from "../../cells/recalculate.ts";
import type { Ground, Read } from "./source-store.ts";

export type Commits = ReturnType<typeof followCommits>;
type Compute = { mutate: Ground["mutate"]; isStopped: () => boolean; stop: () => void };

/** Follow the commits on `ground` from now. Where a commit finds that the store has gone, compute is stopped. */
export function followCommits(ground: Ground, { mutate, isStopped, stop }: Compute) {
  const { db } = ground;
  const eachCommit = new Set<() => void>();
  const afterCommits = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const docs = docCache(ground);

  const unwatch = ground.watch((tables) => {
    docs.forgetChanged(tables);
    // one that is stopped while a commit is being told may still hear of it
    if (isStopped()) return;
    try {
      workOutUnsettled();
      for (const see of [...eachCommit]) see();
    } catch (e) {
      if (!isStoreGone(e)) throw e;
      return stop();
    }
    timer ??= setTimeout(tellTogether);
  });

  /** A cell that the app's own SQL changed (`store.mutate`) is marked, and no member's write has worked it out. */
  function workOutUnsettled() {
    if (!db().query(`select 1 from catboat_cell_dirty limit 1`).get()) return;
    mutate((on) => settle(on, true)).catch((e: unknown) => {
      if (!isStoreGone(e)) logged("working out what the app's SQL changed failed:", e);
    });
  }

  function tellTogether() {
    timer = undefined;
    try {
      for (const hear of [...afterCommits]) hear();
    } catch (e) {
      if (isStoreGone(e)) return stop();
      logged("looking at the members' sources failed, to be tried again after the next write:", e);
    }
  }

  return {
    readDoc: docs.read,
    /** Hear that something was committed: once for commits that come together. */
    onChange: (hear: () => void) => listen(afterCommits, hear),
    /** Hear each commit, as it is made. */
    onEachCommit: (see: () => void) => listen(eachCommit, see),
    stop() {
      clearTimeout(timer);
      unwatch();
      afterCommits.clear();
    },
  };
}

function listen(listeners: Set<() => void>, listener: () => void) {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

/** What the members' doc sources last read, by member and doc, kept until a commit writes a table that its view reads. */
function docCache(ground: Ground) {
  const kept = new Map<string, Read>();
  let commits = 0;
  return {
    forgetChanged(tables: string[]) {
      commits++;
      for (const [key, { reads }] of kept)
        if (tables.includes("*") || tables.some((table) => reads!.has(table))) kept.delete(key);
    },
    /** A doc as an agent of the member's reads it, so that nothing an agent may not see, such as a link, reaches a cell. */
    read: async (member: number, doc: string) => {
      const key = `${member} ${doc}`;
      const known = kept.get(key);
      if (known) return known;
      const before = commits;
      const read = await ground.read(`compute/${member}`, doc);
      // what was read may be from before a commit that has come since
      if (read.reads && before === commits) kept.set(key, read);
      return read;
    },
  };
}
