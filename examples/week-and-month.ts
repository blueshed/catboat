// `<week-and-month>`: a week, hour by hour, or a month, and what is in it, as Japan and Calendar show theirs. The page says
// what to show (`show`), and is asked where something is put down in it, or pressed (`asks`). An event is dragged to another
// day or hour, and made longer by its foot in a week, or by its end in a month. How it looks is week-and-month.css.
import { define, template } from "catboat/thing";

import { addDays, clock, dayLabel, dayOf, daysBetween, minutesOf, monday, month, timeAt, today, week } from "./days.ts";
import { type Dragged, Dragging } from "./dragging.ts";

/** The hours a week shows, and more where an event is earlier or later. */
const FIRST_HOUR = 7;
const LAST_HOUR = 22;
/** How tall a minute is, in px: an hour is 84, as the lines of week-and-month.css are. */
const TALL = 1.4;

type Times = {
  starts: string;
  ends: string;
  /** It has no time: it is drawn where its times say, and no time is said. */
  untimed?: boolean;
};
export type Entry = Times & {
  key: string;
  title: string;
  /** What its link opens. */
  href: string;
  hue: string;
  /** Whether it may be moved, and made longer. */
  editable: boolean;
  done?: boolean;
  /** More of it, said where a mouse rests on it. */
  more?: string;
};
export type Shown = {
  mode: "week" | "month";
  /** The day looked at: a month is the one it is in, and a week too wide for the page opens there. */
  at: string;
  /** A week's first day: its Monday, where it isn't said. */
  from?: string;
  entries: Entry[];
};
export type Asks = {
  /** One is put down, or made longer: it is from `starts` to `ends`. Answers as a doc's `write` does, and where that is
   * why not, it is drawn where it was. */
  move: (entry: Entry, starts: string, ends: string) => Promise<string>;
  /** A day's number is pressed, in a month. */
  open: (day: string) => void;
  /** An empty hour of a week is pressed, or an empty day of a month: an hour there, or that day's from nine. */
  press?: (starts: string, ends: string) => void;
};

const between = (least: number, n: number, most: number) => Math.max(least, Math.min(most, n));
/** `mins` moved by `by`, to a quarter of an hour; as it was, until it is moved by one. */
export const quarter = (mins: number, by: number) =>
  Math.round(by / 15) === 0 ? mins : Math.round((mins + by) / 15) * 15;

/** Taken to `day`, and up or down by `by` minutes: as long as it was, and all of it on that day. */
export function taken({ starts, ends }: Times, day: string, by = 0) {
  const long = minutesOf(ends) - minutesOf(starts);
  const at = between(0, quarter(minutesOf(starts), by), 1440 - long);
  return { starts: timeAt(day, at), ends: timeAt(day, at + long) };
}
/** Both its days moved by `n`, and its times as they were. */
export const daysOn = ({ starts, ends }: Times, n: number) => ({
  starts: addDays(dayOf(starts), n) + starts.slice(10),
  ends: addDays(dayOf(ends), n) + ends.slice(10),
});
/** Its end moved by `by` minutes, on its own day: a quarter of an hour is the least it is. */
export function longer({ starts, ends }: Times, by: number) {
  const least = minutesOf(starts) + 15;
  return { starts, ends: timeAt(dayOf(starts), between(least, quarter(Math.max(least, minutesOf(ends)), by), 1440)) };
}
/** Its end on another day, at the same time; or, where that is before it starts, an hour after it does. */
export function until({ starts, ends }: Times, day: string) {
  const first = dayOf(starts);
  const end = (day < first ? first : day) + ends.slice(10);
  return { starts, ends: end < starts ? timeAt(first, Math.min(1440, minutesOf(starts) + 60)) : end };
}

const overDays = ({ starts, ends }: Times) => dayOf(ends) > dayOf(starts);
const times = ({ starts, ends, untimed }: Times) => (untimed ? "" : `${starts.slice(11)}–${ends.slice(11)}`);

/** The first lane free from `from`, now taken until `to`. */
function lane(lanes: number[], from: number, to: number) {
  const free = lanes.findIndex((end) => end <= from);
  const at = free < 0 ? lanes.length : free;
  lanes[at] = to;
  return at;
}

