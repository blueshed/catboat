import { define, drop, template, Thing } from "catboat/thing";
const display = template(
  `<span part="when"></span><span part="by"></span><span part="clash">clashes</span>${drop("Take the booking away")}`,
);
const day = new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
const time = new Intl.DateTimeFormat(undefined, { hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
/** A wall clock, `2027-01-04T09:00`, read as itself: its figures are said as they are, in no one's zone. */
const at = (wall) => new Date(`${wall}:00Z`);
/** A booking: its day and hours, who booked it, and whether it clashes with another; mine to take away. */
define(
  "a-booking",
  class extends Thing {
    static observedAttributes = ["starts", "ends", "by", "mine", "clash"];
    constructor() {
      super(display);
    }
    render() {
      const [s, e] = [at(this.getAttribute("starts")), at(this.getAttribute("ends"))];
      const same = day.format(s) === day.format(e);
      this.$("when").textContent =
        `${day.format(s)} ${time.format(s)}–${same ? "" : `${day.format(e)} `}${time.format(e)}`;
      this.$("by").textContent = this.getAttribute("by");
    }
  },
);
