// One entry of the audit trail (`catboat/trail`), drawn: who wrote, by which hand (person or agent), what changed,
// when, and (expandable) the fields sent.
import { AGENT, define, icon, PERSON, template, Thing } from "../../../../runtime/page/thing.ts";
import type { PatchOp } from "../../../../store/patch.ts";

const OPS: Record<string, string> = { add: "added", edit: "edited", remove: "removed" };

const display = template(
  `<span part="head">${icon(PERSON, "kind", "Person")}<span part="who"></span><small part="via" hidden></small>` +
    `<time part="at"></time></span>` +
    `<span part="what"><span part="op"></span> <code part="target"></code></span>` +
    `<details part="fields" hidden><summary part="preview"></summary><pre part="lines"></pre></details>`,
);

/** One audit trail row: person or agent icon in the member's colour, who and by which agent, op and target thing in
 * its doc, timestamp, and expandable JSON fields. */
export class AWrite extends Thing {
  constructor() {
    super(display);
  }

  render() {
    const via = this.field("via");
    const kind = this.$("kind");
    kind.innerHTML = via ? AGENT : PERSON;
    kind.setAttribute("aria-label", via ? "Agent" : "Person");
    const by = this.field("by") ?? this.field("who");
    this.$("who").textContent = by;
    const hand = this.$("via");
    hand.hidden = !via;
    hand.textContent = via === by ? "agent" : `via ${via}`;
    const time = this.$<HTMLTimeElement>("at");
    const at = this.field("at")!;
    time.dateTime = time.title = at;
    time.textContent = new Date(at).toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" });
    this.$("op").textContent = OPS[this.field("op")!]!;
    const target = this.field("target");
    this.$("target").textContent =
      `${this.field("kind")}${target == null ? "" : ` #${target}`} in ${this.field("doc")}`;
    const fields = this.field("fields");
    this.$("fields").hidden = !fields;
    if (!fields) return;
    // the fields it wrote, or a patch: the place each step of it changed
    const wrote = JSON.parse(fields) as Record<string, unknown> | PatchOp[];
    const names = Array.isArray(wrote) ? wrote.map((step) => step.path.slice(1)) : Object.keys(wrote);
    this.$("preview").textContent = names.join(", ") || "{}";
    this.$("lines").textContent = JSON.stringify(wrote, null, 2);
  }
}
define("a-write", AWrite);
