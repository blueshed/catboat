// One entry of the audit trail (`catboat/trail`), drawn: who wrote, by which hand (person or agent), what changed,
// when, and (expandable) the fields sent.
import { AGENT, define, icon, PERSON, template, Thing } from "./thing.ts";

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
  static observedAttributes = ["at", "who", "by", "via", "op", "doc", "kind", "target", "fields"];

  constructor() {
    super(display);
  }

  render() {
    const by = this.getAttribute("by") ?? "";
    const who = this.getAttribute("who") ?? "";
    const via = this.getAttribute("via") ?? "";
    const kind = this.$("kind");
    kind.innerHTML = via ? AGENT : PERSON;
    kind.setAttribute("aria-label", via ? "Agent" : "Person");
    this.$("who").textContent = by || who;
    const hand = this.$("via");
    hand.hidden = !via;
    hand.textContent = via && via !== by ? `via ${via}` : via ? "agent" : "";
    const at = this.getAttribute("at") ?? "";
    const time = this.$<HTMLTimeElement>("at");
    time.dateTime = at;
    time.title = at;
    const d = at ? new Date(at) : null;
    time.textContent =
      d && !Number.isNaN(d.getTime()) ? d.toLocaleString(undefined, { dateStyle: "short", timeStyle: "short" }) : at;
    const op = this.getAttribute("op") ?? "";
    this.$("op").textContent = OPS[op] ?? op;
    const item = this.getAttribute("kind") ?? "";
    const target = this.getAttribute("target");
    const doc = this.getAttribute("doc") ?? "";
    this.$("target").textContent = `${item}${target != null ? ` #${target}` : ""} in ${doc}`;
    const raw = this.getAttribute("fields");
    const details = this.$<HTMLDetailsElement>("fields");
    details.hidden = !raw;
    if (!raw) return;
    let pretty = raw;
    let summary = raw;
    try {
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      pretty = JSON.stringify(parsed, null, 2);
      summary = Object.keys(parsed).join(", ") || "{}";
    } catch {}
    this.$("preview").textContent = summary;
    this.$("lines").textContent = pretty;
  }
}
define("a-write", AWrite);
