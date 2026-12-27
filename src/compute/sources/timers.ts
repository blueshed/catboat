// The clock the sources run on.

/** What tells the time, and waits: the platform's, or a test's, which moves time itself. */
export type Timers = { now: () => Date; after: (ms: number, run: () => void) => () => void };
/** The longest a timer waits: setTimeout takes a signed 32-bit count, and runs a longer one at once. */
export const LONGEST = 2 ** 31 - 1;
export const TIMERS: Timers = {
  now: () => new Date(),
  // a longer wait (a schedule a month off) is waited in steps; and none keeps a process going whose server has stopped
  after: (ms, run) => {
    let t: ReturnType<typeof setTimeout>;
    const wait = (left: number) =>
      void (t = setTimeout(() => (left > LONGEST ? wait(left - LONGEST) : run()), Math.min(left, LONGEST))).unref();
    wait(ms);
    return () => clearTimeout(t);
  },
};
