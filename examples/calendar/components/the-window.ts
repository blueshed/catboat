import { define, template, Thing } from "catboat/thing";

import { addDays, addMonths, dateLabel, dayLabel, dayOf, monday, monthLabel, today, weekLabel } from "../../days.ts";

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
    `<span part="from"></span>` +
    `<button part="control page-next" type="button">Later ›</button></div>`,
);

/** What each says it looks at, from the day it looks at. */
const HEADINGS: Record<string, (day: string) => string> = {
  month: monthLabel,
  week: (day) => weekLabel(monday(day)),
  agenda: (day) => `From ${dateLabel(day)} ${day.slice(0, 4)}`,
};

const span = (part: string, words = "") => {
  const el = Object.assign(document.createElement("span"), { textContent: words });
  el.setAttribute("part", part);
  return el;
};

/** Where this tab looks: from which day, at which calendar, for what words, and which page of the agenda. Whether it is a
 * month, a week or the agenda is chosen in the page's bar. */
export class TheWindow extends Thing {
  /** The agenda's pages before this one, to go back to. */
  #before: string[] = [];
  /** What the button and its panel last said. */
  #said = "";

  constructor() {
    super(display);
    const step = (by: number) => {
      const anchor = this.field("anchor")!;
      this.look({ anchor: this.field("mode") === "month" ? addMonths(anchor, by) : addDays(anchor, 7 * by) });
    };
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
      this.#before.push(this.field("page")!);
      void this.write({ page: this.field("next_page") });
    });
    this.$("page-prev").addEventListener("click", () => void this.write({ page: this.#before.pop()! }));
  }
  /** Another page of the agenda is read from its top. */
  protected override changed(name: string) {
    if (name === "page") scrollTo(0, 0);
  }
  /** Look somewhere else, from its first page; where it looks there already, there is nothing to write. */
  look(at: Record<string, string | number | null>) {
    if (Object.entries(at).every(([name, value]) => (this.field(name) ?? "") === String(value ?? ""))) return;
    this.#before = [];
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
    const mode = this.field("mode")!;
    this.$("heading").textContent = HEADINGS[mode]!(this.field("anchor")!);
    this.syncCalendars();
    this.fillIn(this.$<HTMLInputElement>("q"), this.field("q") ?? "");
    const agenda = mode === "agenda";
    this.$("pager").hidden = !agenda;
    if (agenda) {
      const from = this.field("page");
      this.$("from").textContent = from ? `From ${dayLabel(dayOf(from))}, ${from.slice(11, 16)}` : "First page";
      this.$<HTMLButtonElement>("page-prev").disabled = !this.#before.length;
      this.$<HTMLButtonElement>("page-next").disabled = !this.field("next_page");
    }
  }
}
define("the-window", TheWindow);
