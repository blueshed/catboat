import { define, template, Thing } from "catboat/thing";

import { dayLabel, duration, MODES, to } from "./format.ts";

const display = template(
  `<a part="open row"><span part="day"></span><span part="time"></span>` +
    `<span part="mode"></span><span part="words"></span><small part="whose"></small></a>`,
);

/** One planned stop in the whole-trip `calendar` view: links straight into its deck. */
export class APlan extends Thing {
  static observedAttributes = ["deck", "deck_name", "name", "mode", "day", "start", "end", "mins", "area", "done"];

  constructor() {
    super(display);
  }
  render() {
    const modeKey = this.getAttribute("mode") ?? "see";
    const mode = MODES[modeKey] ?? MODES.see!;
    this.style.setProperty("--mode", mode.color);
    this.$<HTMLAnchorElement>("open").href = to(`deck/${this.getAttribute("deck") ?? ""}`);
    this.$("day").textContent = dayLabel(this.getAttribute("day"));
    const start = this.getAttribute("start");
    const end = this.getAttribute("end");
    this.$("time").textContent = start ? `${start}${end ? `–${end}` : ""}` : duration(this.getAttribute("mins"));
    this.$("mode").textContent = mode.label;
    this.$("words").textContent = this.getAttribute("name") ?? "";
    const deck = this.getAttribute("deck_name") ?? "";
    const area = this.getAttribute("area") ?? "";
    this.$("whose").textContent = [deck, area].filter(Boolean).join(" · ");
  }
}
define("a-plan", APlan);
