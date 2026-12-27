// Turns: work done one piece after another, in the order it was asked for.

export function turns() {
  let last: Promise<unknown> = Promise.resolve();
  let waiting = 0;
  return {
    /** Do `work` once all before it is done. One that fails doesn't stop the next. */
    inTurn: <T>(work: () => Promise<T>): Promise<T> => {
      waiting++;
      const mine = last.then(work).finally(() => waiting--);
      last = mine.catch(() => {});
      return mine;
    },
    /** Whether anything is being done, or waits its turn. */
    isBusy: () => waiting > 0,
    /** Once all that was asked for is done. */
    done: () => last,
  };
}
