import { define, template, Thing } from "catboat/thing";

import { spriteUrl } from "./dungeon-art.js";
const display = template(`<slot></slot>`);
/** The sprite each ground is drawn as, open or shut. */
const SPRITE = {
  moss: () => "floor_moss",
  door: (open) => (open ? "door_open" : "door_closed"),
  chest: (open) => (open ? "chest_open" : "chest_closed"),
};
/** What a tap on a square beside me does there, said where a pointer rests on it. */
const SAYS = {
  door: (open, locked) =>
    open
      ? "An open door"
      : locked
        ? "A locked door: a key opens it, or a rogue"
        : "A shut door: step into it to open it",
  chest: (open, locked) =>
    open ? "An open chest" : locked ? "A locked chest: a key opens it, or a rogue" : "A chest: step into it to open it",
  water: () => "Deep water",
  stairs: () => "The stairs up",
};
const PROP = { torch: "A torch", campfire: "The campfire" };
/** A square of the board: where it is, its ground and what stands on it (a torch, the campfire), and the pieces on
 * it, held. Out of sight, it is as it was last seen. */
define(
  "a-square",
  class extends Thing {
    static observedAttributes = ["x", "y", "ground", "open", "locked", "prop"];
    constructor() {
      super(display);
    }
    render() {
      const ground = this.getAttribute("ground") ?? "floor";
      const prop = this.getAttribute("prop");
      const open = this.yes("open");
      const layers = [prop, SPRITE[ground]?.(open) ?? ground].filter(Boolean);
      this.style.gridArea = `${(this.number("y") ?? 0) + 1} / ${(this.number("x") ?? 0) + 1}`;
      this.style.backgroundImage = layers.map((name) => `url("${spriteUrl(name)}")`).join(", ");
      this.title = PROP[prop] ?? SAYS[ground]?.(open, this.yes("locked")) ?? "";
    }
  },
);
