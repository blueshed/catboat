// The clock that sources run on.

/** What tells the time, and waits: the platform's, or a test's, which moves time itself. `after` gives what cancels it. */
export type Timers = { now: () => Date; after: (ms: number, run: () => void) => () => void };

/** The longest wait that setTimeout keeps, as it holds a signed 32-bit count: a longer one runs at once. */
export const LONGEST_TIMEOUT = 2 ** 31 - 1;

export const TIMERS: Timers = {
  now: () => new Date(),
  // a longer wait, as for a schedule a month away, is made of several
  after: (ms, run) => {
    let timer: ReturnType<typeof setTimeout>;
    const wait = (left: number) => {
      const next = () => (left > LONGEST_TIMEOUT ? wait(left - LONGEST_TIMEOUT) : run());
      timer = setTimeout(next, Math.min(left, LONGEST_TIMEOUT));
      timer.unref(); // no wait keeps a process alive once its server has stopped
    };
    wait(ms);
    return () => clearTimeout(timer);
  },
};
