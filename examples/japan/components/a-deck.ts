import { define, template, Thing } from "catboat/thing";

import { deckDay, dotted, sums, to } from "./format.ts";

const display = template(
  `<a part="open row"><div part="thumb"><img part="pic" alt="" loading="lazy" hidden /></div>` +
    `<div part="body"><div part="head"><span part="words"></span><small part="day"></small></div>` +
    `<p part="summary"></p><div part="meta"></div></div></a>`,
);

/** A deck in the list of them: its picture, name, place and day, and what it comes to. */
export class ADeck extends Thing {
  constructor() {
    super(display);
  }
  render() {
    this.$<HTMLAnchorElement>("open").href = to(`deck/${this.getAttribute("key")}`);
    this.$("words").textContent = this.field("name");
    this.$("day").textContent = dotted(this.field("place"), deckDay(this.dataset));
    this.$("summary").textContent = this.field("summary");
    this.$("meta").textContent = sums(this.dataset);
    const file = this.field("file");
    const cover = file ? this.doc.href(file) : this.field("cover");
    const pic = this.$<HTMLImageElement>("pic");
    pic.hidden = !cover;
    if (cover) pic.src = cover;
  }
}
define("a-deck", ADeck);
