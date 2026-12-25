import { asks, define, drop, template, Thing } from "catboat/thing";

const COLOURS = ["Terracotta", "Violet", "Teal", "Rose", "Blue", "Amber"];
const options = COLOURS.map((name, n) => `<option value="${n + 1}">${name}</option>`).join("");

const display = template(
  `<span part="swatch"></span>` +
    `<input part="name" aria-label="Calendar name" />` +
    `<select part="control writes chooses colour" aria-label="Calendar colour">${options}</select>` +
    `<span part="meta"></span>` +
    `${drop("Delete calendar")}${asks("Delete {name} and all its events?", "Delete")}`,
);

/** One calendar row inside `calendars`: owners rename, recolour, or delete; shared members read its badge. */
export class ACalendar extends Thing {
  constructor() {
    super(display);
    this.setName(this.$("name"), "name");
    this.$<HTMLSelectElement>("colour").addEventListener("change", (e) => {
      void this.write({ colour: Number((e.target as HTMLSelectElement).value) });
    });
  }
  render() {
    const mine = this.yes("mine");
    this.nameOf(this.$("name"), mine, "name");
    const colour = this.$<HTMLSelectElement>("colour");
    colour.value = this.field("colour") ?? "1";
    colour.disabled = !mine;
    this.$("drop").hidden = !mine;
    const count = Number(this.field("event_count") ?? 0);
    const shares = Number(this.field("shared_count") ?? 0);
    const role = mine
      ? shares
        ? `Shared with ${shares}`
        : "Private"
      : `${this.field("owner_name") ?? ""} · ${this.yes("can_edit") ? "can edit" : "view only"}`;
    this.$("meta").textContent = `${role} · ${count.toLocaleString("en-GB")} ${count === 1 ? "event" : "events"}`;
  }
}
define("a-calendar", ACalendar);
