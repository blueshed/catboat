import { define, drop, template, Thing } from "catboat/thing";

const display = template(
  `<span part="words"></span>` +
    `<select part="control writes chooses role" aria-label="Share role"><option value="view">Can view</option><option value="edit">Can edit</option></select>` +
    `${drop("Remove share")}`,
);

/** One share row on a calendar you own inside `calendars`: switch `view` ↔ `edit` or revoke. */
export class AShare extends Thing {
  constructor() {
    super(display);
    this.$<HTMLSelectElement>("role").addEventListener("change", (e) => {
      void this.write({ role: (e.target as HTMLSelectElement).value });
    });
  }
  render() {
    this.$("words").textContent = `${this.field("calendar_name") ?? ""}, with ${this.field("name") ?? ""}`;
    this.$<HTMLSelectElement>("role").value = this.field("role") ?? "view";
  }
}
define("a-share", AShare);
