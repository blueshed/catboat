import { asks, define, drop, template, Thing } from "lightsail/thing";

import { money } from "./money.ts";

const display = template(
  `<button part="words"></button><input part="name" aria-label="Dish name" hidden />` +
    `<button part="price" title="Change price"></button><input part="pence" type="number" min="0" aria-label="Dish price in pence" hidden />` +
    `<input part="count" type="number" min="0" aria-label="Dish count" />` +
    `<span part="eighty-six" hidden>86’d</span>` +
    `<button part="does rename" aria-label="Rename dish" title="Rename dish">✎</button>${drop("Remove dish")}` +
    asks("Take {name} off the menu?", "Remove"),
);

/** A dish on the menu: its name asks the page to add one to the open order; name (✎), price (in pence) and count
 * are editable by front of house and kitchen alike; × takes it off the menu, asked first. */
export class ADish extends Thing {
  static observedAttributes = ["name", "price", "count"];

  constructor() {
    super(display);
    const words = this.$("words");
    const nameField = this.$<HTMLInputElement>("name");
    const priceButton = this.$("price");
    const penceField = this.$<HTMLInputElement>("pence");
    words.addEventListener("click", () =>
      this.dispatchEvent(
        new CustomEvent("add-dish", { detail: { dish: Number(this.getAttribute("key")) }, bubbles: true }),
      ),
    );
    const naming = (on: boolean) => ((nameField.hidden = !on), (words.hidden = on));
    this.$("rename").addEventListener("click", () => {
      this.named(nameField, true);
      naming(true);
      nameField.select();
    });
    this.names(nameField);
    nameField.addEventListener("blur", () => naming(false));

    const pricing = (on: boolean) => ((penceField.hidden = !on), (priceButton.hidden = on));
    priceButton.addEventListener("click", () => {
      penceField.value = this.getAttribute("price") ?? "0";
      pricing(true);
      penceField.select();
    });
    penceField.addEventListener("blur", () => pricing(false));

    this.counts(penceField, "price");
    this.counts(this.$("count"), "count");
  }
  render() {
    const name = this.getAttribute("name") ?? "";
    const count = this.getAttribute("count") ?? "0";
    this.$("words").textContent = name;
    this.$("price").textContent = money(this.getAttribute("price"));
    const field = this.$<HTMLInputElement>("count");
    this.fillIn(field, count);
    field.setAttribute("aria-label", `${name} count`);
    this.$("eighty-six").hidden = count !== "0";
  }
}
define("a-dish", ADish);
