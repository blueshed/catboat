// What a formula may call beside shinko's own language.
import type { HostFunction } from "./shinko/formula.ts";

/** `time(at)` is a time in milliseconds since 1970, so that a deadline or an age can be worked out. `json(value)` is a value
 * as JSON text, so that what a post asks can hold a cell. */
export const FUNCTIONS: Record<string, HostFunction> = {
  time: ([at]) => {
    const ms = typeof at === "string" ? readTime(at) : undefined;
    if (ms === undefined)
      throw new Error(
        `time reads an ISO time that says its zone, as 2026-12-21T09:00:00Z, or a day, not ${JSON.stringify(at)}`,
      );
    return ms;
  },
  json: ([value]) => (value === undefined ? undefined : JSON.stringify(value)),
};

/** An ISO time with its zone, or a day alone, which is a day in UTC: every server reads either the same. */
const ISO_TIME = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2}))?$/;

function readTime(at: string): number | undefined {
  if (!ISO_TIME.test(at)) return undefined;
  const ms = Date.parse(at);
  if (Number.isNaN(ms)) return undefined;
  // Date.parse reads a day that no calendar has (2026-02-31) as one in the next month: written back, it differs
  const written = new Date(ms + zoneOffset(at)).toISOString();
  return written.slice(0, 10) === at.slice(0, 10) ? ms : undefined;
}

/** How far ahead of UTC a time says it is, in milliseconds. */
function zoneOffset(at: string) {
  const zone = /([+-])(\d{2}):(\d{2})$/.exec(at);
  if (!zone) return 0;
  const minutes = Number(zone[2]) * 60 + Number(zone[3]);
  return (zone[1] === "-" ? -1 : 1) * minutes * 60_000;
}
