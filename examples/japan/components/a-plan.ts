import { define, template, Thing } from "catboat/thing";

import { dayLabel, duration, MODES, to } from "./format.ts";

const display = template(
  `<a part="open row"><span part="day"></span><span part="time"></span>` +
    `<span part="mode"></span><span part="words"></span><small part="whose"></small></a>`,
);

/** One planned stop in the whole-trip `calendar` view: links straight into its deck. */
export class APlan extends Thing {
  constructor() {
    super(display);
  }
  render() {
    const modeKey = this.field("mode") ?? "see";
    const mode = MODES[modeKey] ?? MODES.see!;
    this.style.setProperty("--mode", mode.color);
    this.$<HTMLAnchorElement>("open").href = to(`deck/${this.field("deck") ?? ""}`);
    this.$("day").textContent = dayLabel(this.field("day"));
    const start = this.field("start");
    const end = this.field("end");
    this.$("time").textContent = start ? `${start}${end ? `–${end}` : ""}` : duration(this.field("mins"));
    this.$("mode").textContent = mode.label;
    this.$("words").textContent = this.field("name") ?? "";
    const deck = this.field("deck_name") ?? "";
    const area = this.field("area") ?? "";
    this.$("whose").textContent = [deck, area].filter(Boolean).join(" · ");
  }
}
define("a-plan", APlan);
