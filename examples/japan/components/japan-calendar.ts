// Zero-dependency spatial calendar (FullCalendar-style Week time-grid & Month day-grid) for `<catboat-doc>`:
// observes `<a-plan>` elements live, and places every scheduled stop in its day column & time slot. A stop is dragged to
// another day or hour, and made longer or shorter by its foot, or with the arrow keys there (`../../week-and-month.ts`).
import { define, template } from "catboat/thing";

import { type Dragged, Dragging, keepFocus, quarter } from "../../week-and-month.ts";
import { dayLabel, duration, hhmm, minutesOf, MODES, to } from "./format.ts";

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
/** The hours a week shows, and more where a stop is earlier or later. */
const START_HOUR = 7;
const END_HOUR = 22;
const PX_PER_MIN = 1.4;
/** How tall (px) a stop of so many minutes is. */
const tall = (mins: number) => Math.max(19, Math.round(mins * PX_PER_MIN) - 2);

type Entry = {
  key: string;
  deck: string;
  deckName: string;
  name: string;
  mode: string;
  day: string;
  /** Its time, or "" where it has none; and the minute it is drawn at, 09:00 then. */
  start: string;
  at: number;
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
    `<div part="live" aria-live="polite"></div>` +
    `<div part="head"><h1 part="heading"></h1>` +
    `<div part="control group" role="group" aria-label="Calendar view">` +
    `<button type="button" part="grouped tab active" data-mode="week" aria-pressed="true">Week</button>` +
    `<button type="button" part="grouped tab" data-mode="month" aria-pressed="false">Month</button></div>` +
    `<div part="control group" role="group" aria-label="Move through time">` +
    `<button type="button" part="grouped prev" aria-label="Previous">‹</button>` +
    `<button type="button" part="grouped jump">Trip</button>` +
    `<button type="button" part="grouped next" aria-label="Next">›</button></div></div>` +
    `<div part="week"></div>` +
    `<div part="month" hidden></div>`,
);

export class JapanCalendar extends HTMLElement {
  readonly #root = this.attachShadow({ mode: "open" });
  #observer?: MutationObserver;
  #target?: Element;
  #mode: "week" | "month" = "week";
  #anchor?: string;
  /** The trip's first day, as it was when it was last asked for: a stop put on another day moves no week. */
  #first?: string;
  readonly #dragging = new Dragging(this.#root, () => this.draw());

  constructor() {
    super();
    this.#root.append(display.content.cloneNode(true));
    this.#$("prev").addEventListener("click", () => this.#move(-1));
    this.#$("next").addEventListener("click", () => this.#move(1));
    this.#$("jump").addEventListener("click", () => {
      this.#anchor = this.#first = undefined;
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
      tab.setAttribute("aria-pressed", String(on));
      tab.setAttribute("part", `grouped tab${on ? " active" : ""}`);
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
    this.#dragging.stop();
  }

