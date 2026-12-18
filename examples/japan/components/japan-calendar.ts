// Zero-dependency spatial calendar (FullCalendar-style Week time-grid & Month day-grid) for `<catboat-doc>`:
// observes `<a-plan>` elements live and places every scheduled stop in its day column & time slot.
import { define, template } from "catboat/thing";

import { minutesOf, MODES, to } from "./format.ts";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];
const START_HOUR = 7;
const END_HOUR = 22;
const PX_PER_MIN = 1.4;

type Entry = {
  deck: string;
  deckName: string;
  name: string;
  mode: string;
  day: string;
  start: string;
  end: string;
  mins: number;
  done: boolean;
};

/** ISO date ("YYYY-MM-DD") shifted by `delta` days, UTC-safe. */
function shift(iso: string, delta: number) {
  const d = new Date(`${iso}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

/** ISO date of the Monday of the week containing `iso`. */
function mondayOf(iso: string) {
  const d = new Date(`${iso}T12:00:00Z`);
  const dow = (d.getUTCDay() + 6) % 7; // Mon=0 .. Sun=6
  d.setUTCDate(d.getUTCDate() - dow);
  return d.toISOString().slice(0, 10);
}

const display = template(
  `<style>[hidden]{display:none!important}</style>` +
    `<div part="bar">` +
    `<div part="nav"><button type="button" part="prev" aria-label="Previous">‹</button>` +
    `<button type="button" part="jump">Trip</button>` +
    `<button type="button" part="next" aria-label="Next">›</button>` +
    `<span part="heading"></span></div>` +
    `<div part="modes" role="tablist" aria-label="Calendar view">` +
    `<button type="button" role="tab" part="tab active" data-mode="week" aria-selected="true">Week</button>` +
    `<button type="button" role="tab" part="tab" data-mode="month" aria-selected="false">Month</button></div>` +
    `</div>` +
    `<div part="week"></div>` +
    `<div part="month" hidden></div>`,
);

export class JapanCalendar extends HTMLElement {
  readonly #root = this.attachShadow({ mode: "open" });
  #observer?: MutationObserver;
  #target?: Element;
  #mode: "week" | "month" = "week";
  #anchor?: string;

  constructor() {
    super();
    this.#root.append(display.content.cloneNode(true));
    this.#$("prev").addEventListener("click", () => this.#move(-1));
    this.#$("next").addEventListener("click", () => this.#move(1));
    this.#$("jump").addEventListener("click", () => {
      this.#anchor = undefined;
      this.draw();
    });
    for (const btn of this.#root.querySelectorAll<HTMLButtonElement>(`[part~="tab"]`))
      btn.addEventListener("click", () => {
        this.#setMode(btn.dataset.mode as "week" | "month");
        this.draw();
      });
  }

  #setMode(mode: "week" | "month") {
    this.#mode = mode;
    for (const tab of this.#root.querySelectorAll<HTMLButtonElement>(`[part~="tab"]`)) {
      const on = tab.dataset.mode === mode;
      tab.setAttribute("aria-selected", String(on));
      tab.setAttribute("part", on ? "tab active" : "tab");
    }
  }

  #$<T extends Element = HTMLElement>(part: string) {
    return this.#root.querySelector<T>(`[part~="${part}"]`)!;
  }

  connectedCallback() {
    const id = this.getAttribute("for");
    const target = id ? document.getElementById(id) : null;
    if (!target) return;
    this.#target = target;
    this.#observer = new MutationObserver(() => this.draw());
    this.#observer.observe(target, { childList: true, subtree: true, attributes: true });
    this.draw();
  }

  disconnectedCallback() {
    this.#observer?.disconnect();
  }

  #entries(): Entry[] {
    if (!this.#target) return [];
    const out: Entry[] = [];
    for (const el of this.#target.querySelectorAll("a-plan")) {
      const day = el.getAttribute("data-day");
      if (!day) continue;
      out.push({
        deck: el.getAttribute("data-deck") ?? "",
        deckName: el.getAttribute("data-deck_name") ?? "",
        name: el.getAttribute("data-name") ?? "",
        mode: el.getAttribute("data-mode") ?? "see",
        day,
        start: el.getAttribute("data-start") ?? "09:00",
        end: el.getAttribute("data-end") ?? "",
        mins: Number(el.getAttribute("data-mins") ?? 60),
        done: el.getAttribute("data-done") === "1",
      });
    }
    return out;
  }

  #base(entries: Entry[]) {
    return this.#anchor ?? entries[0]?.day ?? "2026-11-14";
  }

  #move(dir: -1 | 1) {
    const cur = this.#base(this.#entries());
    if (this.#mode === "week") this.#anchor = shift(cur, dir * 7);
    else {
      const d = new Date(`${cur.slice(0, 7)}-15T12:00:00Z`);
      d.setUTCMonth(d.getUTCMonth() + dir);
      this.#anchor = d.toISOString().slice(0, 10);
    }
    this.draw();
  }

  draw() {
    const entries = this.#entries();
    const base = this.#base(entries);
    const weekEl = this.#$("week");
    const monthEl = this.#$("month");
    weekEl.hidden = this.#mode !== "week";
    monthEl.hidden = this.#mode !== "month";
    if (this.#mode === "week") this.#drawWeek(weekEl, base, entries);
    else this.#drawMonth(monthEl, base, entries);
  }

  #drawWeek(host: Element, base: string, entries: Entry[]) {
    const startDay = this.#anchor ? mondayOf(base) : base;
    const days = Array.from({ length: 7 }, (_, i) => shift(startDay, i));
    const first = new Date(`${days[0]}T12:00:00Z`);
    const last = new Date(`${days[6]}T12:00:00Z`);
    this.#$("heading").textContent =
      `${first.getUTCDate()} ${MONTHS[first.getUTCMonth()]!.slice(0, 3)} – ` +
      `${last.getUTCDate()} ${MONTHS[last.getUTCMonth()]!.slice(0, 3)} ${last.getUTCFullYear()}`;

    const totalH = (END_HOUR - START_HOUR) * 60 * PX_PER_MIN;
    const byDay = new Map<string, Entry[]>();
    for (const d of days) byDay.set(d, []);
    for (const e of entries) byDay.get(e.day)?.push(e);

    // Header row: blank time corner + 7 day columns
    const head = document.createElement("div");
    head.setAttribute("part", "week-head");
    const corner = document.createElement("div");
    corner.setAttribute("part", "corner");
    head.append(corner);
    for (const iso of days) {
      const d = new Date(`${iso}T12:00:00Z`);
      const cell = document.createElement("div");
      const count = byDay.get(iso)!.length;
      cell.setAttribute("part", `day-head${count ? " busy" : ""}`);
      const dow = WEEKDAYS[(d.getUTCDay() + 6) % 7]!;
      cell.innerHTML = `<span part="dow">${dow}</span><strong part="dom">${d.getUTCDate()}</strong>`;
      head.append(cell);
    }

    // Body grid: left hour rail + 7 vertical day tracks
    const body = document.createElement("div");
    body.setAttribute("part", "week-body");
    body.style.height = `${totalH}px`;

    const rail = document.createElement("div");
    rail.setAttribute("part", "rail");
    for (let h = START_HOUR; h < END_HOUR; h++) {
      const tick = document.createElement("span");
      tick.setAttribute("part", "hour");
      tick.style.top = `${(h - START_HOUR) * 60 * PX_PER_MIN}px`;
      tick.textContent = `${String(h).padStart(2, "0")}:00`;
      rail.append(tick);
    }
    body.append(rail);

    for (const iso of days) {
      const col = document.createElement("div");
      col.setAttribute("part", "col");
      const items = byDay.get(iso)!;
      // Assign non-overlapping horizontal columns for overlapping stops
      const ends: number[] = [];
      const placed = items.map((e) => {
        const s = Math.max(START_HOUR * 60, minutesOf(e.start) ?? 540);
        const end = s + Math.max(15, e.mins);
        let lane = ends.findIndex((t) => t <= s);
        if (lane < 0) {
          lane = ends.length;
          ends.push(end);
        } else ends[lane] = end;
        return { e, s, lane };
      });
      const lanes = Math.max(1, ends.length);
      for (const { e, s, lane } of placed) {
        const top = Math.round((s - START_HOUR * 60) * PX_PER_MIN);
        const height = Math.max(19, Math.round(e.mins * PX_PER_MIN) - 2);
        const short = e.mins <= 30;
        const a = document.createElement("a");
        a.href = to(`deck/${e.deck}`);
        a.setAttribute("part", `event${short ? " short" : ""}${e.done ? " done" : ""}`);
        a.style.top = `${top}px`;
        a.style.height = `${height}px`;
        a.style.left = `${(lane / lanes) * 100}%`;
        a.style.width = `calc(${100 / lanes}% - 3px)`;
        a.style.setProperty("--mode", (MODES[e.mode] ?? MODES.see!).color);
        a.title = `${e.start}${e.end ? `–${e.end}` : ""} · ${e.name} (${e.deckName})`;
        const time = document.createElement("span");
        time.setAttribute("part", "ev-time");
        time.textContent = e.start;
        const label = document.createElement("span");
        label.setAttribute("part", short ? "ev-name single" : "ev-name");
        label.textContent = e.name;
        a.append(time, label);
        col.append(a);
      }
      body.append(col);
    }

    host.replaceChildren(head, body);
  }

  #drawMonth(host: Element, base: string, entries: Entry[]) {
    const monthPrefix = base.slice(0, 7);
    const firstOfMonth = `${monthPrefix}-01`;
    const firstDate = new Date(`${firstOfMonth}T12:00:00Z`);
    this.#$("heading").textContent = `${MONTHS[firstDate.getUTCMonth()]} ${firstDate.getUTCFullYear()}`;

    const byDay = new Map<string, Entry[]>();
    for (const e of entries) {
      const list = byDay.get(e.day) ?? [];
      list.push(e);
      byDay.set(e.day, list);
    }

    const head = document.createElement("div");
    head.setAttribute("part", "month-head");
    for (const dow of WEEKDAYS) {
      const el = document.createElement("span");
      el.setAttribute("part", "m-dow");
      el.textContent = dow;
      head.append(el);
    }

    const grid = document.createElement("div");
    grid.setAttribute("part", "month-grid");
    const gridStart = mondayOf(firstOfMonth);
    for (let i = 0; i < 35; i++) {
      const iso = shift(gridStart, i);
      const cell = document.createElement("div");
      const inMonth = iso.startsWith(monthPrefix);
      cell.setAttribute("part", `m-cell${inMonth ? "" : " out"}`);
      const num = document.createElement("button");
      num.type = "button";
      num.setAttribute("part", "m-num");
      num.textContent = String(Number(iso.slice(8)));
      num.addEventListener("click", () => {
        this.#anchor = iso;
        this.#setMode("week");
        this.draw();
      });
      cell.append(num);
      for (const e of byDay.get(iso) ?? []) {
        const pill = document.createElement("a");
        pill.href = to(`deck/${e.deck}`);
        pill.setAttribute("part", `m-pill${e.done ? " done" : ""}`);
        pill.style.setProperty("--mode", (MODES[e.mode] ?? MODES.see!).color);
        pill.textContent = `${e.start} ${e.name}`;
        pill.title = `${e.start} · ${e.name} (${e.deckName})`;
        cell.append(pill);
      }
      grid.append(cell);
    }
    host.replaceChildren(head, grid);
  }
}
define("japan-calendar", JapanCalendar);
