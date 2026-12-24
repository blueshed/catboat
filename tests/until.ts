// the machine's own, where a test stands in for `performance.now`
const clock = performance.now.bind(performance);

/** Wait until it is so, and give what was found. What comes a moment later is asked for again and again, never waited
 * for a set time, which is too short on a slow machine; what never comes is said by name, before the test's own limit. */
export async function until<T>(so: () => T | Promise<T>, what = String(so), ms = 15_000) {
  for (const end = clock() + ms; ; await Bun.sleep(5)) {
    const found = await so();
    if (found) return found as Exclude<T, null | undefined | false | 0 | "">;
    if (clock() > end) throw new Error(`never so: ${what}`);
  }
}

/** Wait until it is so, moving a test's own clock on (`move`) each time it isn't yet: what is to come due may not have
 * been set when the clock is first moved, and a clock moved once would leave it waiting for ever. */
export const untilMoved = <T>(move: () => void, so: () => T | Promise<T>, what = String(so)) =>
  until(async () => {
    const found = await so();
    if (!found) move();
    return found;
  }, what);
