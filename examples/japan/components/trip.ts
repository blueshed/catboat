// The trip's calendar: each planned stop (`<a-plan>`) of every deck, in a week or a month, and taken to another day or hour
// there. It opens at the trip's first day.
import type { CatboatDoc } from "catboat/doc";

import {
  addDays,
  addMonths,
  clock,
  dayOf,
  minutesOf,
  monday,
  monthLabel,
  timeAt,
  today,
  weekLabel,
} from "../../days.ts";
import "../../week-and-month.ts";
import type { Entry, Shown, WeekAndMonth } from "../../week-and-month.ts";
import { MODES, to } from "./format.ts";

/** Where a stop with no time is drawn. */
const NINE = "09:00";

function entry(stop: HTMLElement): Entry {
  const { day = "", start, mins, name = "", deck, deck_name, mode = "see", done } = stop.dataset;
  const at = minutesOf(start ?? NINE);
  return {
    key: stop.getAttribute("key")!,
    title: name,
    more: deck_name,
    href: to(`deck/${deck}`),
    hue: MODES[mode]!.color,
    starts: timeAt(day, at),
    ends: timeAt(day, Math.min(1440, at + Number(mins))),
    untimed: !start,
    editable: true,
    done: done === "1",
  };
}

const long = ({ starts, ends }: { starts: string; ends: string }) => minutesOf(ends) - minutesOf(starts);

/** `section` holds its head and its `<week-and-month>`; `list` is the doc its stops are in, while it is open there. */
export function trip(section: HTMLElement, list: CatboatDoc) {
  const days = section.querySelector<WeekAndMonth>("week-and-month")!;
  const tabs = [...section.querySelectorAll<HTMLButtonElement>("[data-mode]")];
  let mode: Shown["mode"] = "week";
  /** The trip's first day, as it was when it was asked for: a stop taken to another day moves no week. */
  let first = "";
  /** The day looked at, once it is another. */
  let at = "";

  const draw = () => {
    if (list.getAttribute("doc") !== "calendar") return;
    const stops = [...list.querySelectorAll<HTMLElement>("a-plan[data-day]")];
    // before they have come, or with none, it is today that is looked at
    first ||= stops.map((stop) => stop.dataset.day!).sort()[0] ?? "";
    const day = at || first || today();
    const from = at ? monday(at) : day;
    section.querySelector("h1")!.textContent = mode === "week" ? weekLabel(from) : monthLabel(day);
    for (const tab of tabs) tab.setAttribute("aria-pressed", String(tab.dataset.mode === mode));
    days.show({ mode, at: day, from, entries: stops.map(entry) });
  };
  // once for all that comes of a change
  new MutationObserver(draw).observe(list, { attributeFilter: ["rev"] });

  const look = (day: string, as = mode) => {
    at = day;
    mode = as;
    draw();
  };
  const step = (by: number) => {
    const day = at || first || today();
    look(mode === "week" ? addDays(day, 7 * by) : addMonths(day, by));
  };
  for (const tab of tabs) tab.addEventListener("click", () => look(at, tab.dataset.mode as Shown["mode"]));
  section.querySelector(".prev")!.addEventListener("click", () => step(-1));
  section.querySelector(".next")!.addEventListener("click", () => step(1));
  section.querySelector(".jump")!.addEventListener("click", () => {
    first = "";
    look("");
  });

  days.asks = {
    open: (day) => look(day, "week"),
    // what is changed of it, and no more: one with no time has none still, where only its day is
    move: (stop, starts, ends) =>
      list.write(
        "a-plan",
        stop.key,
        {
          ...(dayOf(starts) !== dayOf(stop.starts) && { day: dayOf(starts) }),
          ...(minutesOf(starts) !== minutesOf(stop.starts) && { start: clock(minutesOf(starts)) }),
          ...(long({ starts, ends }) !== long(stop) && { mins: long({ starts, ends }) }),
        },
        days,
      ),
  };
}
