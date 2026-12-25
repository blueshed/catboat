// `<japan-map>`: an open deck's stops as pins on OpenStreetMap's tiles, with a line through those planned, in order. The
// page says which cards to show (`show`), and hears which pin is pressed (`pick`).
import { define, template } from "catboat/thing";

import { dotted, MODES, times } from "./format.ts";

/** The map drawn, in px: the page makes it as wide as there is room for. */
const WIDE = 720;
const TALL = 400;
/** A tile of the map, in px; and how near it is looked at, from least to most: each is twice as near as the last. */
const TILE = 256;
const FAR = 6;
const NEAR = 17;

/** Where a place is, in px from the top left of the whole world's map (Web Mercator). */
export function project(lat: number, lng: number, zoom: number): [x: number, y: number] {
  const world = TILE * 2 ** zoom;
  const sin = Math.sin((lat * Math.PI) / 180);
  return [((lng + 180) / 360) * world, (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * world];
}

const display = template(
  `<style>[hidden]{display:none!important}</style>` +
    `<div part="frame">` +
    `<div part="tiles"></div>` +
    `<svg part="route" viewBox="0 0 ${WIDE} ${TALL}" preserveAspectRatio="none"><polyline part="line" fill="none" /></svg>` +
    `<div part="pins"></div>` +
    `<div part="controls"><button part="control zoom-in" aria-label="Zoom in">+</button>` +
    `<button part="control zoom-out" aria-label="Zoom out">−</button>` +
    `<button part="control fit" aria-label="Fit route">Fit</button></div>` +
    `<p part="empty">Add latitude &amp; longitude to cards to see them on the map.</p>` +
    `</div>` +
    `<div part="caption"><span part="picked"></span><small part="attrib">© OpenStreetMap contributors</small></div>`,
);

const place = (el: HTMLElement | SVGElement, x: number, y: number) => {
  el.style.left = `${(x / WIDE) * 100}%`;
  el.style.top = `${(y / TALL) * 100}%`;
};

export class JapanMap extends HTMLElement {
  readonly #root = this.attachShadow({ mode: "open" });
  /** The stops with a place, and the one picked. */
  #stops: HTMLElement[] = [];
  #picked?: HTMLElement;
  /** How near it is looked at, once it is chosen: until then, so that every stop is in sight. */
  #zoom?: number;

  constructor() {
    super();
    this.#root.append(display.content.cloneNode(true));
    const look = (control: string, zoom: () => number | undefined) =>
      this.#$(control).addEventListener("click", () => {
        this.#zoom = zoom();
        this.#draw();
      });
    look("zoom-in", () => Math.min(NEAR, this.#near() + 1));
    look("zoom-out", () => Math.max(FAR, this.#near() - 1));
    look("fit", () => undefined);
  }

  #$<T extends Element = HTMLElement>(part: string) {
    return this.#root.querySelector<T>(`[part~="${part}"]`)!;
  }

  /** Show these cards, and one of them picked. */
  show(cards: HTMLElement[], picked?: HTMLElement) {
    this.#stops = cards.filter(({ dataset: { lat, lng } }) => lat != null && lng != null);
    this.#picked = this.#stops.find((stop) => stop === picked);
    this.#draw();
  }

  /** The corners its stops are within, at a zoom, in px of the world's map. */
  #corners(zoom: number) {
    const at = this.#stops.map(({ dataset: { lat, lng } }) => project(Number(lat), Number(lng), zoom));
    const [xs, ys] = [at.map(([x]) => x), at.map(([, y]) => y)];
    return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
  }

  /** How near it is looked at: as chosen, or as near as has every stop well within it. */
  #near() {
    if (this.#zoom) return this.#zoom;
    for (let zoom = 15; zoom > FAR; zoom--) {
      const { left, right, top, bottom } = this.#corners(zoom);
      if (right - left < WIDE * 0.72 && bottom - top < TALL * 0.72) return zoom;
    }
    return FAR;
  }

  #draw() {
    const stops = this.#stops;
    this.#$("empty").hidden = stops.length > 0;
    const planned = stops.filter((stop) => stop.dataset.opt !== "1");
    const { seq, name, notes, opt } = this.#picked?.dataset ?? {};
    this.#$("picked").textContent = this.#picked
      ? dotted(opt === "1" ? "Option" : `#${seq}`, times(this.#picked.dataset), name, notes)
      : stops.length
        ? "Press a pin to see what is there."
        : "";

    const zoom = stops.length ? this.#near() : FAR;
    const { left, right, top, bottom } = this.#corners(zoom);
    // its own top left, on the world's map
    const [x0, y0] = [(left + right - WIDE) / 2, (top + bottom - TALL) / 2];
    const at = ({ dataset: { lat, lng } }: HTMLElement) => {
      const [x, y] = project(Number(lat), Number(lng), zoom);
      return [x - x0, y - y0] as const;
    };
    this.#$("tiles").replaceChildren(...(stops.length ? tiles(x0, y0, zoom) : []));
    this.#$("line").setAttribute("points", planned.map((stop) => at(stop).map(Math.round).join()).join(" "));
    this.#$("pins").replaceChildren(...stops.map((stop) => this.#pin(stop, ...at(stop))));
  }

  #pin(stop: HTMLElement, x: number, y: number) {
    const { seq, name, mode, opt, done } = stop.dataset;
    const pin = document.createElement("button");
    pin.type = "button";
    const says = { opt: opt === "1", done: done === "1", active: stop === this.#picked };
    pin.setAttribute("part", ["pin", ...Object.entries(says).flatMap(([part, is]) => (is ? part : []))].join(" "));
    pin.textContent = opt === "1" ? "•" : seq!;
    pin.title = pin.ariaLabel = dotted(times(stop.dataset), name);
    pin.style.setProperty("--mode", MODES[mode!]!.color);
    place(pin, x, y);
    pin.addEventListener("click", () => this.dispatchEvent(new CustomEvent("pick", { detail: stop })));
    return pin;
  }
}
define("japan-map", JapanMap);

/** The tiles beneath a map whose top left is at `x0`, `y0`: those of the world's map that it is over. */
function tiles(x0: number, y0: number, zoom: number) {
  const most = 2 ** zoom;
  const all: HTMLImageElement[] = [];
  for (let x = Math.floor(x0 / TILE); x * TILE < x0 + WIDE; x++)
    for (let y = Math.max(0, Math.floor(y0 / TILE)); y * TILE < y0 + TALL && y < most; y++) {
      const tile = new Image();
      // whose tiles they are asks to be told which site they are on; a pocket deck's address, which has its link, is
      // told to nobody
      tile.referrerPolicy = "origin";
      tile.alt = "";
      tile.src = `https://tile.openstreetmap.org/${zoom}/${((x % most) + most) % most}/${y}.png`;
      tile.setAttribute("part", "tile");
      tile.style.inlineSize = `${(TILE / WIDE) * 100}%`;
      tile.style.blockSize = `${(TILE / TALL) * 100}%`;
      place(tile, x * TILE - x0, y * TILE - y0);
      all.push(tile);
    }
  return all;
}
