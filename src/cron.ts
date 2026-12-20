// A schedule said as cron says it, in five fields, minute hour day-of-the-month month day-of-the-week, in UTC: what a
// member's cron source waits for (`src/sources.ts`). A field is `*`, a number, a range `a-b`, a step `*/n` or `a-b/n`,
// or a list of these; a day of the week is 0 to 7, both 0 and 7 Sunday. Restrict both days and either may match, as
// cron has it. Anything else, or a number out of its field, is refused with why. After pips' `src/server/cron.ts`.

const FIELDS = [
  ["minute", 0, 59],
  ["hour", 0, 23],
  ["day of the month", 1, 31],
  ["month", 1, 12],
  ["day of the week", 0, 7],
] as const;

/** Each field's numbers, and whether the days were said as `*` (so only the other day field is asked). */
export type Schedule = { fields: Set<number>[]; anyDate: boolean; anyDay: boolean };

/** A schedule, or a refusal saying which field is wrong. */
export function schedule(said: string): Schedule {
  const parts = said.trim().split(/\s+/);
  if (parts.length !== 5) throw new Error(`a schedule is five fields (minute hour day month weekday): "${said}"`);
  const fields = parts.map((part, i) => {
    const [name, min, max] = FIELDS[i]!;
    return field(part, name, min, max);
  });
  if (fields[4]!.delete(7)) fields[4]!.add(0);
  return { fields, anyDate: parts[2] === "*", anyDay: parts[4] === "*" };
}

function field(part: string, name: string, min: number, max: number) {
  const numbers = new Set<number>();
  for (const one of part.split(",")) {
    const m = /^(\*|(\d+)(?:-(\d+))?)(?:\/(\d+))?$/.exec(one);
    if (!m) throw new Error(`the ${name} is a number, a range, * or a step: "${one}"`);
    const from = m[2] === undefined ? min : Number(m[2]);
    const to = m[3] !== undefined ? Number(m[3]) : m[2] === undefined || m[4] !== undefined ? max : from;
    const step = m[4] === undefined ? 1 : Number(m[4]);
    if (from < min || to > max || from > to || step < 1) throw new Error(`the ${name} is ${min} to ${max}: "${one}"`);
    for (let n = from; n <= to; n += step) numbers.add(n);
  }
  return numbers;
}

/** The first minute after `after` that the schedule says, in UTC; refused if none comes within five years. */
export function next({ fields: [minutes, hours, dates, months, days], anyDate, anyDay }: Schedule, after: Date) {
  const d = new Date(after);
  d.setUTCSeconds(0, 0);
  d.setUTCMinutes(d.getUTCMinutes() + 1);
  const until = after.getTime() + 5 * 366 * 86_400_000;
  // restrict both days and either may match; leave one as * and only the other is asked
  const day = (t: Date) =>
    anyDate
      ? days!.has(t.getUTCDay())
      : anyDay
        ? dates!.has(t.getUTCDate())
        : dates!.has(t.getUTCDate()) || days!.has(t.getUTCDay());
  while (d.getTime() < until) {
    if (!months!.has(d.getUTCMonth() + 1)) {
      d.setUTCMonth(d.getUTCMonth() + 1, 1);
      d.setUTCHours(0, 0, 0, 0);
    } else if (!day(d)) {
      d.setUTCDate(d.getUTCDate() + 1);
      d.setUTCHours(0, 0, 0, 0);
    } else if (!hours!.has(d.getUTCHours())) d.setUTCHours(d.getUTCHours() + 1, 0, 0, 0);
    else if (!minutes!.has(d.getUTCMinutes())) d.setUTCMinutes(d.getUTCMinutes() + 1, 0, 0);
    else return d;
  }
  throw new Error("the schedule never comes");
}
