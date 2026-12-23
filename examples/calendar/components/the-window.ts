import { define, template, Thing } from "catboat/thing";

import { dayAndTime, rangeLabel, shiftAnchor, today } from "./format.ts";

const display = template(
  `<div part="head">` +
    `<h1 part="heading"></h1>` +
    `<button part="control shown" type="button" popovertarget="panel"></button>` +
    `<div part="control group" role="group" aria-label="Move through time">` +
    `<button part="grouped prev" type="button" aria-label="Previous">‹</button>` +
    `<button part="grouped jump" type="button">Today</button>` +
    `<button part="grouped next" type="button" aria-label="Next">›</button></div></div>` +
    `<div part="panel" id="panel" popover>` +
    `<form part="search"><input part="control writes q" name="q" type="search" placeholder="Search by title or place" aria-label="Search events" /></form>` +
    `<div part="choices" role="group" aria-label="Calendar"></div>` +
    `<a part="edit" href="#/calendars">Edit calendars</a></div>` +
    `<div part="pager" hidden>` +
    `<button part="control page-prev" type="button">‹ Earlier</button>` +
    `<span part="cursor"></span>` +
    `<button part="control page-next" type="button">Later ›</button></div>`,
);

const span = (part: string, words = "") => {
  const el = Object.assign(document.createElement("span"), { textContent: words });
  el.setAttribute("part", part);
  return el;
};

/** Per-tab window controls (`the-window` in `window/<tab>`): range navigation, filters, and agenda keyset paging. Whether
 * it is a month, a week or the agenda is chosen in the page's bar. */
export class TheWindow extends Thing {
  /** Stack of prior `(cursor_starts, cursor_id)` values for moving backward in agenda mode. */
  #back: [string, number][] = [];
  /** What the button and its panel last said. */
  #said = "";

  constructor() {
    super(display);
    const step = (dir: -1 | 1) =>
      this.look({ anchor: shiftAnchor(this.field("anchor") ?? today(), this.field("mode") ?? "month", dir) });
    this.$("prev").addEventListener("click", () => step(-1));
    this.$("next").addEventListener("click", () => step(1));
    this.$("jump").addEventListener("click", () => this.look({ anchor: today() }));
    this.$<HTMLFormElement>("search").addEventListener("submit", (e) => {
      e.preventDefault();
      this.look({ q: this.$<HTMLInputElement>("q").value.trim() });
    });
    // the field's own × clears what is looked for, as Enter on nothing does
    this.$("q").addEventListener("input", () => {
      if (!this.$<HTMLInputElement>("q").value) this.look({ q: "" });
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
  /** Look somewhere else, from its first page; where it looks there already, there is nothing to write. */
  look(at: Record<string, string | number | null>) {
    if (Object.entries(at).every(([name, value]) => (this.field(name) ?? "") === String(value ?? ""))) return;
    this.#back = [];
    void this.write(at);
  }
  /** What is shown, on the button (each calendar's colour, or the one chosen, and the words looked for) and in its panel. */
  syncCalendars() {
    const chosen = this.field("calendar") ?? "";
    const q = this.field("q") ?? "";
    const cals = [...document.querySelectorAll("#cals > a-calendar")].map((el) => ({
      id: el.getAttribute("key") ?? "",
      name: el.getAttribute("data-name") ?? "",
      dot: `dot c${el.getAttribute("data-colour") ?? "1"}`,
    }));
    // drawn again only where it would differ: a press leaves the control before, which draws this between the button
    // going down and coming up, and a click needs the same one at both
    const says = JSON.stringify([cals, chosen, q]);
    if (says === this.#said) return;
    this.#said = says;
    const one = cals.find((c) => c.id === chosen);
    const dots = span("dots");
    dots.append(...(one ? [one] : cals.slice(0, 4)).map((c) => span(c.dot)));
    const shown = this.$("shown");
    shown.setAttribute("part", one || q ? "control shown narrowed" : "control shown");
    const words = [one?.name ?? (q ? "" : "Calendars"), q && `“${q}”`].join(" ").trim();
    shown.setAttribute("aria-label", `Shown: ${words}`);
    shown.replaceChildren(dots, span("words", words));
    this.$("choices").replaceChildren(
      ...[{ id: "", name: "All calendars", dot: "" }, ...cals].map((c) => {
        const choice = document.createElement("button");
        choice.type = "button";
        choice.setAttribute("part", c.id === chosen ? "choice chosen" : "choice");
        choice.setAttribute("aria-pressed", String(c.id === chosen));
        choice.setAttribute("popovertarget", "panel");
        choice.setAttribute("popovertargetaction", "hide");
        choice.dataset.calendar = c.id;
        choice.append(...(c.dot ? [span(c.dot)] : []), c.name);
        choice.addEventListener("click", () => this.look({ calendar: c.id ? Number(c.id) : null }));
        return choice;
      }),
    );
  }
  render() {
    const mode = this.field("mode") ?? "month";
    const anchor = this.field("anchor") ?? today();
    const rangeStart = this.field("range_start") ?? `${anchor}T00:00`;
    this.$("heading").textContent = rangeLabel(mode, anchor, rangeStart);
    this.syncCalendars();
    this.fillIn(this.$<HTMLInputElement>("q"), this.field("q") ?? "");
    const agenda = mode === "agenda";
    this.$("pager").hidden = !agenda;
    if (agenda) {
      const curStarts = this.field("cursor_starts") ?? "";
      this.$("cursor").textContent = curStarts ? `After ${dayAndTime(curStarts)}` : "First page";
      this.$<HTMLButtonElement>("page-prev").disabled = this.#back.length === 0;
      this.$<HTMLButtonElement>("page-next").disabled = !this.yes("has_more");
    }
  }
}
define("the-window", TheWindow);
