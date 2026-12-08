import { define, drop, template, Thing } from "lightsail/thing";

import { money } from "./money.ts";

const display = template(
  `<span part="words"></span>` +
    `<button part="does less" aria-label="One fewer">−</button>` +
    `<span part="qty"></span>` +
    `<button part="does more" aria-label="One more">+</button>` +
    `<span part="subtotal"></span>${drop("Void line")}`,
);

/** One dish on an order: its name, quantity, and subtotal; front of house adjusts or voids it before it is fired. */
export class AnOrderLine extends Thing {
  static observedAttributes = ["name", "qty", "subtotal"];

  constructor() {
    super(display);
    this.$("less").addEventListener("click", () => {
      const qty = Number(this.getAttribute("qty") ?? 1);
      this.write(qty > 1 ? { qty: qty - 1 } : null);
    });
    this.$("more").addEventListener("click", () => {
      const qty = Number(this.getAttribute("qty") ?? 1);
      this.write({ qty: qty + 1 });
    });
  }
  attributeChangedCallback() {
    this.$("words").textContent = this.getAttribute("name");
    this.$("qty").textContent = this.getAttribute("qty");
    this.$("subtotal").textContent = money(this.getAttribute("subtotal"));
  }
}
define("an-order-line", AnOrderLine);
