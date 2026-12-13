import { define, template, Thing } from "catboat/thing";

import { dayLabel, duration, to } from "./format.ts";

const display = template(
  `<style>[hidden]{display:none!important}</style>` +
    `<a part="open row"><div part="thumb"><img part="pic" alt="" loading="lazy" hidden /></div>` +
    `<div part="body"><div part="head"><span part="words"></span><small part="day"></small></div>` +
    `<p part="summary"></p><div part="meta"></div></div></a>`,
);

/** One travel deck in the `decks` list: cover thumbnail, title, date, summary and live stop/time/km pills. */
export class ADeck extends Thing {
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
    "cover",
    "file",
  ];

  constructor() {
    super(display);
  }
  render() {
    const key = this.getAttribute("key") ?? "";
    this.$<HTMLAnchorElement>("open").href = to(`deck/${key}`);
    this.$("words").textContent = this.getAttribute("name") ?? "";
    const place = this.getAttribute("place") ?? "";
    const day = dayLabel(this.getAttribute("day"));
    this.$("day").textContent = [place, day].filter(Boolean).join(" · ");
    const summary = this.getAttribute("summary") ?? "";
    const sumEl = this.$("summary");
    sumEl.textContent = summary;
    sumEl.hidden = !summary;

    const stops = Number(this.getAttribute("stops") ?? 0);
    const opts = Number(this.getAttribute("options") ?? 0);
    const visited = Number(this.getAttribute("visited") ?? 0);
    const mins = duration(this.getAttribute("mins"));
    const km = Number(this.getAttribute("km") ?? 0);
    const bits = [
      `${stops} ${stops === 1 ? "stop" : "stops"}`,
      visited ? `${visited} done` : "",
      mins,
      km > 0 ? `${km} km` : "",
      opts ? `+${opts} opt` : "",
    ].filter(Boolean);
    this.$("meta").textContent = bits.join(" · ");

    const file = this.getAttribute("file");
    const cover = file ? this.doc.href(file) : this.getAttribute("cover");
    const img = this.$<HTMLImageElement>("pic");
    img.hidden = !cover;
    if (cover) img.src = cover;
    else img.removeAttribute("src");
  }
}
define("a-deck", ADeck);
