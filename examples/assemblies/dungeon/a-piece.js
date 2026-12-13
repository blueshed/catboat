import { define, template, Thing } from "catboat/thing";

import { spriteUrl } from "./dungeon-art.js";
const display = template(`<img part="sprite" alt="" /><span part="hp"></span>`);
/** What stands on a square: a hero, a monster, an item or a trap, by its sprite, with what is left of its strength. */
define(
  "a-piece",
  class extends Thing {
    static observedAttributes = ["name", "sprite", "hp", "max_hp"];
    constructor() {
      super(display);
    }
    render() {
      const hp = this.number("hp") ?? 0;
      const max = this.number("max_hp") ?? 1;
      this.$("sprite").src = spriteUrl(this.getAttribute("sprite") ?? "");
      this.$("hp").style.inlineSize = `${(100 * hp) / max}%`;
      this.title = `${this.getAttribute("name")}, ${hp} of ${max}`;
      this.setAttribute("aria-label", this.title);
    }
  },
);
