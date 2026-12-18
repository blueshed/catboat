import { define, template, Thing } from "catboat/thing";
const display = template(`<span part="place"></span><span part="words"></span><span part="points"></span>`);
/** One of the top 50: their place, their name and their points. */
define(
  "a-player",
  class extends Thing {
    constructor() {
      super(display);
    }
    render() {
      this.$("place").textContent = this.field("place");
      this.$("words").textContent = this.field("name");
      this.$("points").textContent = this.field("points");
    }
  },
);
