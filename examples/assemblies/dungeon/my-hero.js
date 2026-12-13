import { define, template, Thing } from "catboat/thing";

import { spriteUrl } from "./dungeon-art.js";
const CALLINGS = ["knight", "ranger", "mage", "rogue"];
const display = template(
  `<div part="choose"><p part="who">Who are you?</p>${CALLINGS.map(
    (c) => `<button part="does calling" value="${c}"><img alt="" src="${spriteUrl(c)}" />${c}</button>`,
  ).join("")}</div>
  <div part="me"><img part="sprite" alt="" /><span part="words"></span><span part="stats"></span></div>
  <div part="here"><h2 part="chamber"></h2><span part="seen"></span></div>
  <p part="lore"></p>`,
);
/** Me: before I step in, the callings to choose from; once in, who I am and how I stand, then the chamber I am in
 * (its name over the board), how much of the dungeon I have seen, and its lore. */
define(
  "my-hero",
  class extends Thing {
    static observedAttributes = [
      "in",
      "name",
      "sprite",
      "hp",
      "max_hp",
      "atk",
      "keys",
      "gold",
      "chamber",
      "lore",
      "explored",
    ];
    constructor() {
      super(display);
      this.$("choose").addEventListener("click", (e) => {
        const sprite = e.target.closest("button")?.value;
        if (sprite) this.doc.write("a-hero", null, { sprite });
      });
    }
    render() {
      const n = (k) => this.number(k) ?? 0;
      // before I step in I have no sprite, and an <img> with an empty src would ask for the page again
      const sprite = spriteUrl(this.getAttribute("sprite") ?? "");
      if (sprite) this.$("sprite").src = sprite;
      else this.$("sprite").removeAttribute("src");
      this.$("words").textContent = this.getAttribute("name");
      this.$("stats").textContent = `♥ ${n("hp")}/${n("max_hp")} · ⚔ ${n("atk")} · ⚷ ${n("keys")} · ${n("gold")} gold`;
      this.$("chamber").textContent = this.getAttribute("chamber") ?? "Between chambers";
      this.$("seen").textContent = `${n("explored")} of 192 squares seen`;
      this.$("lore").textContent = this.getAttribute("lore");
    }
  },
);
