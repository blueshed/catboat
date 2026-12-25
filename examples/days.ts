// Days and times as Japan and Calendar keep them: a day is `2027-01-15`, and a time `2027-01-15T09:00`, as the clock on the
// wall there says it, in no zone. Both are words, and sort as they come. The end of a day is its `24:00`.

const DAY = 86_400_000;
const dated = (day: string) => new Date(`${day}T00:00Z`);
const said = (date: Date) => date.toISOString().slice(0, 10);

/** Today, where the page is. */
export const today = () => new Date().toLocaleDateString("sv");
/** The day a time is on. */
export const dayOf = (time: string) => time.slice(0, 10);
export const addDays = (day: string, n: number) => said(new Date(dated(day).getTime() + n * DAY));
export const daysBetween = (from: string, to: string) => (dated(to).getTime() - dated(from).getTime()) / DAY;
/** Which day of the week it is: 0 is Monday, and 6 Sunday. */
export const weekday = (day: string) => (dated(day).getUTCDay() + 6) % 7;
export const monday = (day: string) => addDays(day, -weekday(day));

/** Seven days, from `first`. */
export const week = (first: string) => Array.from({ length: 7 }, (_, n) => addDays(first, n));

/** The month `day` is in, as whole weeks, each from a Monday. */
export function month(day: string) {
  const first = `${day.slice(0, 7)}-01`;
  const weeks: string[][] = [];
  for (let at = monday(first); at.slice(0, 7) <= day.slice(0, 7); at = addDays(at, 7)) weeks.push(week(at));
  return weeks;
}

/** A month on from `day`, or back (`by` -1): the middle of that one, as every month has a 15th. */
export function addMonths(day: string, by: number) {
  const date = dated(`${day.slice(0, 7)}-15`);
  date.setUTCMonth(date.getUTCMonth() + by);
  return said(date);
}

/** How many minutes into its day a time is: `2027-01-15T09:00`, or `09:00` alone. */
export const minutesOf = (time: string) => Number(time.slice(-5, -3)) * 60 + Number(time.slice(-2));
/** So many minutes into a day, as a clock says it. */
export const clock = (mins: number) =>
  `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
/** The time so many minutes into a day. */
export const timeAt = (day: string, mins: number) => `${day}T${clock(mins)}`;

const label = (how: Intl.DateTimeFormatOptions) => {
  const format = new Intl.DateTimeFormat("en-GB", { ...how, timeZone: "UTC" });
  return (day: string) => format.format(dated(day)).replace(",", "");
};
/** `Fri 15 Jan` */
export const dayLabel = label({ weekday: "short", day: "numeric", month: "short" });
/** `15 January 2027` is `January 2027`. */
export const monthLabel = label({ month: "long", year: "numeric" });
/** `15 Jan` */
export const dateLabel = label({ day: "numeric", month: "short" });
/** The week from `first`: `11 – 17 Jan 2027`, or `28 Dec – 3 Jan 2027`. */
export function weekLabel(first: string) {
  const last = addDays(first, 6);
  const from = first.slice(0, 7) === last.slice(0, 7) ? String(Number(first.slice(8))) : dateLabel(first);
  return `${from} – ${dateLabel(last)} ${last.slice(0, 4)}`;
}
