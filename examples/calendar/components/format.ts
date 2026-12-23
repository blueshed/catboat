// Date arithmetic and label formatting for the Calendar example (UTC calendar days, no timezone drift).
/** Today where the page is, as the store says a day: `2027-01-15`. */
export const today = () => new Date().toLocaleDateString("sv");

export const COLOURS: Record<string, string> = {
  "1": "Terracotta",
  "2": "Violet",
  "3": "Teal",
  "4": "Rose",
  "5": "Blue",
  "6": "Amber",
};

const pad = (n: number) => String(n).padStart(2, "0");

export function parseDay(day: string): Date {
  const [y = 2027, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

export const isoDay = (dt: Date) => `${dt.getUTCFullYear()}-${pad(dt.getUTCMonth() + 1)}-${pad(dt.getUTCDate())}`;

export const addDays = (day: string, delta: number) => isoDay(new Date(parseDay(day).getTime() + delta * 86_400_000));

export const diffDays = (fromDay: string, toDay: string) =>
  Math.round((parseDay(toDay).getTime() - parseDay(fromDay).getTime()) / 86_400_000);

export const isMultiDay = (starts: string, ends: string) => ends.slice(0, 10) > starts.slice(0, 10);

/** Shift an ISO `YYYY-MM-DD` anchor backward or forward by one month, week, or agenda jump. */
export function shiftAnchor(anchor: string, mode: string, dir: -1 | 1): string {
  const dt = parseDay(anchor);
  if (mode === "month") return isoDay(new Date(Date.UTC(dt.getUTCFullYear(), dt.getUTCMonth() + dir, 15)));
  return isoDay(new Date(dt.getTime() + dir * 7 * 86_400_000));
}

/** ISO day strings covering a Monday-first month grid (35 or 42 cells) for `rangeStart`. */
export function monthCells(rangeStart: string): { day: string; inMonth: boolean }[] {
  const start = parseDay(rangeStart.slice(0, 10));
  const year = start.getUTCFullYear();
  const month = start.getUTCMonth();
  const lead = (start.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const count = Math.ceil((lead + daysInMonth) / 7) * 7;
  const first = new Date(Date.UTC(year, month, 1 - lead));
  return Array.from({ length: count }, (_, i) => {
    const dt = new Date(first.getTime() + i * 86_400_000);
    return { day: isoDay(dt), inMonth: dt.getUTCMonth() === month };
  });
}

/** Seven ISO day strings starting Monday for a week view's `rangeStart`. */
export function weekDays(rangeStart: string): string[] {
  const start = parseDay(rangeStart.slice(0, 10));
  return Array.from({ length: 7 }, (_, i) => isoDay(new Date(start.getTime() + i * 86_400_000)));
}

const MONTH_FMT = new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" });
const DAY_FMT = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });

const SHORT_FMT = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });

export function rangeLabel(mode: string, anchor: string, rangeStart: string): string {
  if (mode === "month") return MONTH_FMT.format(parseDay(`${anchor.slice(0, 7)}-01`));
  if (mode === "week") {
    const days = weekDays(rangeStart);
    const from = SHORT_FMT.format(parseDay(days[0]!));
    const to = SHORT_FMT.format(parseDay(days[6]!));
    const sameMonth = days[0]!.slice(0, 7) === days[6]!.slice(0, 7);
    return `${sameMonth ? parseInt(from) : from} – ${to} ${days[6]!.slice(0, 4)}`;
  }
  return `From ${SHORT_FMT.format(parseDay(anchor))} ${anchor.slice(0, 4)}`;
}

export const shortDay = (day: string) => DAY_FMT.format(parseDay(day));

export const dayAndTime = (iso: string) => `${shortDay(iso.slice(0, 10))}, ${iso.slice(11)}`;

export const hourLabel = (hour: number) => `${pad(hour)}:00`;

/** Convert `YYYY-MM-DDTHH:MM` into minutes since midnight (`0..1439`). */
export function toMinutes(iso: string): number {
  const [hh = 0, mm = 0] = iso.slice(11, 16).split(":").map(Number);
  return hh * 60 + mm;
}

/** Format a day and minute offset as `YYYY-MM-DDTHH:MM`, clamped to `00:00..23:59`. */
export function fromMinutes(day: string, mins: number): string {
  const clamped = Math.max(0, Math.min(1439, Math.round(mins)));
  return `${day}T${pad(Math.floor(clamped / 60))}:${pad(clamped % 60)}`;
}

/** Snap minutes to the nearest 15-minute slot. */
export const snap15 = (mins: number) => Math.round(mins / 15) * 15;

/** Move an event to `targetDay` (and optional `startMins`), preserving its duration within the day. */
export function shiftEvent(starts: string, ends: string, targetDay: string, startMins = toMinutes(starts)) {
  const sameDay = starts.slice(0, 10) === ends.slice(0, 10);
  const duration = Math.max(15, sameDay ? toMinutes(ends) - toMinutes(starts) : 60);
  const clampedStart = Math.max(0, Math.min(1439 - duration, startMins));
  return { starts: fromMinutes(targetDay, clampedStart), ends: fromMinutes(targetDay, clampedStart + duration) };
}

