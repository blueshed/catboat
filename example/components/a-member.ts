import { define, drop, template, Thing } from "./thing.ts";

const display = template(
  `<button part="words"></button><input part="name" aria-label="My name" hidden />` +
    `<button part="does rename" aria-label="Change my name" title="Change my name">✎</button>` +
    `<button part="does replace" aria-label="Replace this link" title="Replace this link">↻</button>${drop("Remove")}`,
);

/** A member, one row: their name copies their link, where it's mine to see; ↻ replaces it; ✎ is for my own
 * name; × removes one of those I may. */
export class AMember extends Thing {
  static observedAttributes = ["name", "path"];

  constructor() {
    super(display);
    const words = this.$("words");
    const field = this.$<HTMLInputElement>("name");
    words.addEventListener("click", () => this.copy());
    this.$("replace").addEventListener("click", () => this.write({ path: "" }));
    // my name is changed in a field that takes its place while I type
    const naming = (on: boolean) => ((field.hidden = !on), (words.hidden = on));
    this.$("rename").addEventListener("click", () => {
      this.named(field, true);
      naming(true);
      field.select();
    });
    this.names(field);
    field.addEventListener("blur", () => naming(false));
  }
  attributeChangedCallback() {
    const words = this.$<HTMLButtonElement>("words");
    words.textContent = this.getAttribute("name");
    words.disabled = !this.hasAttribute("path");
  }
}
define("a-member", AMember);
