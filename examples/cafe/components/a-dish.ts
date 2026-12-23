import { asks, define, drop, template, Thing } from "catboat/thing";

import { money } from "./said.ts";

const display = template(
  `<button part="words"></button><input part="name" aria-label="Dish name" hidden />` +
    `<button part="does rename" aria-label="Rename dish" title="Rename dish">✎</button>${drop("Remove dish")}` +
    `<button part="price" title="Change price"></button><input part="pence" inputmode="numeric" aria-label="Dish price in pence" hidden />` +
    `<input part="count" inputmode="numeric" aria-label="Dish count" /><span part="left"></span>` +
    asks("Take {name} off the menu?", "Remove"),
);

/** A dish on the menu: its name asks the page to add one to the open order; name (✎), price (in pence) and count
 * are editable by front of house and kitchen alike, and none left is 86’d; × takes it off the menu, asked first. */
export class ADish extends Thing {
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
      this.nameOf(nameField, true);
      naming(true);
      nameField.select();
    });
    this.setName(nameField);
    nameField.addEventListener("blur", () => naming(false));

    const pricing = (on: boolean) => ((penceField.hidden = !on), (priceButton.hidden = on));
    priceButton.addEventListener("click", () => {
      penceField.value = this.field("price") ?? "0";
      pricing(true);
      penceField.select();
    });
    penceField.addEventListener("blur", () => pricing(false));

    this.counts(penceField, "price");
    this.counts(this.$("count"), "count");
  }
  render() {
    const name = this.field("name") ?? "";
    const count = this.field("count") ?? "0";
    this.$("words").textContent = name;
    this.$("price").textContent = money(this.field("price"));
    const field = this.$<HTMLInputElement>("count");
    this.fillIn(field, count);
    field.setAttribute("aria-label", `${name} count`);
    field.size = count.length;
    this.$("left").textContent = count === "0" ? "86’d" : "left";
  }
}
define("a-dish", ADish);
