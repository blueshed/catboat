import { define, template, Thing } from "catboat/thing";

const display = template(`<span part="qty"></span><span part="words"></span>`);

/** A line of a ticket on the kitchen screen, ordered immediately beneath its ticket. */
export class ATicketLine extends Thing {
  constructor() {
    super(display);
  }
  render() {
    this.style.order = String((this.number("ticket") ?? 0) * 2 + 1);
    this.$("qty").textContent = `${this.field("qty") ?? 1}×`;
    this.$("words").textContent = this.field("name");
  }
}
define("a-ticket-line", ATicketLine);
