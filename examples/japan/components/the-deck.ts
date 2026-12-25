import { qrDialog, showQr } from "catboat/qr";
import { asks, define, template, Thing } from "catboat/thing";

import { deckDay, dotted, sums } from "./format.ts";

const display = template(
  `<div part="top"><input part="writes name" aria-label="Deck name" /><div part="actions">` +
    `<button part="control link">Pocket link</button><button part="control qr">QR</button>` +
    `<button part="control drop" aria-label="Delete deck" title="Delete deck">Delete</button></div></div>` +
    `<div part="sub"><input part="writes place" placeholder="Place (e.g. Kyoto)" aria-label="Place" />` +
    `<input part="writes day" type="date" aria-label="Day" />` +
    `<span part="stats"></span></div>` +
    `<textarea part="writes summary" rows="1" placeholder="Short description of this deck" aria-label="Summary"></textarea>` +
    `${qrDialog("Scan on your phone for a live pocket copy — no sign-in needed.")}` +
    `${asks("Delete {name} and all its cards?", "Delete")}`,
);

/** The head of an open deck: written where it stands by a member, and only read by whoever has its pocket link. */
export class TheDeck extends Thing {
  constructor() {
    super(display);
    this.setName(this.$("name"), "name");
    for (const field of ["place", "day", "summary"]) this.setName(this.$(field), field, true);
    this.$("link").addEventListener("click", () => this.copy(this.field("name")));
    this.$("qr").addEventListener("click", () => {
      const name = this.field("name")!;
      showQr(this.root, new URL(this.field("path")!, location.origin).href, name, `QR code for ${name}`);
    });
  }
  render() {
    const mine = this.yes("edit");
    for (const field of ["name", "place", "day", "summary"]) this.nameOf(this.$(field), mine, field);
    // who only reads it reads the day in words, beside what it comes to
    this.$("day").hidden = !mine;
    this.$("stats").textContent = dotted(!mine && deckDay(this.dataset), sums(this.dataset));
    this.$("link").hidden = this.$("qr").hidden = this.field("path") == null;
    this.$("drop").hidden = !mine;
  }
}
define("the-deck", TheDeck);
