import { define, template, Thing } from "catboat/thing";
const display = template(
  `<span part="place"></span><button part="does less" aria-label="One less">−</button><input part="name" type="number" inputmode="numeric" aria-label="My points" /><button part="does more" aria-label="One more">+</button>`,
);
/** My score: where I stand, and my points, written where they stand or a point at a time. */
define(
  "my-score",
  class extends Thing {
    static observedAttributes = ["points", "place"];
    constructor() {
      super(display);
      this.counts(this.$("name"), "points");
      const by = (n) => () => this.write({ points: (this.number("points") ?? 0) + n });
      this.$("less").addEventListener("click", by(-1));
      this.$("more").addEventListener("click", by(1));
    }
    render() {
      const place = this.getAttribute("place");
      this.$("place").textContent = place
        ? `You are ${place}${place === "1" ? ", the top" : ""}`
        : "You have no score yet";
      this.fillIn(this.$("name"), this.getAttribute("points") ?? "0");
    }
  },
);
