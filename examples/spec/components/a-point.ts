import { define, drop, template, Thing } from "lightsail/thing";

import { AGENT, hue, icon, members, PERSON, TICK } from "./who.ts";

const display = template(
  `${icon(PERSON, "who", "Person")}<span part="said"><span part="words"></span><small part="by"></small>` +
    `<small part="agreed" hidden></small></span>` +
    `<span part="marks"></span>${drop("Take this point away")}`,
);

/** A point: what was said; beneath it who said it, in their colour, and its number; and a mark for each of
 * the others, filled and ticked in their colour if they agree, an outline if it still waits for them. My own
 * mark is a button, to give my tick or take it back. × takes away a point of my own. Changed since I ticked
 * it, it says what I agreed to, until I tick it again. */
export class APoint extends Thing {
  static observedAttributes = ["text", "by", "mine", "ticked", "ticks", "waits", "agreed"];
  #due = false;
  // drawn once for all that changed together: a tick changes three fields, and between them the point would
  // say nobody is asked, and my mark, taken away and made again, would lose the keyboard
  #draw = () => {
    if (this.#due) return;
    this.#due = true;
    queueMicrotask(() => ((this.#due = false), this.draw()));
  };

  constructor() {
    super(display);
  }
  override connectedCallback() {
    super.connectedCallback();
    addEventListener("members", this.#draw);
  }
  disconnectedCallback() {
    removeEventListener("members", this.#draw);
  }
  render() {
    this.#draw();
  }
  draw() {
    const by = this.getAttribute("by") ?? "";
    const names = (field: string) => this.getAttribute(field)?.split(", ") ?? [];
    const ticks = names("ticks");
    this.$("words").textContent = this.getAttribute("text");
    this.$("by").textContent = `${by} · ${this.getAttribute("key")}`;
    const agreed = this.getAttribute("agreed");
    this.$("agreed").hidden = !agreed;
    this.$("agreed").textContent = agreed ? `You agreed to “${agreed}”` : "";
    this.$("who").innerHTML = members.get(by)?.agent ? AGENT : PERSON;
    this.$("who").setAttribute("aria-label", `Said by ${by}`);
    hue(this.$("who"), members.get(by)?.colour);
    hue(this.$("by"), members.get(by)?.colour);
    // the others, in the order they joined; each mark is kept in place so my tick keeps focus across clicks
    const box = this.$("marks");
    const kept = new Map([...box.children].map((m) => [(m as HTMLElement).dataset.who!, m as HTMLElement]));
    const others = [...ticks, ...names("waits")].sort(
      (a, b) => (members.get(a)?.key ?? 0) - (members.get(b)?.key ?? 0),
    );
    const marks = others.map((name) => {
      const [who, ticked] = [members.get(name), ticks.includes(name)];
      const [key, tag] = [String(who?.key ?? name), who?.me ? "button" : "span"];
      let mark = kept.get(key);
      if (mark?.localName !== tag) {
        mark = document.createElement(tag);
        mark.dataset.who = key;
        mark.setAttribute("role", who?.me ? "checkbox" : "img");
        if (who?.me) mark.addEventListener("click", () => this.write({ ticked: this.yes("ticked") ? 0 : 1 }));
      }
      mark.setAttribute("part", ["mark", ticked && "ticked", who?.me && "mine"].filter(Boolean).join(" "));
      mark.innerHTML = icon(ticked ? TICK : who?.agent ? AGENT : PERSON, "sign");
      mark.title = ticked ? `${name} agrees` : `Waits for ${name}`;
      mark.setAttribute("aria-label", mark.title);
      if (who?.me) mark.ariaChecked = String(ticked);
      hue(mark, who?.colour);
      return mark;
    });
    for (const m of [...box.children]) if (!marks.includes(m as HTMLElement)) m.remove();
    marks.forEach((m, i) => box.children[i] !== m && box.insertBefore(m, box.children[i] ?? null));
  }
}
define("a-point", APoint);
