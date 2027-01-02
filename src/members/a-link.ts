// `<a-link>`: a link that a member made for an agent, as one row of the members' list. Only the member who made it is shown it.
import { AGENT, asks, COPY, define, drop, icon, template, Thing } from "../page/thing.ts";

const display = template(
  `${icon(AGENT, "kind", "Agent")}<button part="words"></button>` +
    `<button part="does copy" aria-label="Copy this link" title="Copy this link">${icon(COPY, "copy-icon")}</button>` +
    `<button part="does replace" aria-label="Replace this link" title="Replace this link">↻</button>${drop("Remove")}` +
    `<label part="ends" title="The last day this link opens: none, and it doesn’t end">until <input part="until" type="date" /></label>` +
    asks("Delete the link “{name}”? An agent using it is shut out.", "Delete"),
);

/** Its name copies the link, as the button beside it does, ↻ replaces it, and × deletes it, after asking. Beneath them is the
 * last day it works. */
export class ALink extends Thing {
  constructor() {
    super(display);
    for (const copies of ["words", "copy"]) this.$(copies).addEventListener("click", () => this.copy());
    this.$("replace").addEventListener("click", () => void this.write({ replace: 1 }));
    // it works until the end of that day, in UTC. With no day, it doesn't end
    const until = this.$<HTMLInputElement>("until");
    until.addEventListener("change", () => void this.write({ until: until.value ? `${until.value}T23:59:59Z` : null }));
  }
  render() {
    this.$("words").textContent = this.field("name");
    this.fillIn(this.$<HTMLInputElement>("until"), (this.field("until") ?? "").slice(0, 10));
  }
}
define("a-link", ALink);
