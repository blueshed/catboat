import { qr } from "catboat/qr";
import { asks, define, template, Thing } from "catboat/thing";

import { dayLabel, duration } from "./format.ts";

const display = template(
  `<style>[hidden]{display:none!important}</style>` +
    `<div part="top"><input part="name" aria-label="Deck name" /><div part="actions">` +
    `<button part="link">Pocket link</button><button part="qr">QR</button>` +
    `<button part="does drop" aria-label="Delete deck" title="Delete deck">Delete</button></div></div>` +
    `<div part="sub"><input part="place" placeholder="Place (e.g. Kyoto)" aria-label="Place" />` +
    `<input part="day" placeholder="YYYY-MM-DD" aria-label="Day" />` +
    `<span part="stats"></span></div>` +
    `<input part="summary" placeholder="Short description of this deck" aria-label="Summary" />` +
    `<dialog part="qr-dialog" aria-labelledby="qr-title"><p id="qr-title" part="qr-title"></p>` +
    `<div part="qr-code"></div><p part="qr-hint">Scan on your phone for a live pocket copy — no sign-in needed.</p>` +
    `<form method="dialog" part="answers"><button part="keep" value="" autofocus>Close</button></form></dialog>` +
    `${asks("Delete {name} and all its cards?", "Delete")}`,
);

/** The deck header inside `deck/<id>` (editable for members, read-only on a pocket link). */
export class TheDeck extends Thing {
  static observedAttributes = [
    "key",
    "name",
    "place",
    "day",
    "summary",
    "stops",
    "options",
    "visited",
    "mins",
    "km",
    "edit",
    "path",
  ];

  constructor() {
    super(display);
    this.names(this.$("name"), "name");
    this.names(this.$("place"), "place", true);
    this.names(this.$("day"), "day", true);
    this.names(this.$("summary"), "summary", true);
    this.$("link").addEventListener("click", () => this.copy(this.getAttribute("name") || "Deck"));
    this.$("qr").addEventListener("click", () => {
      const name = this.getAttribute("name") || "Deck";
      const href = new URL(this.getAttribute("path")!, location.origin).href;
      this.$("qr-title").textContent = name;
      this.$("qr-code").innerHTML = qr(href, `QR code for ${name}`);
      this.$<HTMLDialogElement>("qr-dialog").showModal();
    });
  }
  render() {
    const editable = this.yes("edit");
    const hasLink = this.hasAttribute("path");
    this.named(this.$("name"), editable, "name");
    this.named(this.$("place"), editable, "place");
    this.named(this.$("day"), editable, "day");
    this.named(this.$("summary"), editable, "summary");
    this.$("link").hidden = !hasLink;
    this.$("qr").hidden = !hasLink;
    this.$("drop").hidden = !editable;

    const stops = Number(this.getAttribute("stops") ?? 0);
    const visited = Number(this.getAttribute("visited") ?? 0);
    const opts = Number(this.getAttribute("options") ?? 0);
    const mins = duration(this.getAttribute("mins"));
    const km = Number(this.getAttribute("km") ?? 0);
    const day = dayLabel(this.getAttribute("day"));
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
