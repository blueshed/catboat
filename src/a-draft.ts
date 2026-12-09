// A draft of a view, drawn: one row, for the page of an app whose views are in its store (`lightsail/views`).
import { define, drop, template, Thing } from "./thing.ts";

const display = template(
  `<span part="words"></span><small part="whose"></small>` +
    `<button part="does try" role="switch" title="Have it on my page, in place of what is everyone’s">Try</button>` +
    `<button part="does approve" title="Make it everyone’s: every page has it at once">Approve</button>` +
    drop("Take this draft away") +
    `<details part="draft"><summary part="says"></summary><pre part="code"></pre></details>`,
);

/** A draft: its name; whose it is, and the agent that wrote it; Try has it on my page, or not; Approve makes
 * it everyone's; × takes away one of mine; and beneath, what it says it does, which opens its code. */
export class ADraft extends Thing {
  static observedAttributes = ["name", "by", "via", "says", "code", "trying"];

  constructor() {
    super(display);
    this.$("try").addEventListener("click", () => this.write({ trying: this.hasAttribute("trying") ? null : 1 }));
    this.$("approve").addEventListener("click", () => this.write({ approved: 1 }));
  }
  attributeChangedCallback() {
    const [by, via] = [this.getAttribute("by") ?? "", this.getAttribute("via")];
    this.$("words").textContent = this.getAttribute("name");
    this.$("whose").textContent = via ? `${by}, by ${via}` : by;
    this.$("says").textContent = this.getAttribute("says") || "What it is";
    this.$("code").textContent = this.getAttribute("code") || "(it is taken away)";
    this.$("try").ariaChecked = String(this.hasAttribute("trying"));
  }
}
define("a-draft", ADraft);
