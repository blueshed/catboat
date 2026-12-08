import { define, drop, template, Thing } from "../../example/components/thing.ts";
import { AGENT, hue, icon, members, PERSON, TICK } from "./who.ts";

const display = template(
  `${icon(PERSON, "who")}<span part="said"><span part="words"></span><small part="by"></small></span>` +
    `<span part="marks"></span>${drop("Take this point away")}`,
);

/** A point: what was said; beneath it who said it, in their colour, and its number; and a mark for each of
 * the others, filled and ticked in their colour if they agree, an outline if it still waits for them. My own
 * mark is a button, to give my tick or take it back. × takes away a point of my own. */
export class APoint extends Thing {
  static observedAttributes = ["text", "by", "mine", "ticked", "ticks", "waits"];
  #draw = () => this.attributeChangedCallback();

  constructor() {
    super(display);
  }
  connectedCallback() {
    addEventListener("members", this.#draw);
  }
  disconnectedCallback() {
    removeEventListener("members", this.#draw);
  }
  attributeChangedCallback() {
    const by = this.getAttribute("by") ?? "";
    const names = (field: string) => this.getAttribute(field)?.split(", ") ?? [];
    const ticks = names("ticks");
    this.$("words").textContent = this.getAttribute("text");
    this.$("by").textContent = `${by} · ${this.getAttribute("key")}`;
    this.$("who").innerHTML = members.get(by)?.agent ? AGENT : PERSON;
    this.$("who").setAttribute("aria-label", `Said by ${by}`);
    hue(this.$("who"), members.get(by)?.colour);
    hue(this.$("by"), members.get(by)?.colour);
    // the others, in the order they joined
    const others = [...ticks, ...names("waits")].sort(
      (a, b) => (members.get(a)?.key ?? 0) - (members.get(b)?.key ?? 0),
    );
    this.$("marks").replaceChildren(
      ...others.map((name) => {
        const [who, ticked] = [members.get(name), ticks.includes(name)];
        const mark = document.createElement(who?.me ? "button" : "span");
        mark.setAttribute("part", ["mark", ticked && "ticked", who?.me && "mine"].filter(Boolean).join(" "));
        mark.innerHTML = icon(ticked ? TICK : who?.agent ? AGENT : PERSON, "sign");
        mark.title = ticked ? `${name} agrees` : `Waits for ${name}`;
        mark.setAttribute("aria-label", mark.title);
        hue(mark, who?.colour);
        if (who?.me) {
          mark.setAttribute("role", "checkbox");
          mark.ariaChecked = String(ticked);
          mark.addEventListener("click", () => this.write({ ticked: ticked ? 0 : 1 }));
        }
        return mark;
      }),
    );
  }
}
define("a-point", APoint);