/** A day's events, those at the same time side by side: each with its lane, and the `lanes` there are where it is. */
export function sideBySide(entries: Entry[]) {
  let lanes: number[] = [];
  return entries
    .toSorted((a, b) => a.starts.localeCompare(b.starts) || b.ends.localeCompare(a.ends))
    .map((entry) => {
      const from = minutesOf(entry.starts);
      const to = Math.max(from + 15, minutesOf(entry.ends));
      if (from >= Math.max(...lanes)) lanes = [];
      return { entry, lane: lane(lanes, from, to), lanes };
    });
}

/** The bars of a row of seven days, those of many days above the rest: from which column to which, whether it began before
 * the row or goes on after it, and its lane. */
export function bars(days: string[], entries: Entry[]) {
  const [first, last] = [days[0]!, days[6]!];
  const lanes: number[] = [];
  return entries
    .filter(({ starts, ends }) => dayOf(starts) <= last && dayOf(ends) >= first)
    .map((entry) => {
      const [from, to] = [daysBetween(first, dayOf(entry.starts)), daysBetween(first, dayOf(entry.ends))];
      return { entry, from: Math.max(from, 0), to: Math.min(to, 6), before: from < 0, after: to > 6 };
    })
    .sort(
      (a, b) =>
        Number(overDays(b.entry)) - Number(overDays(a.entry)) ||
        a.from - b.from ||
        b.to - a.to ||
        a.entry.starts.localeCompare(b.entry.starts),
    )
    .map((bar) => ({ ...bar, lane: lane(lanes, bar.from, bar.to + 1) }));
}

/** An element that is a part of the calendar, and what is in it. */
function part<K extends keyof HTMLElementTagNameMap>(tag: K, name: string, ...holds: (Node | string)[]) {
  const el = document.createElement(tag);
  el.setAttribute("part", name);
  el.append(...holds);
  return el;
}
const onDay = <T extends HTMLElement>(el: T, day: string) => {
  el.dataset.day = day;
  return el;
};
const number = (day: string) => String(Number(day.slice(8)));
const isToday = (day: string) => (day === today() ? " today" : "");

const display = template(
  // an event too narrow for its time says its name alone: where it stands says when
  `<style>[part~="event"]{container-type:size}` +
    `@container (max-width:4.75rem){[part~="ev-time"]{display:none}[part~="event-link"]{padding:0.2rem 0 0.2rem 0.2rem!important}[part~="ev-name"]{display:block!important;font-size:0.68rem!important;line-height:1.1}}</style>` +
    `<div part="live" aria-live="polite"></div><div part="days"></div>`,
);

export class WeekAndMonth extends HTMLElement {
  asks?: Asks;
  readonly #root = this.attachShadow({ mode: "open" });
  readonly #dragging = new Dragging(this.#root, () => this.draw());
  readonly #days: HTMLElement;
  #shown?: Shown;
  /** The day the week was last opened at. */
  #opened = "";

  constructor() {
    super();
    this.#root.append(display.content.cloneNode(true));
    this.#days = this.#root.querySelector(`[part="days"]`)!;
  }
  disconnectedCallback() {
    this.#dragging.stop();
  }

  /** Show this, once nothing is in hand. */
  show(shown: Shown) {
    this.#shown = shown;
    this.draw();
  }

