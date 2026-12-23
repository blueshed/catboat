import { asks, define, drop, template, Thing } from "catboat/thing";

const display = template(
  `<input part="name head" aria-label="This list's name" /><small part="whose aside"></small>` +
    `<button part="pill share">Share</button>` +
    `<button part="pill reset" title="Untick everything on it">Reset</button>${drop("Delete this list")}` +
    asks("Delete “{name}” and everything on it?", "Delete"),
);

/** The list itself, at the head of its own doc: its name, written there by its maker, and whose it is when it's
 * another's. Its maker shares it (the page asks who with). Anyone it's shared with resets it, tapping twice, where
 * anything on it is ticked. Its maker deletes it there, asked first: it takes everything on it. */
export class TheList extends Thing {
  constructor() {
    super(display);
    this.setName(this.$("name"));
    this.$("share").addEventListener("click", () => this.dispatchEvent(new Event("share", { bubbles: true })));
    this.twice(this.$("reset"), { reset: 1 }, "Reset?");
  }
  render() {
    this.nameOf(this.$("name"), this.yes("mine"));
    const whose = this.$("whose");
    whose.hidden = this.yes("mine");
    whose.textContent = `${this.field("by")}’s`;
  }
}
define("the-list", TheList);
