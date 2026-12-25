import { asks, define, template, Thing } from "catboat/thing";

import { choices } from "../../choices.ts";

const display = template(
  `<form part="form">` +
    `<label part="field"><span>Title</span><input part="control writes title" name="title" required /></label>` +
    `<label part="field"><span>Calendar</span><select part="control writes chooses calendar" name="calendar"></select></label>` +
    `<div part="row"><label part="field"><span>Starts</span><input part="control writes starts" name="starts" type="datetime-local" required /></label>` +
    `<label part="field"><span>Ends</span><input part="control writes ends" name="ends" type="datetime-local" required /></label></div>` +
    `<label part="field"><span>Location</span><input part="control writes location" name="location" /></label>` +
    `<label part="field"><span>Notes</span><textarea part="control writes notes" name="notes" rows="3"></textarea></label>` +
    `<div part="actions"><button part="control drop" type="button">Delete</button><button part="control primary action" type="submit">Save</button></div>` +
    `</form>${asks("Delete this event?", "Delete")}`,
);

/** An open event: its form, and to be read alone where its calendar is only shared to be read. */
export class TheEvent extends Thing {
  readonly #form = this.$<HTMLFormElement>("form");

  constructor() {
    super(display);
    this.#form.addEventListener("submit", (e) => {
      e.preventDefault();
      const { calendar, ...words } = Object.fromEntries(new FormData(this.#form));
      void this.write({ ...words, calendar: Number(calendar) });
    });
  }
  /** The calendars it may go in: those here that I may write in, and its own. The page asks this again as they change. */
  syncCalendars() {
    const its = this.field("calendar")!;
    const cals = [...document.querySelectorAll<HTMLElement>("#cals > a-calendar")]
      .map((cal) => ({ id: cal.getAttribute("key")!, name: cal.dataset.name!, mine: cal.dataset.can_edit === "1" }))
      .filter((cal) => cal.mine || cal.id === its)
      .map((cal): [string, string] => [cal.id, cal.name]);
    const select = this.$<HTMLSelectElement>("calendar");
    // before they have come, its own says its name itself
    choices(select, cals.length ? cals : [[its, this.field("calendar_name")!]]);
    this.fillIn(select, its);
  }
  render() {
    this.syncCalendars();
    const mine = this.yes("can_edit");
    for (const field of this.#form.querySelectorAll<HTMLInputElement>("[name]")) {
      if (field.name !== "calendar") this.fillIn(field, this.field(field.name)!);
      field.disabled = !mine;
    }
    this.$<HTMLButtonElement>("action").disabled = !mine;
    this.$("drop").hidden = !mine;
  }
}
define("the-event", TheEvent);