  /** Draw what it shows, afresh. What had the focus has it still: the same part of the same event. */
  draw() {
    if (!this.#shown || this.#dragging.waits()) return;
    const { mode } = this.#shown;
    const had = this.#root.activeElement;
    const key = had?.closest<HTMLElement>("[data-key]")?.dataset.key;
    const its = `[part="${had?.getAttribute("part")}"]`;
    this.#days.setAttribute("part", `days ${mode}`);
    if (mode === "month") this.#month(this.#shown);
    else this.#week(this.#shown);
    if (key) this.#root.querySelector<HTMLElement>(`[data-key="${key}"] ${its}`)?.focus();
  }

  /** A month: each week a row of days, with its events as bars over them. */
  #month({ at, entries }: Shown) {
    const weeks = month(at);
    const cell = (day: string) => {
      const num = part("button", `m-num${isToday(day)}`, number(day));
      num.type = "button";
      num.addEventListener("click", () => this.asks?.open(day));
      const out = day.slice(0, 7) === at.slice(0, 7) ? "" : " out";
      const cell = onDay(part("div", `m-cell${out}`, num), day);
      cell.addEventListener("click", (e) => e.target === cell && this.#press(day, 9 * 60));
      return cell;
    };
    this.#days.replaceChildren(
      part("div", "month-head", ...weeks[0]!.map((day) => part("span", "m-dow", dayLabel(day).slice(0, 3)))),
      part(
        "div",
        "weeks",
        ...weeks.map((days) =>
          part("div", "week-row", part("div", "week-bg", ...days.map(cell)), this.#bars("week-bars", days, entries)),
        ),
      ),
    );
    this.#opened = "";
  }

  /** A week: what runs over days in a strip of its own beneath their names, and the rest by the hour. */
  #week({ at, from = monday(at), entries }: Shown) {
    const days = week(from);
    const long = entries.filter(overDays);
    const timed = entries.filter((e) => !overDays(e) && days.includes(dayOf(e.starts)));
    const first = Math.min(FIRST_HOUR, ...timed.map((e) => Math.floor(minutesOf(e.starts) / 60)));
    const last = Math.max(LAST_HOUR, ...timed.map((e) => Math.ceil(minutesOf(e.ends) / 60)));

    const head = days.map((day) =>
      part(
        "div",
        "day-head",
        part("span", "dow", dayLabel(day).slice(0, 3)),
        part("strong", `dom${isToday(day)}`, number(day)),
      ),
    );
    const strip = part(
      "div",
      "allday-row",
      part("span", "allday-label"),
      part(
        "div",
        "allday-grid",
        part("div", "allday-bg", ...days.map((day) => onDay(part("div", "allday-day"), day))),
        this.#bars("allday-bars", days, long),
      ),
    );
    const rail = part("div", "rail");
    for (let hour = first; hour < last; hour++) {
      const says = part("span", "hour", clock(hour * 60));
      says.style.top = `${(hour - first) * 60 * TALL}px`;
      rail.append(says);
    }
    const columns = days.map((day) => {
      const its = timed.filter((e) => dayOf(e.starts) === day);
      const column = onDay(part("div", "col", ...sideBySide(its).map((spot) => this.#block(spot, first))), day);
      column.addEventListener("click", (e) => {
        if (e.target !== column) return;
        const down = (e.clientY - column.getBoundingClientRect().top) / TALL;
        this.#press(day, Math.min(23 * 60, first * 60 + Math.floor(down / 30) * 30));
      });
      return column;
    });
    const body = part("div", "week-body", rail, ...columns);
    body.style.height = `${(last - first) * 60 * TALL}px`;
    this.#days.replaceChildren(
      part("div", "week-head", part("span", "corner"), ...head),
      ...(long.length ? [strip] : []),
      body,
    );

    if (this.#opened === at) return;
    this.#opened = at;
    this.#days.scrollLeft = (columns[days.indexOf(at)]?.offsetLeft ?? 0) - rail.offsetWidth;
  }

  /** An event of a day, where its hours are. */
  #block({ entry, lane, lanes }: ReturnType<typeof sideBySide>[number], first: number) {
    const mins = minutesOf(entry.ends) - minutesOf(entry.starts);
    const block = this.#box("event", entry, "hour", first, [
      `event-link${mins < 30 ? " short-link" : ""}`,
      part("span", "ev-time", entry.untimed ? "" : entry.starts.slice(11)),
      part("span", `ev-name${mins < 45 && lanes.length === 1 ? " single" : ""}`, entry.title),
    ]);
    if (entry.editable) block.append(this.#handle("resize", block, entry, "foot", first));
    place(block, entry, first);
    block.style.left = `${(lane / lanes.length) * 100}%`;
    block.style.width = `calc(${100 / lanes.length}% - 3px)`;
    return block;
  }

  /** Events as bars over a row of days. */
  #bars(name: string, days: string[], entries: Entry[]) {
    const drawn = bars(days, entries).map(({ entry, from, to, before, after, lane }) => {
      const bar = this.#box(`m-pill${before ? " cont-left" : ""}${after ? " cont-right" : ""}`, entry, "day", 0, [
        name === "allday-bars" ? "pill-link stays" : "pill-link",
        part("span", "pill-time", entry.untimed || overDays(entry) ? "" : `${entry.starts.slice(11)} `),
        entry.title,
      ]);
      if (entry.editable && !after && !this.hasAttribute("one-day"))
        bar.append(this.#handle("resize-end", bar, entry, "end"));
      bar.style.gridColumn = `${from + 1} / ${to + 2}`;
      bar.style.gridRow = String(lane + 1);
      return bar;
    });
    return part("div", name, ...drawn);
  }

  /** An event's box: a link with what it says, beside which its handle goes. */
  #box(name: string, entry: Entry, by: Dragged["by"], first: number, [link, ...says]: [string, ...(Node | string)[]]) {
    const { key, title, href, hue, editable, done, more = "" } = entry;
    const a = part("a", link, ...says);
    a.href = href;
    const box = part("div", `${name}${editable ? " editable" : ""}${done ? " done" : ""}`, a);
    box.dataset.key = key;
    box.style.setProperty("--hue", hue);
    box.title = [overDays(entry) ? "" : times(entry), title, more].filter(Boolean).join(" · ");
    if (editable) box.addEventListener("pointerdown", (e) => this.#drag(e, box, entry, by, first));
    return box;
  }

  /** What makes an event longer, or shorter: dragged, or with the arrow keys. */
  #handle(name: string, box: HTMLElement, entry: Entry, by: "foot" | "end", first = 0) {
    const handle = part("button", name);
    handle.type = "button";
    const [less, more] = by === "foot" ? ["ArrowUp", "ArrowDown"] : ["ArrowLeft", "ArrowRight"];
    handle.setAttribute(
      "aria-label",
      `When ${entry.title} ends (use the ${by === "foot" ? "up and down" : "left and right"} arrow keys)`,
    );
    handle.addEventListener("pointerdown", (e) => this.#drag(e, box, entry, by, first));
    handle.addEventListener("keydown", (e) => {
      if (e.key !== less && e.key !== more) return;
      e.preventDefault();
      const on = e.key === more ? 1 : -1;
      this.#put(entry, by === "foot" ? longer(entry, 15 * on) : until(entry, addDays(dayOf(entry.ends), on)), by);
    });
    return handle;
  }

  #drag(e: PointerEvent, box: HTMLElement, entry: Entry, by: Dragged["by"], first: number) {
    const day = this.#dragging.dayAt(e.clientX, e.clientY) ?? dayOf(entry.starts);
    const says = box.querySelector(`[part="ev-time"]`);
    let to: Times = entry;
    this.#dragging.start(e, {
      el: box,
      by,
      day,
      over: (now, down) => {
        if (by === "day") to = daysOn(entry, daysBetween(day, now));
        else if (by === "end") to = until(entry, now);
        else {
          to = by === "foot" ? longer(entry, down / TALL) : taken(entry, now, down / TALL);
          place(box, to, first);
          says!.textContent = times(told(entry, to));
        }
      },
      put: () => this.#put(entry, to, by),
    });
  }

  /** Put down: answers whether it is somewhere else, and then the page is asked. */
  #put(entry: Entry, to: Times, by: Dragged["by"]) {
    const { starts, ends } = to;
    if (starts === entry.starts && ends === entry.ends) return false;
    const { title } = entry;
    this.#dragging.say(
      by === "foot"
        ? `${title} is ${times(to)}`
        : by === "end"
          ? `${title} ends on ${dayLabel(dayOf(ends))}`
          : `${title} is on ${dayLabel(dayOf(starts))}${told(entry, to).untimed ? "" : ` at ${starts.slice(11)}`}`,
    );
    void this.asks?.move(entry, starts, ends).then((no) => no && this.draw());
    return true;
  }

  #press(day: string, mins: number) {
    this.asks?.press?.(timeAt(day, mins), timeAt(day, mins + 60));
  }
}

/** Where an event is in its day, and how tall. */
const place = (box: HTMLElement, { starts, ends }: Times, first: number) => {
  box.style.top = `${Math.round((minutesOf(starts) - first * 60) * TALL)}px`;
  box.style.height = `${Math.max(19, Math.round((minutesOf(ends) - minutesOf(starts)) * TALL) - 2)}px`;
};
/** Where `entry` is now: with no time still, if it had none and its hour is as it was. */
const told = ({ starts, untimed }: Times, to: Times) => ({
  ...to,
  untimed: untimed && to.starts.slice(11) === starts.slice(11),
});

define("week-and-month", WeekAndMonth);
