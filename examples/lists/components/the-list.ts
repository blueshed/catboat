import { asks, define, drop, template, Thing } from "lightsail/thing";

const display = template(
  `<input part="name" aria-label="This list's name" /><small part="whose"></small>` +
    `<button part="does reset" title="Untick everything on it">Reset</button>${drop("Delete this list")}` +
    asks("Delete “{name}” and everything on it?", "Delete"),
);

/** The list itself, at the head of its own doc: its name, written there by its maker, and whose it is. Anyone
 * it's shared with resets it, tapping twice, where anything on it is ticked. Its maker deletes it there, asked
 * first: it takes everything on it. */
export class TheList extends Thing {
  static observedAttributes = ["name", "by", "mine"];

  constructor() {
    super(display);
    this.names(this.$("name"));
    this.twice(this.$("reset"), { reset: 1 }, "Reset?");
  }
  render() {
    this.named(this.$("name"), this.getAttribute("mine") === "1");
    this.$("whose").textContent = `${this.getAttribute("by")}’s`;
  }
}
define("the-list", TheList);