/** Shift both ends of an event by whole calendar days, keeping its start and end times intact. */
export function shiftEventByDays(starts: string, ends: string, deltaDays: number) {
  return {
    starts: `${addDays(starts.slice(0, 10), deltaDays)}T${starts.slice(11, 16)}`,
    ends: `${addDays(ends.slice(0, 10), deltaDays)}T${ends.slice(11, 16)}`,
  };
}

/** Resize an event's end day while keeping `starts` fixed (and keeping `ends >= starts` when shrunk to day 1). */
export function resizeEventEndDay(starts: string, ends: string, targetDay: string) {
  const startDay = starts.slice(0, 10);
  const nextDay = targetDay < startDay ? startDay : targetDay;
  if (nextDay === startDay && toMinutes(ends) < toMinutes(starts)) {
    return { starts, ends: fromMinutes(startDay, Math.min(1439, toMinutes(starts) + 60)) };
  }
  return { starts, ends: `${nextDay}T${ends.slice(11, 16)}` };
}

export type WeekSpan = {
  el: Element;
  startCol: number;
  endCol: number;
  contLeft: boolean;
  contRight: boolean;
  lane: number;
};

/** Pack events overlapping a 7-day Monday-first row into horizontal spanning lanes (multi-day bars first). */
export function packWeekSpans(weekStart: string, els: Element[]): WeekSpan[] {
  const weekEnd = addDays(weekStart, 6);
  const spans: WeekSpan[] = [];
  for (const el of els) {
    const sDay = (el.getAttribute("data-starts") ?? "").slice(0, 10);
    const eDay = (el.getAttribute("data-ends") ?? sDay).slice(0, 10);
    if (!sDay || eDay < weekStart || sDay > weekEnd) continue;
    const clampedStart = sDay < weekStart ? weekStart : sDay;
    const clampedEnd = eDay > weekEnd ? weekEnd : eDay;
    spans.push({
      el,
      startCol: diffDays(weekStart, clampedStart) + 1,
      endCol: diffDays(weekStart, clampedEnd) + 1,
      contLeft: sDay < weekStart,
      contRight: eDay > weekEnd,
      lane: 0,
    });
  }
  spans.sort((a, b) => {
    const aMulti = a.contLeft || a.contRight || a.endCol > a.startCol ? 0 : 1;
    const bMulti = b.contLeft || b.contRight || b.endCol > b.startCol ? 0 : 1;
    if (aMulti !== bMulti) return aMulti - bMulti;
    if (a.startCol !== b.startCol) return a.startCol - b.startCol;
    if (a.endCol !== b.endCol) return b.endCol - a.endCol;
    return (a.el.getAttribute("data-starts") ?? "").localeCompare(b.el.getAttribute("data-starts") ?? "");
  });
  const laneEnds: number[] = [];
  for (const span of spans) {
    let lane = laneEnds.findIndex((end) => end < span.startCol);
    if (lane === -1) lane = laneEnds.length;
    laneEnds[lane] = span.endCol;
    span.lane = lane;
  }
  return spans;
}

/** Resize an event's end time on its start day (minimum 15 minutes, clamped to `23:59`). */
export function resizeEventEnd(starts: string, endMins: number) {
  const startMins = toMinutes(starts);
  const clampedEnd = Math.max(startMins + 15, Math.min(1439, endMins));
  return { starts, ends: fromMinutes(starts.slice(0, 10), clampedEnd) };
}

export type PlacedEvent = {
  el: Element;
  start: number;
  end: number;
  col: number;
  cols: number;
};

/** Assign greedy non-overlapping side-by-side columns to timed events sharing one day. */
export function packDay(els: Element[]): PlacedEvent[] {
  const sorted = els
    .map((el) => {
      const s = el.getAttribute("data-starts") ?? "";
      const e = el.getAttribute("data-ends") ?? s;
      const start = toMinutes(s);
      const end = Math.max(start + 15, s.slice(0, 10) === e.slice(0, 10) ? toMinutes(e) : 1439);
      return { el, start, end, col: 0, cols: 1 };
    })
    .sort((a, b) => a.start - b.start || b.end - a.end);

  let cluster: PlacedEvent[] = [];
  let colEnds: number[] = [];
  let clusterEnd = -1;
  const flush = () => {
    const cols = Math.max(1, colEnds.length);
    for (const item of cluster) item.cols = cols;
    cluster = [];
    colEnds = [];
  };
  for (const item of sorted) {
    if (cluster.length && item.start >= clusterEnd) flush();
    let col = colEnds.findIndex((end) => end <= item.start);
    if (col === -1) col = colEnds.length;
    colEnds[col] = item.end;
    item.col = col;
    cluster.push(item);
    clusterEnd = Math.max(clusterEnd, item.end);
  }
  if (cluster.length) flush();
  return sorted;
}
