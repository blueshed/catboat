import { define, template, Thing } from "catboat/thing";
const display = template(
  `<span part="place"></span><span part="step"><button part="less" aria-label="One less">−</button><input part="points" inputmode="numeric" aria-label="My points" /><button part="more" aria-label="One more">+</button></span>`,
);
/** My score: where I stand, and my points, written where they stand or a point at a time. */
define(
  "my-score",
  class extends Thing {
    constructor() {
      super(display);
      this.counts(this.$("points"), "points");
      // added to what the store has, not to what is shown: a second tap may come before the first is answered
      this.$("less").addEventListener("click", () => this.write({ by: -1 }));
      this.$("more").addEventListener("click", () => this.write({ by: 1 }));
    }
    render() {
      const place = this.field("place");
      this.$("place").textContent = place
        ? `You're number ${place}${place === "1" ? ", the top" : ""}`
        : "You have no score yet";
      this.fillIn(this.$("points"), this.field("points") ?? "0");
    }
  },
);
