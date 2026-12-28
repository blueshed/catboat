// A cell, as a card that any page places: its front shows it, and Edit turns it over to its back, where it is changed.
//
//   <the-cell name="guests"></the-cell>        the member's own cell, read and written in their `cells` doc
//   <the-cell name="wind" of="2"></the-cell>   member 2's, as they share it: its front alone
//
//   card/cards.ts         the list of cards, and turning one over (`the-cells` shows the member's every cell so)
//   card/cell-card.ts     a card's front
//   card/cell-views.ts    the ways a value shows (`show-<way>`); a page adds its own by defining one
//   edit/cell-form.ts     a card's back
//   edit/cell-editors.ts  how each kind of cell is written (`edit-<kind>`)
import { define } from "../../../runtime/page/thing.ts";
import { Cards } from "./card/cards.ts";

export { Cards } from "./card/cards.ts";
export type { Cell } from "./card/cell-kinds.ts";

const HTML = `<style>:host { display: block; }</style>
<ul id="cells"></ul>
<p id="none" hidden><span id="missing"></span> <button id="add" type="button" class="does">Add it</button></p>
<p id="why" role="status"></p>`;

/** One cell, by its name: the member's own, or, `of` a member, theirs as they share it. */
export class TheCell extends Cards {
  static readonly observedAttributes = ["name", "of"];

  constructor() {
    super(HTML);
    this.$("add").addEventListener("click", () => this.editing(undefined, this.getAttribute("name")!));
  }

  connectedCallback() {
    const of = this.getAttribute("of");
    const name = of ? `cells/${of}` : "cells";
    if (this.doc) this.doc.setAttribute("doc", name);
    else this.doc = this.opened(name, () => this.#draw());
    this.#draw();
  }

  disconnectedCallback() {
    this.clear();
  }

  attributeChangedCallback() {
    if (this.isConnected) this.connectedCallback();
  }

  #draw() {
    if (!this.doc || !this.isConnected) return;
    const cells = this.told(this.doc).filter((cell) => cell.name === this.getAttribute("name"));
    this.list(this.#isAnothers ? cells.map((cell) => ({ ...cell, by: "" })) : cells);
  }

  protected empty(none: boolean) {
    // until the doc has come (it then has a `rev`), a cell isn't known to be missing
    this.$("none").hidden = !none || !this.doc?.hasAttribute("rev");
    this.$("missing").textContent =
      `${this.getAttribute("name")} ${this.#isAnothers ? "isn't shared with you." : "isn't there yet."}`;
    this.$("add").hidden = this.#isAnothers;
  }

  get #isAnothers() {
    return this.hasAttribute("of");
  }
}
define("the-cell", TheCell);
