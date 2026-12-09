// A link a member made for an agent, drawn: one row, as a member's is. An app whose members are lightsail's
// (`lightsail/members`) takes it by importing it.
import { AGENT, asks, define, drop, icon, template, Thing } from "./thing.ts";

const display = template(
  `${icon(AGENT, "kind", "Agent")}<button part="words"></button>` +
    `<button part="does replace" aria-label="Replace this link" title="Replace this link">↻</button>${drop("Remove")}` +
    `<label part="ends" title="The last day this link opens: none, and it doesn’t end">until <input part="until" type="date" /></label>` +
    asks("Delete the link “{name}”? An agent using it is shut out.", "Delete"),
);

/** A link I made for an agent, begun with a robot in my colour: its name copies it; ↻ replaces it; × takes it
 * away, asked first; and beneath, the last day it opens (none: it doesn't end). */
export class ALink extends Thing {
  static observedAttributes = ["name", "until"];

  constructor() {
    super(display);
    this.$("words").addEventListener("click", () => this.copy());
    this.$("replace").addEventListener("click", () => this.write({ path: "" }));
    // it ends as that day does, by the world's clock; cleared, it doesn't end
    const until = this.$<HTMLInputElement>("until");
    until.addEventListener("change", () => this.write({ until: until.value ? `${until.value}T23:59:59Z` : null }));
  }
  attributeChangedCallback() {
    this.$("words").textContent = this.getAttribute("name");
    this.$<HTMLInputElement>("until").value = (this.getAttribute("until") ?? "").slice(0, 10);
  }
}
define("a-link", ALink);
