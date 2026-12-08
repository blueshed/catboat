import { define, template, Thing } from "./thing.ts";

const display = template(
  `<input part="name" aria-label="This list's name" /><small part="whose"></small><button part="does delete" aria-label="Delete this list" title="Delete this list">×</button>`,
);

/** The list itself, at the head of its own document: its name, written there by its maker, and whose it is.
 * Its maker deletes it there, asked once: it takes everything on it. */
export class TheList extends Thing {
  static observedAttributes = ["name", "by", "mine"];

  constructor() {
    super(display);
    this.names(this.$("name"));
    this.$("delete").addEventListener("click", () => {
      if (confirm(`Delete “${this.getAttribute("name")}” and everything on it?`)) this.write(null);
    });
  }
  attributeChangedCallback() {
    this.named(this.$("name"), this.getAttribute("mine") === "1");
    this.$("whose").textContent = `${this.getAttribute("by")}’s`;
  }
}
define("the-list", TheList);
