import { define, template, Thing } from "catboat/thing";

const display = template(
  `<a part="open row"><span part="dot"></span><span part="when"></span>` +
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
    const sameDay = starts.slice(0, 10) === ends.slice(0, 10);
    this.$<HTMLAnchorElement>("open").href = `#/event/${key}`;
    this.$("when").textContent = sameDay
      ? `${starts.replace("T", " ")}–${ends.slice(11)}`
      : `${starts.replace("T", " ")} → ${ends.replace("T", " ")}`;
    this.$("title").textContent = this.field("title") ?? "";
    this.$("cal").textContent = this.field("calendar_name") ?? "";
    const place = this.field("location") ?? "";
    this.$("place").textContent = place;
    this.$("place").hidden = !place;
  }
}
define("an-event", AnEvent);
