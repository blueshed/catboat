import { qrDialog, showQr } from "catboat/qr";
import { asks, define, template, Thing } from "catboat/thing";

import { dayLabel, duration } from "./format.ts";

const display = template(
  `<div part="top"><input part="name" aria-label="Deck name" /><div part="actions">` +
    `<button part="link">Pocket link</button><button part="qr">QR</button>` +
    `<button part="does drop" aria-label="Delete deck" title="Delete deck">Delete</button></div></div>` +
    `<div part="sub"><input part="place" placeholder="Place (e.g. Kyoto)" aria-label="Place" />` +
    `<input part="day" placeholder="YYYY-MM-DD" aria-label="Day" />` +
    `<span part="stats"></span></div>` +
    `<input part="summary" placeholder="Short description of this deck" aria-label="Summary" />` +
    `${qrDialog("Scan on your phone for a live pocket copy — no sign-in needed.")}` +
    `${asks("Delete {name} and all its cards?", "Delete")}`,
);

/** The deck header inside `deck/<id>` (editable for members, read-only on a pocket link). */
export class TheDeck extends Thing {
  constructor() {
    super(display);
    this.setName(this.$("name"), "name");
    this.setName(this.$("place"), "place", true);
    this.setName(this.$("day"), "day", true);
    this.setName(this.$("summary"), "summary", true);
    this.$("link").addEventListener("click", () => this.copy(this.field("name") || "Deck"));
    this.$("qr").addEventListener("click", () => {
      const name = this.field("name") || "Deck";
      const href = new URL(this.field("path")!, location.origin).href;
      showQr(this.root, href, name, `QR code for ${name}`);
    });
  }
  render() {
    const editable = this.yes("edit");
    const hasLink = this.field("path") != null;
    this.nameOf(this.$("name"), editable, "name");
    this.nameOf(this.$("place"), editable, "place");
    this.nameOf(this.$("day"), editable, "day");
    this.nameOf(this.$("summary"), editable, "summary");
    this.$("link").hidden = !hasLink;
    this.$("qr").hidden = !hasLink;
    this.$("drop").hidden = !editable;

    const stops = Number(this.field("stops") ?? 0);
    const visited = Number(this.field("visited") ?? 0);
    const opts = Number(this.field("options") ?? 0);
    const mins = duration(this.field("mins"));
    const km = Number(this.field("km") ?? 0);
    const day = dayLabel(this.field("day"));
    const bits = [
      !editable ? day : "",
      `${stops} ${stops === 1 ? "stop" : "stops"}`,
      visited ? `${visited}/${stops} visited` : "",
      mins,
      km > 0 ? `~${km} km` : "",
      opts ? `${opts} ${opts === 1 ? "option" : "options"}` : "",
    ].filter(Boolean);
    this.$("stats").textContent = bits.join(" · ");
  }
}
define("the-deck", TheDeck);
