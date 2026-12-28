// Turns: pieces of work done one at a time, in the order they were asked for.

export function turns() {
  let last: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  return {
    /** Do `work` once everything before it is done. If one piece fails, the next still runs. */
    inTurn: <T>(work: () => Promise<T>): Promise<T> => {
      waiting++;
      const mine = last.then(work).finally(() => waiting--);
      last = mine.catch(() => {});
      return mine;
    },
    /** Whether any work is being done, or is waiting. */
    isBusy: () => waiting > 0,
    /** Settles once nothing is being done or waiting, what was asked for meanwhile included. */
    done: async () => {
      while (waiting) await last;
    },
  };
}
