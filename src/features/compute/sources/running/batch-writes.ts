// Writes asked for at once, done in one commit.
import type { Database } from "bun:sqlite";

import type { Ground } from "./source-store.ts";

/** Work done in commits (`mutate`), all that is asked for at once in one, as each is an upload on a snapshot store. One
 * that is refused is refused alone: the rest are done again without it, so nothing hears of what it wrote. None is begun
 * once compute has stopped. */
export function together(mutate: Ground["mutate"], stopped: () => boolean) {
  type One = { work: (on: Database) => void } & Omit<PromiseWithResolvers<void>, "promise">;
  let asked: One[] = [];
  async function commit() {
    let now = asked;
    asked = [];
    while (now.length) {
      let doing: One | undefined;
      try {
        if (stopped()) throw new Error("compute has stopped");
        await mutate((on) => {
          for (doing of now) doing.work(on);
          doing = undefined;
        });
        for (const { resolve } of now) resolve();
        return;
      } catch (e) {
        const refused = doing ? [doing] : now;
        for (const { reject } of refused) reject(e);
        now = now.filter((one) => !refused.includes(one));
      }
    }
  }
  return (work: One["work"]) => {
    const { promise, resolve, reject } = Promise.withResolvers<void>();
    if (!asked.length) setTimeout(() => void commit());
    asked.push({ work, resolve, reject });
    return promise;
  };
}
