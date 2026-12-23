import { define, drop, template, Thing } from "catboat/thing";

import { money } from "./said.ts";

const display = template(
  `<span part="words"></span>` +
    `<span part="step"><button part="less" aria-label="One fewer">−</button><span part="qty"></span>` +
    `<button part="more" aria-label="One more">+</button></span>` +
    `<span part="subtotal"></span>${drop("Void line")}`,
);

/** One dish on an order: its name, quantity, and subtotal; front of house adjusts or voids it before it is fired. */
export class AnOrderLine extends Thing {
  constructor() {
    super(display);
    this.$("less").addEventListener("click", () => {
      const qty = this.number("qty") ?? 1;
      void this.write(qty > 1 ? { qty: qty - 1 } : null);
    });
    this.$("more").addEventListener("click", () => {
      const qty = this.number("qty") ?? 1;
      void this.write({ qty: qty + 1 });
    });
  }
  render() {
    this.$("words").textContent = this.field("name");
    this.$("qty").textContent = this.field("qty");
    this.$("subtotal").textContent = money(this.field("subtotal"));
  }
}
define("an-order-line", AnOrderLine);
