import { AGENT, asks, define, drop, icon, template, Thing } from "lightsail/thing";

const display = template(
  `${icon(AGENT, "kind", "Agent")}<button part="words"></button><button part="does replace" aria-label="Replace this link" title="Replace this link">↻</button>${drop("Remove")}` +
    asks("Delete the link “{name}”? An agent using it is shut out.", "Delete"),
);

/** A link I made for an agent, one row as a member's is, begun with a robot in my colour: its name copies it, ↻ replaces it, × takes it away, asked first. */
export class ALink extends Thing {
  static observedAttributes = ["name"];

  constructor() {
    super(display);
    this.$("words").addEventListener("click", () => this.copy());
    this.$("replace").addEventListener("click", () => this.write({ path: "" }));
  }
  attributeChangedCallback() {
    this.$("words").textContent = this.getAttribute("name");
  }
}
define("a-link", ALink);
