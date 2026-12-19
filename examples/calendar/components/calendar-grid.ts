// Month grid and timed Week grid rendered directly from `#win`'s `<the-window>` and `<an-event>` elements (hidden in
// Agenda mode): multi-day spanning bars, calendar colours, drag-to-move (long-press on touch so scrolling stays smooth,
// Escape to cancel), sibling resize handles (valid HTML), overlap packing, and click-slot quick create.
import { define, template } from "catboat/thing";

import {
  addDays,
  DEFAULT_DAY,
  diffDays,
  fromMinutes,
  hourLabel,
  isMultiDay,
  monthCells,
  packDay,
  packWeekSpans,
  resizeEventEnd,
  resizeEventEndDay,
  shiftEvent,
  shiftEventByDays,
  shortDay,
  snap15,
  toMinutes,
  weekDays,
  type WeekSpan,
} from "./format.ts";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const PX_PER_HOUR = 48;
const MIN_HOUR = 7;
const MAX_HOUR = 22;
const TOUCH_HOLD_MS = 300;

type Gesture = {
  kind: "move" | "resize" | "resize-end";
  mode: "month" | "week" | "allday";
  el: HTMLElement;
  key: string;
  title: string;
  starts: string;
  ends: string;
  startX: number;
  startY: number;
  startHour: number;
  grabbedDay: string;
  origStartMins: number;
  origEndMins: number;
  armed: boolean;
  moved: boolean;
  targetDay: string;
  nextStarts: string;
  nextEnds: string;
};

const display = template(
  `<style>[hidden]{display:none!important}</style>` +
    `<div part="live" aria-live="polite"></div>` +
    `<div part="scroll"><div part="head"></div><div part="allday" hidden></div><div part="body"></div></div>`,
);

