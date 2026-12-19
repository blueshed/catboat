import { define, template, Thing } from "catboat/thing";

import { DEFAULT_DAY, rangeLabel, shiftAnchor } from "./format.ts";

const display = template(
  `<div part="bar">` +
    `<div part="modes" role="group" aria-label="Calendar view">` +
    `<button part="mode" type="button" data-mode="month" aria-pressed="false">Month</button>` +
    `<button part="mode" type="button" data-mode="week" aria-pressed="false">Week</button>` +
    `<button part="mode" type="button" data-mode="agenda" aria-pressed="false">Agenda</button>` +
    `</div>` +
    `<div part="nav">` +
    `<button part="prev" type="button" aria-label="Previous">‹</button>` +
    `<button part="today" type="button">Today</button>` +
    `<button part="next" type="button" aria-label="Next">›</button>` +
    `</div>` +
    `<span part="label"></span>` +
    `<select part="calendar" aria-label="Filter by calendar"><option value="">All calendars</option></select>` +
    `<form part="search"><input part="q" name="q" type="search" placeholder="Search title or place" aria-label="Search events" /></form>` +
    `</div>` +
    `<div part="pager" hidden>` +
    `<button part="page-prev" type="button">Previous page</button>` +
    `<span part="cursor"></span>` +
    `<button part="page-next" type="button">Next page</button>` +
    `</div>`,
);

/** Per-tab window controls (`the-window` in `window/<tab>`): mode, range navigation, filters, and agenda keyset paging. */
export class TheWindow extends Thing {
  /** Stack of prior `(cursor_starts, cursor_id)` values for moving backward in agenda mode. */
  #back: [string, number][] = [];

  constructor() {
    super(display);
    for (const btn of this.root.querySelectorAll<HTMLButtonElement>(`[part~="mode"]`))
      btn.addEventListener("click", () => {
        this.#back = [];
        void this.write({ mode: btn.dataset.mode! });
      });
    this.$("prev").addEventListener("click", () => {
      this.#back = [];
      void this.write({ anchor: shiftAnchor(this.field("anchor") ?? DEFAULT_DAY, this.field("mode") ?? "month", -1) });
    });
    this.$("next").addEventListener("click", () => {
      this.#back = [];
      void this.write({ anchor: shiftAnchor(this.field("anchor") ?? DEFAULT_DAY, this.field("mode") ?? "month", 1) });
    });
    this.$("today").addEventListener("click", () => {
      this.#back = [];
      void this.write({ anchor: DEFAULT_DAY });
    });
    this.$<HTMLSelectElement>("calendar").addEventListener("change", (e) => {
      this.#back = [];
      const val = (e.target as HTMLSelectElement).value;
      void this.write({ calendar: val ? Number(val) : null });
    });
    this.$<HTMLFormElement>("search").addEventListener("submit", (e) => {
      e.preventDefault();
      this.#back = [];
      void this.write({ q: this.$<HTMLInputElement>("q").value.trim() });
    });
    this.$("page-next").addEventListener("click", () => {
      const nextStarts = this.field("next_starts");
      const nextId = this.number("next_id");
      if (!nextStarts || nextId == null) return;
      this.#back.push([this.field("cursor_starts") ?? "", this.number("cursor_id") ?? 0]);
      void this.write({ cursor_starts: nextStarts, cursor_id: nextId });
    });
    this.$("page-prev").addEventListener("click", () => {
      const prev = this.#back.pop();
      if (!prev) return;
      void this.write({ cursor_starts: prev[0], cursor_id: prev[1] });
    });
  }
  syncCalendars() {
    const select = this.$<HTMLSelectElement>("calendar");
    const cals = [...document.querySelectorAll("#cals > a-calendar")];
    const sig = cals.map((el) => `${el.getAttribute("key")}:${el.getAttribute("data-name")}`).join("|");
    if (select.dataset.sig !== sig) {
      select.dataset.sig = sig;
      select.replaceChildren(
        Object.assign(document.createElement("option"), { value: "", textContent: "All calendars" }),
        ...cals.map((el) =>
          Object.assign(document.createElement("option"), {
            value: el.getAttribute("key") ?? "",
            textContent: el.getAttribute("data-name") ?? "",
          }),
        ),
      );
    }
    select.value = this.field("calendar") ?? "";
  }
  render() {
    const mode = this.field("mode") ?? "month";
    const anchor = this.field("anchor") ?? DEFAULT_DAY;
    const rangeStart = this.field("range_start") ?? `${anchor}T00:00`;
    for (const btn of this.root.querySelectorAll<HTMLButtonElement>(`[part~="mode"]`)) {
      const active = btn.dataset.mode === mode;
      btn.setAttribute("aria-pressed", String(active));
      btn.setAttribute("part", active ? "mode active" : "mode");
    }
    this.$("label").textContent = rangeLabel(mode, anchor, rangeStart);
    this.syncCalendars();
    this.fillIn(this.$<HTMLInputElement>("q"), this.field("q") ?? "");
    const agenda = mode === "agenda";
    this.$("pager").hidden = !agenda;
    if (agenda) {
      const curStarts = this.field("cursor_starts") ?? "";
      const curId = this.number("cursor_id") ?? 0;
      this.$("cursor").textContent = curStarts ? `After ${curStarts.replace("T", " ")} (#${curId})` : "First page";
      this.$<HTMLButtonElement>("page-prev").disabled = this.#back.length === 0;
      this.$<HTMLButtonElement>("page-next").disabled = !this.yes("has_more");
    }
  }
}
define("the-window", TheWindow);
