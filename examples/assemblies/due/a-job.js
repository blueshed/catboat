import { define, drop, template, Thing } from "catboat/thing";

const display = template(`<label part="row"><input part="done" type="checkbox"><span part="words"></span></label>
  <form part="day"><input part="due" type="date" aria-label="Due"><button part="does">Set</button></form>
  <small part="by"></small>${drop("Take it away")}`);

/** A job: ticked by anyone, given a day by anyone, taken away by who added it. */
class AJob extends Thing {
  constructor() {
    super(display);
    this.$("done").addEventListener("change", async (e) => {
      if (await this.write({ done: Number(e.target.checked) })) this.render();
    });
    // a date being typed changes at each digit of its year, so it is written once, when it is set
    this.$("day").addEventListener("submit", (e) => {
      e.preventDefault();
      this.write({ due: this.$("due").value || null });
    });
  }
  render() {
    this.$("words").textContent = this.field("words");
    this.$("by").textContent = this.field("by") ?? "";
    this.$("done").checked = this.yes("done");
    this.fillIn(this.$("due"), this.field("due") ?? "");
  }
}
define("a-job", AJob);
