import { define, template, Thing } from "lightsail/thing";

const display = template(`<span part="qty"></span><span part="words"></span>`);

/** A line of a ticket on the kitchen screen, ordered immediately beneath its ticket. */
export class ATicketLine extends Thing {
  static observedAttributes = ["ticket", "name", "qty"];

  constructor() {
    super(display);
  }
  attributeChangedCallback() {
    this.style.order = String(Number(this.getAttribute("ticket") ?? 0) * 2 + 1);
    this.$("qty").textContent = `${this.getAttribute("qty") ?? 1}×`;
    this.$("words").textContent = this.getAttribute("name");
  }
}
define("a-ticket-line", ATicketLine);
