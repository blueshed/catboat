import { define, template, Thing } from "catboat/thing";

import { dayLabel, duration, to } from "./format.ts";

const display = template(
  `<a part="open row"><div part="thumb"><img part="pic" alt="" loading="lazy" hidden /></div>` +
    `<div part="body"><div part="head"><span part="words"></span><small part="day"></small></div>` +
    `<p part="summary"></p><div part="meta"></div></div></a>`,
);

/** One travel deck in the `decks` list: cover thumbnail, title, date, summary and live stop/time/km pills. */
export class ADeck extends Thing {
  constructor() {
    super(display);
  }
  render() {
    const key = this.getAttribute("key") ?? "";
    this.$<HTMLAnchorElement>("open").href = to(`deck/${key}`);
    this.$("words").textContent = this.field("name") ?? "";
    const place = this.field("place") ?? "";
    const day = dayLabel(this.field("day"));
    this.$("day").textContent = [place, day].filter(Boolean).join(" · ");
    const summary = this.field("summary") ?? "";
    const sumEl = this.$("summary");
    sumEl.textContent = summary;
    sumEl.hidden = !summary;

    const stops = Number(this.field("stops") ?? 0);
    const opts = Number(this.field("options") ?? 0);
    const visited = Number(this.field("visited") ?? 0);
    const mins = duration(this.field("mins"));
    const km = Number(this.field("km") ?? 0);
    const bits = [
      `${stops} ${stops === 1 ? "stop" : "stops"}`,
      visited ? `${visited} done` : "",
      mins,
      km > 0 ? `${km} km` : "",
      opts ? `+${opts} opt` : "",
    ].filter(Boolean);
    this.$("meta").textContent = bits.join(" · ");

    const file = this.field("file");
    const cover = file ? this.doc.href(file) : this.field("cover");
    const img = this.$<HTMLImageElement>("pic");
    img.hidden = !cover;
    if (cover) img.src = cover;
    else img.removeAttribute("src");
  }
}
define("a-deck", ADeck);
