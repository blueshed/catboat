import { define, template, Thing } from "lightsail/thing";

const LABELS: Record<string, string> = { in: "Waiting", fired: "Fired", up: "Up" };
const NEXT: Record<string, [string, string]> = { in: ["Fire", "fired"], fired: ["Bump", "up"] };

const display = template(`<span part="words"></span><span part="status"></span><button part="action"></button>`);

/** A ticket on the kitchen screen: waiting to be fired, fired to be bumped, or up on the pass. */
export class ATicket extends Thing {
  static observedAttributes = ["key", "label", "status"];

  constructor() {
    super(display);
    this.$("action").addEventListener("click", () => {
      const next = NEXT[this.getAttribute("status") ?? ""];
      if (next) this.write({ status: next[1] });
    });
  }
  attributeChangedCallback() {
    const key = this.getAttribute("key") ?? "0";
    const label = this.getAttribute("label") ?? "";
    const status = this.getAttribute("status") ?? "in";
    this.style.order = String(Number(key) * 2);
    this.$("words").textContent = label ? `#${key} · ${label}` : `Order #${key}`;
    this.$("status").textContent = LABELS[status] ?? status;
    const next = NEXT[status];
    const action = this.$("action");
    action.hidden = !next;
    action.textContent = next ? next[0] : "";
  }
}
define("a-ticket", ATicket);
