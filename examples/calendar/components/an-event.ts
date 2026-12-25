import { define, template, Thing } from "catboat/thing";

import { dayLabel, dayOf } from "../../days.ts";

const display = template(
  `<a part="open row"><span part="day"></span><span part="when"></span><span part="dot"></span>` +
    `<span part="title"></span><span part="cal"></span><span part="place"></span></a>`,
);

/** An event in the agenda: a row that opens it. In a month or a week the page draws it in its days. */
export class AnEvent extends Thing {
  constructor() {
    super(display);
  }
  render() {
    const starts = this.field("starts")!;
    const ends = this.field("ends")!;
    const [from, to] = [dayOf(starts), dayOf(ends)];
    this.$<HTMLAnchorElement>("open").href = `#/event/${this.getAttribute("key")}`;
    this.$("day").textContent = dayLabel(from);
    this.$("when").textContent = `${starts.slice(11)}–${from === to ? ends.slice(11) : dayLabel(to)}`;
    this.$("title").textContent = this.field("title");
    this.$("cal").textContent = this.field("calendar_name");
    this.$("place").textContent = this.field("location");
  }
}
define("an-event", AnEvent);
