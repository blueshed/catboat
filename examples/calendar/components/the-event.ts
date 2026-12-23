import { asks, define, template, text, Thing } from "catboat/thing";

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

/** Single event editor (`event/<id>`): moving `starts`/`ends` updates every open tab window live. */
export class TheEvent extends Thing {
  constructor() {
    super(display);
    this.$<HTMLFormElement>("form").addEventListener("submit", (e) => {
      e.preventDefault();
      const data = new FormData(e.currentTarget as HTMLFormElement);
      void this.write({
        title: text(data, "title"),
        calendar: Number(data.get("calendar")),
        starts: text(data, "starts"),
        ends: text(data, "ends"),
        location: text(data, "location"),
        notes: text(data, "notes"),
      });
    });
  }
  /** Populate calendar `<select>` options from visible editable calendars (re-called by `page.ts` when `#cals` updates). */
  syncCalendars() {
    const select = this.$<HTMLSelectElement>("calendar");
    const current = this.field("calendar") ?? "";
    const cals = [...document.querySelectorAll("#cals > a-calendar")];
    const items = cals.length
      ? cals.map((el) => ({
          id: el.getAttribute("key") ?? "",
          name: el.getAttribute("data-name") ?? "",
          canEdit: el.getAttribute("data-can_edit") === "1",
        }))
      : [{ id: current, name: this.field("calendar_name") ?? "", canEdit: this.yes("can_edit") }];
    const sig = items.map((c) => `${c.id}:${c.name}:${c.canEdit}`).join("|");
    if (select.dataset.sig !== sig) {
      select.dataset.sig = sig;
      const was = select.value;
      select.replaceChildren(
        ...items
          .filter((c) => c.canEdit || c.id === current)
          .map((c) => Object.assign(document.createElement("option"), { value: c.id, textContent: c.name })),
      );
      select.value = was;
    }
    this.fillIn(select, current);
  }
  render() {
    const editable = this.yes("can_edit");
    this.fillIn(this.$<HTMLInputElement>("title"), this.field("title") ?? "");
    this.fillIn(this.$<HTMLInputElement>("starts"), this.field("starts") ?? "");
    this.fillIn(this.$<HTMLInputElement>("ends"), this.field("ends") ?? "");
    this.fillIn(this.$<HTMLInputElement>("location"), this.field("location") ?? "");
    this.fillIn(this.$<HTMLTextAreaElement>("notes"), this.field("notes") ?? "");
    this.syncCalendars();
    for (const part of ["title", "calendar", "starts", "ends", "location", "notes", "action"] as const)
      this.$<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement | HTMLButtonElement>(part).disabled = !editable;
    this.$("drop").hidden = !editable;
  }
}
define("the-event", TheEvent);
