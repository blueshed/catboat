import { define, template, Thing } from "catboat/thing";

import { shortDay } from "./format.ts";

const display = template(
  `<a part="open row"><span part="day"></span><span part="when"></span><span part="dot"></span>` +
    `<span part="title"></span><span part="cal"></span><span part="place"></span></a>`,
);

/** One event row in `window/<tab>`: links to `#/event/<id>` for full details or editing. */
export class AnEvent extends Thing {
  constructor() {
    super(display);
  }
  render() {
    const key = this.getAttribute("key") ?? "";
    const starts = this.field("starts") ?? "";
    const ends = this.field("ends") ?? "";
    const [from, to] = [starts.slice(0, 10), ends.slice(0, 10)];
    this.$<HTMLAnchorElement>("open").href = `#/event/${key}`;
    this.$("day").textContent = shortDay(from);
    this.$("when").textContent = `${starts.slice(11)}–${from === to ? ends.slice(11) : shortDay(to)}`;
    this.$("title").textContent = this.field("title") ?? "";
    this.$("cal").textContent = this.field("calendar_name") ?? "";
    this.$("place").textContent = this.field("location") ?? "";
  }
}
define("an-event", AnEvent);
