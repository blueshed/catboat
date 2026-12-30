// Puts the writes that are asked for at once in one commit, as each commit is an upload on a snapshot store.
import type { Database } from "bun:sqlite";

import type { Ground } from "../cells/source-store.ts";

type Write = { work: (on: Database) => void; resolve: () => void; reject: (why: unknown) => void };

/** Gives what does a piece of work in the next commit (`mutate`), along with all else asked for by then. Work that throws is
 * refused alone: the rest is done again without it, so nobody hears of what it wrote. Once compute has stopped, all is
 * refused. */
export function batchWrites(mutate: Ground["mutate"], isStopped: () => boolean) {
  let asked: Write[] = [];

  async function commit() {
    let writes = asked;
    asked = [];
    while (writes.length) {
      const refusal = await tryTogether(writes);
      if (!refusal) return writes.forEach(({ resolve }) => resolve());
      const { refused, why } = refusal;
      for (const { reject } of refused) reject(why);
      writes = writes.filter((write) => !refused.includes(write));
    }
  }

  /** Do all these writes in one commit. Where it fails, gives those to refuse: the one that threw, or, where the commit
   * itself failed, all of them. */
  async function tryTogether(writes: Write[]): Promise<{ refused: Write[]; why: unknown } | undefined> {
    let current: Write | undefined;
    try {
      if (isStopped()) throw new Error("compute has stopped");
      await mutate((on) => {
        for (current of writes) current.work(on);
        current = undefined;
      });
      return undefined;
    } catch (why) {
      return { refused: current ? [current] : writes, why };
    }
  }

  return (work: Write["work"]) => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    if (!asked.length) setTimeout(() => void commit());
    asked.push({ work, resolve, reject });
    return promise;
  };
}
