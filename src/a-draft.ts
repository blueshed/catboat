// A change, drawn: one row, for the page of an app whose views are in its store (`lightsail/views`).
import { define, drop, template, Thing } from "./thing.ts";

const display = template(
  `<span part="words"></span><small part="whose"></small>` +
    `<button part="does try" role="switch" title="Have it on my page, in place of what is everyone’s">Try</button>` +
    `<button part="does approve" title="Make it everyone’s: every page has it at once">Approve</button>` +
    drop("Take this change away") +
    `<small part="tried"></small>` +
    `<details part="draft"><summary part="names"></summary><pre part="code"></pre></details>`,
);

/** A change: what it says it does; whose it is, and the agent that wrote it; what it did on a copy of the store;
 * Try has it on my page, or not; Approve makes the version shown everyone's; × takes away one of mine; and
 * beneath, the names of its views, which open their code. */
export class ADraft extends Thing {
  static observedAttributes = ["says", "by", "via", "code", "tried", "trying", "version"];

  constructor() {
    super(display);
    this.$("try").addEventListener("click", () => this.write({ trying: this.hasAttribute("trying") ? null : 1 }));
    this.$("approve").addEventListener("click", () =>
      this.write({ approved: Number(this.getAttribute("version") ?? 1) }),
    );
  }
  attributeChangedCallback() {
    const [by, via] = [this.getAttribute("by") ?? "", this.getAttribute("via")];
    let code: Record<string, string> = {};
    try {
      code = JSON.parse(this.getAttribute("code") ?? "{}");
    } catch {}
    const names = Object.keys(code);
    this.$("words").textContent = this.getAttribute("says") || names.join(", ");
    this.$("whose").textContent = via ? `${by}, by ${via}` : by;
    this.$("tried").textContent = this.getAttribute("tried") ?? "";
    this.$("names").textContent = names.join(", ");
    this.$("code").textContent = names.map((name) => `── ${name}\n${code[name] || "(it is taken away)"}`).join("\n\n");
    this.$("try").ariaChecked = String(this.hasAttribute("trying"));
  }
}
define("a-draft", ADraft);