/** Draws interactive Month and Week grids straight from live `<catboat-doc>` DOM elements. */
export class CalendarGrid extends HTMLElement {
  readonly #root = this.attachShadow({ mode: "open" });
  readonly #live: HTMLElement;
  readonly #head: HTMLElement;
  readonly #allday: HTMLElement;
  readonly #body: HTMLElement;
  #observer?: MutationObserver;
  #target?: Element;
  #gesture?: Gesture;
  #listening?: Document;
  #dirty = false;
  #suppressClick = false;
  #clearLive?: ReturnType<typeof setTimeout>;
  #pressTimer?: ReturnType<typeof setTimeout>;
  #onMove = (e: PointerEvent) => this.#handleMove(e);
  #onUp = (e: PointerEvent) => this.#handleUp(e);
  #onCancel = () => this.#finishGesture(false);
  #onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") this.#finishGesture(false);
  };

  constructor() {
    super();
    this.#root.append(display.content.cloneNode(true));
    this.#live = this.#root.querySelector(`[part="live"]`)!;
    this.#head = this.#root.querySelector(`[part="head"]`)!;
    this.#allday = this.#root.querySelector(`[part="allday"]`)!;
    this.#body = this.#root.querySelector(`[part="body"]`)!;
  }
  connectedCallback() {
    const id = this.getAttribute("for");
    const target = id ? document.getElementById(id) : null;
    if (!target) return;
    this.#target = target;
    // Observe attributes on `<catboat-doc>` alone: `rev` updates once on the final message of every delta (and `inert`
    // on close), avoiding O(N) full grid rebuilds across multi-event window switches.
    this.#observer = new MutationObserver(() => this.draw());
    this.#observer.observe(target, { attributes: true });
    this.draw();
  }
  disconnectedCallback() {
    this.#observer?.disconnect();
    this.#detachPointer();
    clearTimeout(this.#clearLive);
    clearTimeout(this.#pressTimer);
  }
  #detachPointer() {
    clearTimeout(this.#pressTimer);
    this.#pressTimer = undefined;
    if (!this.#listening) return;
    this.#listening.removeEventListener("pointermove", this.#onMove);
    this.#listening.removeEventListener("pointerup", this.#onUp);
    this.#listening.removeEventListener("pointercancel", this.#onCancel);
    this.#listening.removeEventListener("keydown", this.#onKey);
    this.#listening = undefined;
  }
  #announce(words: string) {
    this.#live.textContent = words;
    clearTimeout(this.#clearLive);
    this.#clearLive = setTimeout(() => {
      this.#live.textContent = "";
    }, 1000);
  }
  #emitChange(key: string, title: string, starts: string, ends: string, action: Gesture["kind"]) {
    this.dispatchEvent(new CustomEvent("event-change", { detail: { key, title, starts, ends }, bubbles: true }));
    this.#announce(
      action === "move"
        ? `Moved ${title} to ${shortDay(starts.slice(0, 10))} ${starts.slice(11)}`
        : action === "resize-end"
          ? `Extended ${title} through ${shortDay(ends.slice(0, 10))}`
          : `Resized ${title} to ${starts.slice(11)}–${ends.slice(11)}`,
    );
  }
  #startGesture(e: PointerEvent, kind: Gesture["kind"], mode: Gesture["mode"], el: HTMLElement, startHour: number) {
    if (e.button !== 0 || el.dataset.editable !== "1") return;
    const isTouchMove = e.pointerType === "touch" && kind === "move";
    if (!isTouchMove) e.preventDefault();
    e.stopPropagation();
    const starts = el.dataset.starts ?? "";
    const ends = el.dataset.ends ?? starts;
    const grabbedDay = this.#dayAt(e.clientX, e.clientY, starts.slice(0, 10));
    const gesture: Gesture = {
      kind,
      mode,
      el,
      key: el.dataset.key ?? "",
      title: el.dataset.title ?? "",
      starts,
      ends,
      startX: e.clientX,
      startY: e.clientY,
      startHour,
      grabbedDay,
      origStartMins: toMinutes(starts),
      origEndMins: Math.max(toMinutes(starts) + 15, toMinutes(ends)),
      armed: !isTouchMove,
      moved: false,
      targetDay: grabbedDay,
      nextStarts: starts,
      nextEnds: ends,
    };
    this.#gesture = gesture;
    if (isTouchMove) {
      this.#pressTimer = setTimeout(() => {
        if (this.#gesture !== gesture) return;
        gesture.armed = true;
        gesture.moved = true;
        gesture.el.setAttribute("part", `${gesture.el.dataset.basePart} dragging`);
      }, TOUCH_HOLD_MS);
    }
    const doc = this.ownerDocument;
    this.#listening = doc;
    doc.addEventListener("pointermove", this.#onMove);
    doc.addEventListener("pointerup", this.#onUp);
    doc.addEventListener("pointercancel", this.#onCancel);
    doc.addEventListener("keydown", this.#onKey);
  }
  #dayAt(x: number, y: number, fallback: string): string {
    for (const el of this.#root.querySelectorAll<HTMLElement>("[data-day]")) {
      const r = el.getBoundingClientRect();
      if (r.width > 0 && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom) return el.dataset.day!;
    }
    return fallback;
  }
  #setDropHighlight(day: string | null) {
    for (const el of this.#root.querySelectorAll<HTMLElement>("[data-day]")) {
      const isDrop = day !== null && el.dataset.day === day;
      const base = el.dataset.basePart ?? "";
      el.setAttribute("part", isDrop ? `${base} drop` : base);
    }
  }
  #handleMove(e: PointerEvent) {
    const g = this.#gesture;
    if (!g) return;
    const dx = e.clientX - g.startX;
    const dy = e.clientY - g.startY;
    if (!g.armed) {
      // On touch before long-press completes, moving lets the page scroll and cancels the pending drag.
      if (Math.hypot(dx, dy) > 6) this.#finishGesture(false);
      return;
    }
    if (!g.moved && Math.hypot(dx, dy) < 4) return;
    g.moved = true;
    g.el.setAttribute("part", `${g.el.dataset.basePart} dragging`);
    if (g.kind === "resize") {
      const next = resizeEventEnd(g.starts, snap15(g.origEndMins + (dy / PX_PER_HOUR) * 60));
      g.nextStarts = next.starts;
      g.nextEnds = next.ends;
      const height = ((toMinutes(next.ends) - g.origStartMins) / 60) * PX_PER_HOUR;
      g.el.style.height = `${Math.max(18, height)}px`;
      const when = g.el.querySelector(`[part="block-time"]`);
      if (when) when.textContent = `${next.starts.slice(11)}–${next.ends.slice(11)}`;
      return;
    }
    const day = this.#dayAt(e.clientX, e.clientY, g.targetDay);
    g.targetDay = day;
    this.#setDropHighlight(day);
    if (g.kind === "resize-end") {
      const next = resizeEventEndDay(g.starts, g.ends, day);
      g.nextStarts = next.starts;
      g.nextEnds = next.ends;
      return;
    }
    if (g.mode === "month" || g.mode === "allday") {
      const next = shiftEventByDays(g.starts, g.ends, diffDays(g.grabbedDay, day));
      g.nextStarts = next.starts;
      g.nextEnds = next.ends;
      return;
    }
    const startMins = snap15(g.origStartMins + (dy / PX_PER_HOUR) * 60);
    const next = shiftEvent(g.starts, g.ends, day, startMins);
    g.nextStarts = next.starts;
    g.nextEnds = next.ends;
    g.el.style.top = `${((toMinutes(next.starts) - g.startHour * 60) / 60) * PX_PER_HOUR}px`;
    const when = g.el.querySelector(`[part="block-time"]`);
    if (when) when.textContent = `${next.starts.slice(11)}–${next.ends.slice(11)}`;
  }
  #handleUp(e: PointerEvent) {
    if (this.#gesture?.moved) this.#handleMove(e);
    this.#finishGesture(true);
  }
  #finishGesture(commit: boolean) {
    const g = this.#gesture;
    if (!g) return;
    this.#detachPointer();
    this.#gesture = undefined;
    this.#setDropHighlight(null);
    g.el.setAttribute("part", g.el.dataset.basePart ?? "");
    if (g.moved) {
      this.#suppressClick = true;
      setTimeout(() => {
        this.#suppressClick = false;
      }, 0);
    }
    const changed = g.moved && (g.nextStarts !== g.starts || g.nextEnds !== g.ends);
    if (commit && changed) this.#emitChange(g.key, g.title, g.nextStarts, g.nextEnds, g.kind);
    if (this.#dirty || g.moved) {
      this.#dirty = false;
      this.draw();
    }
  }
  #bindEventAttrs(el: HTMLElement, link: HTMLAnchorElement, ev: Element, basePart: string) {
    const key = ev.getAttribute("key") ?? "";
    const colour = ev.getAttribute("data-colour") ?? "1";
    const editable = ev.getAttribute("data-can_edit") === "1";
    const fullPart = editable ? `${basePart} c${colour} editable` : `${basePart} c${colour}`;
    el.setAttribute("part", fullPart);
    el.dataset.basePart = fullPart;
    el.dataset.key = key;
    el.dataset.title = ev.getAttribute("data-title") ?? "";
    el.dataset.starts = ev.getAttribute("data-starts") ?? "";
    el.dataset.ends = ev.getAttribute("data-ends") ?? el.dataset.starts;
    el.dataset.editable = editable ? "1" : "0";
    link.href = `#/event/${key}`;
    link.addEventListener("click", (e) => {
      if (this.#suppressClick) e.preventDefault();
    });
  }
  #buildSpanBar(span: WeekSpan, mode: "month" | "allday") {
    const { el: ev, startCol, endCol, contLeft, contRight, lane } = span;
    const starts = ev.getAttribute("data-starts") ?? "";
    const ends = ev.getAttribute("data-ends") ?? starts;
    const title = ev.getAttribute("data-title") ?? "";
    const multi = isMultiDay(starts, ends);
    const bar = document.createElement("div");
    const link = document.createElement("a");
    link.setAttribute("part", "chip-link");
    const flags = ["chip", multi ? "multiday" : "", contLeft ? "cont-left" : "", contRight ? "cont-right" : ""]
      .filter(Boolean)
      .join(" ");
    this.#bindEventAttrs(bar, link, ev, flags);
    bar.style.gridColumn = `${startCol} / ${endCol + 1}`;
    bar.style.gridRow = `${lane + 1}`;
    const text = document.createElement("span");
    text.setAttribute("part", "chip-text");
    text.textContent = multi ? (contLeft ? title : `${starts.slice(11)} ${title}`) : `${starts.slice(11)} ${title}`;
    link.append(text);
    bar.append(link);
    bar.addEventListener("pointerdown", (e) => this.#startGesture(e, "move", mode, bar, 0));
    if (!contRight && bar.dataset.editable === "1") {
      const handle = document.createElement("button");
      handle.type = "button";
      handle.setAttribute("part", "resize-end");
      handle.setAttribute("aria-label", `Change ${title} end day (use left or right arrow keys)`);
      handle.addEventListener("pointerdown", (e) => this.#startGesture(e, "resize-end", mode, bar, 0));
      handle.addEventListener("keydown", (e) => {
        if (e.key !== "ArrowRight" && e.key !== "ArrowLeft") return;
        e.preventDefault();
        const next = resizeEventEndDay(starts, ends, addDays(ends.slice(0, 10), e.key === "ArrowRight" ? 1 : -1));
        if (next.ends !== ends) this.#emitChange(bar.dataset.key!, title, next.starts, next.ends, "resize-end");
      });
      bar.append(handle);
    }
    return bar;
  }
  #openSlot(day: string, startMins: number) {
    const endMins = Math.min(1439, startMins + 60);
    this.dispatchEvent(
      new CustomEvent("slot-create", {
        detail: { starts: fromMinutes(day, startMins), ends: fromMinutes(day, endMins) },
        bubbles: true,
      }),
    );
  }
  draw() {
    if (this.#gesture?.armed) {
      this.#dirty = true;
      return;
    }
    const win = this.#target?.querySelector("the-window");
    const mode = win?.getAttribute("data-mode") ?? "month";
    const anchor = win?.getAttribute("data-anchor") ?? DEFAULT_DAY;
    const rangeStart = win?.getAttribute("data-range_start") ?? `${anchor.slice(0, 7)}-01T00:00`;
    const open = this.closest<HTMLElement>("#window-pane");
    if (open) open.dataset.mode = mode;
    this.hidden = !win || mode === "agenda";
    if (this.hidden) return;

    const allEvents = [...this.#target!.querySelectorAll("an-event")];
    const head = this.#head;
    const allday = this.#allday;
    const body = this.#body;
    head.setAttribute("data-mode", mode);
    body.setAttribute("data-mode", mode);

    if (mode === "month") {
      allday.hidden = true;
      head.setAttribute("part", "head month-head");
      body.setAttribute("part", "body weeks");
      head.replaceChildren(
        ...WEEKDAYS.map((d) => {
          const span = document.createElement("span");
          span.setAttribute("part", "dow");
          span.textContent = d;
          return span;
        }),
      );
      const cells = monthCells(`${anchor.slice(0, 7)}-01T00:00`);
      const rows: HTMLElement[] = [];
      for (let i = 0; i < cells.length; i += 7) {
        const slice = cells.slice(i, i + 7);
        const weekStart = slice[0]!.day;
        const spans = packWeekSpans(weekStart, allEvents);
        const maxLane = spans.reduce((m, s) => Math.max(m, s.lane + 1), 0);
        const row = document.createElement("div");
        row.setAttribute("part", "week-row");
        row.style.minBlockSize = `${Math.max(96, 32 + maxLane * 24)}px`;

        const bg = document.createElement("div");
        bg.setAttribute("part", "week-bg");
        bg.replaceChildren(
          ...slice.map(({ day, inMonth }) => {
            const cell = document.createElement("div");
            const base = inMonth ? "cell" : "cell out";
            cell.setAttribute("part", base);
            cell.dataset.basePart = base;
            cell.dataset.day = day;
            cell.addEventListener("click", (e) => {
              if ((e.target as Element).closest(`[data-key]`)) return;
              this.#openSlot(day, 9 * 60);
            });
            const num = document.createElement("span");
            num.setAttribute("part", day === DEFAULT_DAY ? "day today" : "day");
            num.textContent = String(Number(day.slice(8, 10)));
            cell.append(num);
            return cell;
          }),
        );

        const bars = document.createElement("div");
        bars.setAttribute("part", "week-bars");
        bars.replaceChildren(...spans.map((s) => this.#buildSpanBar(s, "month")));

        row.append(bg, bars);
        rows.push(row);
      }
      body.replaceChildren(...rows);
      return;
    }

    // Week view: multi-day events sit in a spanning strip beneath the header; single-day events fill the time grid.
    const days = weekDays(rangeStart);
    const multiDay = allEvents.filter((ev) =>
      isMultiDay(ev.getAttribute("data-starts") ?? "", ev.getAttribute("data-ends") ?? ""),
    );
    const timed = allEvents.filter(
      (ev) => !isMultiDay(ev.getAttribute("data-starts") ?? "", ev.getAttribute("data-ends") ?? ""),
    );
    const byDay = new Map<string, Element[]>();
    for (const ev of timed) {
      const day = (ev.getAttribute("data-starts") ?? "").slice(0, 10);
      if (!day) continue;
      (byDay.get(day) ?? byDay.set(day, []).get(day)!).push(ev);
    }

    let startHour = MIN_HOUR;
    let endHour = MAX_HOUR;
    for (const ev of timed) {
      const s = ev.getAttribute("data-starts") ?? "";
      const en = ev.getAttribute("data-ends") ?? s;
      startHour = Math.min(startHour, Math.floor(toMinutes(s) / 60));
      endHour = Math.max(endHour, Math.ceil(toMinutes(en) / 60));
    }
    const hours = endHour - startHour;
    head.setAttribute("part", "head week-head");
    body.setAttribute("part", "body week-body");

    const corner = document.createElement("span");
    corner.setAttribute("part", "gutter-head");
    head.replaceChildren(
      corner,
      ...days.map((day) => {
        const span = document.createElement("span");
        span.setAttribute("part", day === DEFAULT_DAY ? "dow today" : "dow");
        span.textContent = shortDay(day);
        return span;
      }),
    );

    allday.hidden = multiDay.length === 0;
    if (!allday.hidden) {
      allday.setAttribute("part", "allday allday-row");
      const label = document.createElement("span");
      label.setAttribute("part", "allday-label");
      label.textContent = "Multi-day";
      const strip = document.createElement("div");
      strip.setAttribute("part", "allday-grid");
      const stripBg = document.createElement("div");
      stripBg.setAttribute("part", "allday-bg");
      stripBg.replaceChildren(
        ...days.map((day) => {
          const cell = document.createElement("div");
          cell.setAttribute("part", "allday-day");
          cell.dataset.basePart = "allday-day";
          cell.dataset.day = day;
          return cell;
        }),
      );
      const stripBars = document.createElement("div");
      stripBars.setAttribute("part", "allday-bars");
      stripBars.replaceChildren(...packWeekSpans(days[0]!, multiDay).map((s) => this.#buildSpanBar(s, "allday")));
      strip.replaceChildren(stripBg, stripBars);
      allday.replaceChildren(label, strip);
    }

    const gutter = document.createElement("div");
    gutter.setAttribute("part", "gutter");
    gutter.style.height = `${hours * PX_PER_HOUR}px`;
    gutter.replaceChildren(
      ...Array.from({ length: hours }, (_, i) => {
        const lbl = document.createElement("span");
        lbl.setAttribute("part", "hour");
        lbl.style.height = `${PX_PER_HOUR}px`;
        lbl.textContent = hourLabel(startHour + i);
        return lbl;
      }),
    );

    const lanes = days.map((day) => {
      const lane = document.createElement("div");
      lane.setAttribute("part", "lane");
      lane.dataset.basePart = "lane";
      lane.dataset.day = day;
      lane.style.height = `${hours * PX_PER_HOUR}px`;
      lane.addEventListener("click", (e) => {
        if ((e.target as Element).closest(`[data-key]`)) return;
        const top = lane.getBoundingClientRect().top;
        const offsetY = Math.max(0, e.clientY - top);
        const mins = Math.min(23 * 60, startHour * 60 + Math.floor(((offsetY / PX_PER_HOUR) * 60) / 30) * 30);
        this.#openSlot(day, mins);
      });
      for (const item of packDay(byDay.get(day) ?? [])) {
        const starts = item.el.getAttribute("data-starts") ?? "";
        const ends = item.el.getAttribute("data-ends") ?? starts;
        const title = item.el.getAttribute("data-title") ?? "";
        const block = document.createElement("div");
        const link = document.createElement("a");
        link.setAttribute("part", "block-link");
        this.#bindEventAttrs(block, link, item.el, "block");
        block.style.top = `${((item.start - startHour * 60) / 60) * PX_PER_HOUR}px`;
        block.style.height = `${Math.max(18, ((item.end - item.start) / 60) * PX_PER_HOUR)}px`;
        block.style.left = `calc(${(item.col / item.cols) * 100}% + 2px)`;
        block.style.width = `calc(${(1 / item.cols) * 100}% - 4px)`;
        const when = document.createElement("span");
        when.setAttribute("part", "block-time");
        when.textContent = `${starts.slice(11)}–${ends.slice(11)}`;
        const text = document.createElement("span");
        text.setAttribute("part", "block-title");
        text.textContent = title;
        link.append(when, text);
        block.append(link);
        block.addEventListener("pointerdown", (e) => this.#startGesture(e, "move", "week", block, startHour));
        if (block.dataset.editable === "1") {
          const handle = document.createElement("button");
          handle.type = "button";
          handle.setAttribute("part", "resize");
          handle.setAttribute("aria-label", `Resize ${title} duration (use arrow keys)`);
          handle.addEventListener("pointerdown", (e) => this.#startGesture(e, "resize", "week", block, startHour));
          handle.addEventListener("keydown", (e) => {
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            const delta = e.key === "ArrowDown" ? 15 : -15;
            const next = resizeEventEnd(starts, toMinutes(ends) + delta);
            if (next.ends !== ends) this.#emitChange(block.dataset.key!, title, next.starts, next.ends, "resize");
          });
          block.append(handle);
        }
        lane.append(block);
      }
      return lane;
    });

    body.replaceChildren(gutter, ...lanes);
  }
}
define("calendar-grid", CalendarGrid);