  /** What is changed of a stop, and no more: one with no time has none still, when only its day is. */
  #emitChange(e: Entry, to: { day?: string; start?: string; mins?: number }) {
    this.dispatchEvent(new CustomEvent("plan-change", { detail: { key: e.key, fields: to }, bubbles: true }));
    this.#dragging.say(
      to.mins === undefined
        ? `Moved ${e.name} to ${dayLabel(to.day ?? e.day)} ${to.start ?? e.start}`.trim()
        : `Resized ${e.name} to ${duration(to.mins)}`,
    );
  }

  /** A stop's length, moved by `by` minutes: to a quarter of an hour, within its day. */
  #longer(e: Entry, by: number) {
    return Math.max(15, Math.min(1440 - e.at, quarter(e.mins, by)));
  }

  #drag(ev: PointerEvent, by: Dragged["by"], el: HTMLElement, e: Entry, from = 0) {
    const when = el.querySelector(`[part="ev-time"]`);
    let to: { day?: string; start?: string; mins?: number } = {};
    const over = (day: string, down: number) => {
      to = day === e.day ? {} : { day };
      const mins = down / PX_PER_MIN;
      if (by === "hour") {
        const at = Math.max(0, Math.min(1425, quarter(e.at, mins)));
        if (at !== e.at) to.start = hhmm(at);
        el.style.top = `${Math.round((at - from) * PX_PER_MIN)}px`;
        when!.textContent = to.start ?? e.start;
      }
      if (by === "foot") {
        const longer = this.#longer(e, mins);
        if (longer !== e.mins) to.mins = longer;
        el.style.height = `${tall(longer)}px`;
        when!.textContent = `${hhmm(e.at)}–${hhmm(e.at + longer)}`;
      }
    };
    const put = () => {
      if (Object.keys(to).length === 0) return false;
      this.#emitChange(e, to);
      return true;
    };
    this.#dragging.start(ev, { el, by, day: e.day, over, put });
  }

  #entries(): Entry[] {
    if (!this.#target) return [];
    const out: Entry[] = [];
    for (const el of this.#target.querySelectorAll("a-plan")) {
      const day = el.getAttribute("data-day");
      if (!day) continue;
      out.push({
        key: el.getAttribute("key") ?? "",
        deck: el.getAttribute("data-deck") ?? "",
        deckName: el.getAttribute("data-deck_name") ?? "",
        name: el.getAttribute("data-name") ?? "",
        mode: el.getAttribute("data-mode") ?? "see",
        day,
        start: el.getAttribute("data-start") ?? "",
        at: minutesOf(el.getAttribute("data-start")) ?? 540,
        end: el.getAttribute("data-end") ?? "",
        mins: Number(el.getAttribute("data-mins") ?? 60),
        done: el.getAttribute("data-done") === "1",
      });
    }
    return out;
  }

  #base(entries: Entry[]) {
    this.#first ??= entries.map((e) => e.day).sort()[0];
    return this.#anchor ?? this.#first ?? "2026-11-14";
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
    if (!this.#dragging.waits()) keepFocus(this.#root, () => this.#drawn());
  }

  #drawn() {
    const entries = this.#entries();
    const base = this.#base(entries);
    const weekEl = this.#$("week");
    const monthEl = this.#$("month");
    weekEl.hidden = this.#mode !== "week";
    monthEl.hidden = this.#mode !== "month";
    // the one not shown is empty: a stop is in the page once
    (this.#mode === "week" ? monthEl : weekEl).replaceChildren();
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

    const byDay = new Map<string, Entry[]>();
    for (const d of days) byDay.set(d, []);
    for (const e of entries) byDay.get(e.day)?.push(e);
    const stops = [...byDay.values()].flat();
    const startHour = Math.min(START_HOUR, ...stops.map((e) => Math.floor(e.at / 60)));
    const endHour = Math.min(24, Math.max(END_HOUR, ...stops.map((e) => Math.ceil((e.at + e.mins) / 60))));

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
    body.style.height = `${(endHour - startHour) * 60 * PX_PER_MIN}px`;

    const rail = document.createElement("div");
    rail.setAttribute("part", "rail");
    for (let h = startHour; h < endHour; h++) {
      const tick = document.createElement("span");
      tick.setAttribute("part", "hour");
      tick.style.top = `${(h - startHour) * 60 * PX_PER_MIN}px`;
      tick.textContent = `${String(h).padStart(2, "0")}:00`;
      rail.append(tick);
    }
    body.append(rail);

    for (const iso of days) {
      const col = document.createElement("div");
      col.setAttribute("part", "col");
      col.dataset.day = iso;
      const items = byDay.get(iso)!.sort((a, b) => a.at - b.at);
      // Assign non-overlapping horizontal columns for overlapping stops
      const ends: number[] = [];
      const placed = items.map((e) => {
        const end = e.at + Math.max(15, e.mins);
        let lane = ends.findIndex((t) => t <= e.at);
        if (lane < 0) {
          lane = ends.length;
          ends.push(end);
        } else ends[lane] = end;
        return { e, lane };
      });
      const lanes = Math.max(1, ends.length);
      for (const { e, lane } of placed) {
        const short = e.mins <= 30;
        const card = document.createElement("div");
        card.setAttribute("part", `event editable${e.done ? " done" : ""}`);
        card.dataset.key = e.key;
        card.style.top = `${Math.round((e.at - startHour * 60) * PX_PER_MIN)}px`;
        card.style.height = `${tall(e.mins)}px`;
        card.style.left = `${(lane / lanes) * 100}%`;
        card.style.width = `calc(${100 / lanes}% - 3px)`;
        card.style.setProperty("--hue", (MODES[e.mode] ?? MODES.see!).color);
        card.title = `${e.start ? `${e.start}–${e.end} · ` : ""}${e.name} (${e.deckName})`;
        card.addEventListener("pointerdown", (ev) => this.#drag(ev, "hour", card, e, startHour * 60));

        const link = document.createElement("a");
        link.href = to(`deck/${e.deck}`);
        link.setAttribute("part", short ? "event-link short-link" : "event-link");
        const time = document.createElement("span");
        time.setAttribute("part", "ev-time");
        time.textContent = e.start;
        const label = document.createElement("span");
        label.setAttribute("part", short ? "ev-name single" : "ev-name");
        label.textContent = e.name;
        link.append(time, label);

        const handle = document.createElement("button");
        handle.type = "button";
        handle.setAttribute("part", "resize");
        handle.setAttribute("aria-label", `Resize ${e.name} duration (use arrow keys)`);
        handle.addEventListener("pointerdown", (ev) => this.#drag(ev, "foot", card, e));
        handle.addEventListener("keydown", (ev) => {
          if (ev.key !== "ArrowDown" && ev.key !== "ArrowUp") return;
          ev.preventDefault();
          const mins = this.#longer(e, ev.key === "ArrowDown" ? 15 : -15);
          if (mins !== e.mins) this.#emitChange(e, { mins });
        });

        card.append(link, handle);
        col.append(card);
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
    // whole weeks, until one begins in the next month
    for (let i = 0; i % 7 || shift(gridStart, i).slice(0, 7) <= monthPrefix; i++) {
      const iso = shift(gridStart, i);
      const cell = document.createElement("div");
      const inMonth = iso.startsWith(monthPrefix);
      cell.setAttribute("part", `m-cell${inMonth ? "" : " out"}`);
      cell.dataset.day = iso;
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
        pill.setAttribute("part", `m-pill editable${e.done ? " done" : ""}`);
        pill.dataset.key = e.key;
        pill.style.setProperty("--hue", (MODES[e.mode] ?? MODES.see!).color);
        const time = document.createElement("span");
        time.setAttribute("part", "pill-time");
        time.textContent = e.start && `${e.start} `;
        pill.append(time, e.name);
        pill.title = `${pill.textContent} (${e.deckName})`;
        pill.addEventListener("pointerdown", (ev) => this.#drag(ev, "day", pill, e));
        cell.append(pill);
      }
      grid.append(cell);
    }
    host.replaceChildren(head, grid);
  }
}
define("japan-calendar", JapanCalendar);
