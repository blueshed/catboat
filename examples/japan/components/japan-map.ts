// Zero-dependency interactive Web Mercator map for `<catboat-doc>`: observes `<a-card>` elements live,
// auto-fits OpenStreetMap tiles to their coordinates, draws the chronological route polyline, and plots
// clickable numbered pins (solid for planned stops, dashed for backup options).
import { define, template } from "catboat/thing";

import { MODES } from "./format.ts";

const TILE = 256;
const W = 720;
const H = 400;

/** Web Mercator projection to world pixel coordinates at zoom `z`. */
export function project(lat: number, lng: number, z: number): [number, number] {
  const scale = TILE * 2 ** z;
  const x = ((lng + 180) / 360) * scale;
  const sin = Math.sin((lat * Math.PI) / 180);
  const y = (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) * scale;
  return [x, y];
}

type Pin = {
  key: string;
  seq: string;
  name: string;
  mode: string;
  time: string;
  lat: number;
  lng: number;
  opt: boolean;
  done: boolean;
  notes: string;
};

const display = template(
  `<style>[hidden]{display:none!important}</style>` +
    `<div part="frame">` +
    `<div part="tiles"></div>` +
    `<svg part="route" viewBox="0 0 ${W} ${H}" preserveAspectRatio="none"><polyline part="line" fill="none" /></svg>` +
    `<div part="pins"></div>` +
    `<div part="controls"><button part="control zoom-in" aria-label="Zoom in">+</button>` +
    `<button part="control zoom-out" aria-label="Zoom out">−</button>` +
    `<button part="control fit" aria-label="Fit route">Fit</button></div>` +
    `<p part="empty" hidden>Add latitude &amp; longitude to cards to see them on the map.</p>` +
    `</div>` +
    `<div part="caption"><span part="picked">Click any pin to inspect a stop.</span>` +
    `<small part="attrib">© OpenStreetMap contributors</small></div>`,
);

export class JapanMap extends HTMLElement {
  readonly #root = this.attachShadow({ mode: "open" });
  #observer?: MutationObserver;
  #target?: Element;
  #zoom?: number;
  #picked = "";

  constructor() {
    super();
    this.#root.append(display.content.cloneNode(true));
    this.#$("zoom-in").addEventListener("click", () => this.#step(1));
    this.#$("zoom-out").addEventListener("click", () => this.#step(-1));
    this.#$("fit").addEventListener("click", () => {
      this.#zoom = undefined;
      this.draw();
    });
  }

  #$<T extends Element = HTMLElement>(part: string) {
    return this.#root.querySelector<T>(`[part~="${part}"]`)!;
  }

  connectedCallback() {
    const id = this.getAttribute("for");
    const target = id ? document.getElementById(id) : null;
    if (!target) return;
    this.#target = target;
    this.#observer = new MutationObserver(() => this.draw());
    this.#observer.observe(target, { childList: true, subtree: true, attributes: true });
    this.draw();
  }

  disconnectedCallback() {
    this.#observer?.disconnect();
  }

  /** Highlight a card's pin (called when a card is clicked in the list). */
  pick(key: string) {
    this.#picked = key;
    this.draw();
  }

  #step(delta: number) {
    const current = this.#zoom ?? this.#autoZoom(this.#pins());
    this.#zoom = Math.max(6, Math.min(17, current + delta));
    this.draw();
  }

  #pins(): Pin[] {
    if (!this.#target) return [];
    const out: Pin[] = [];
    for (const el of this.#target.querySelectorAll("a-card")) {
      const lat = el.getAttribute("data-lat");
      const lng = el.getAttribute("data-lng");
      if (lat == null || lng == null || lat === "" || lng === "") continue;
      const start = el.getAttribute("data-start") ?? "";
      const end = el.getAttribute("data-end") ?? "";
      out.push({
        key: el.getAttribute("key") ?? "",
        seq: el.getAttribute("data-seq") ?? "",
        name: el.getAttribute("data-name") ?? "",
        mode: el.getAttribute("data-mode") ?? "see",
        time: start ? `${start}${end ? `–${end}` : ""}` : "",
        lat: Number(lat),
        lng: Number(lng),
        opt: el.getAttribute("data-opt") === "1",
        done: el.getAttribute("data-done") === "1",
        notes: el.getAttribute("data-notes") ?? "",
      });
    }
    return out;
  }

  #autoZoom(pins: Pin[]) {
    if (pins.length <= 1) return 14;
    let [minLat, maxLat, minLng, maxLng] = [90, -90, 180, -180];
    for (const p of pins) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
    let z = 15;
    while (z > 7) {
      const [x1, y1] = project(maxLat, minLng, z);
      const [x2, y2] = project(minLat, maxLng, z);
      if (x2 - x1 < W * 0.72 && y2 - y1 < H * 0.72) break;
      z--;
    }
    return z;
  }

  draw() {
    const pins = this.#pins();
    const tilesEl = this.#$("tiles");
    const pinsEl = this.#$("pins");
    const line = this.#$<SVGPolylineElement>("line");
    const empty = this.#$("empty");
    empty.hidden = pins.length > 0;
    if (!pins.length) {
      tilesEl.replaceChildren();
      pinsEl.replaceChildren();
      line.setAttribute("points", "");
      this.#$("picked").textContent = "Click any pin to inspect a stop.";
      return;
    }

    const z = this.#zoom ?? this.#autoZoom(pins);
    let [minLat, maxLat, minLng, maxLng] = [90, -90, 180, -180];
    for (const p of pins) {
      if (p.lat < minLat) minLat = p.lat;
      if (p.lat > maxLat) maxLat = p.lat;
      if (p.lng < minLng) minLng = p.lng;
      if (p.lng > maxLng) maxLng = p.lng;
    }
    const [cx, cy] = project((minLat + maxLat) / 2, (minLng + maxLng) / 2, z);
    const ox = cx - W / 2;
    const oy = cy - H / 2;

    // Render slippy OSM tiles covering the viewport
    const maxTile = 2 ** z;
    const tx0 = Math.floor(ox / TILE);
    const tx1 = Math.floor((ox + W) / TILE);
    const ty0 = Math.floor(oy / TILE);
    const ty1 = Math.floor((oy + H) / TILE);
    const tiles: HTMLImageElement[] = [];
    for (let tx = tx0; tx <= tx1; tx++)
      for (let ty = ty0; ty <= ty1; ty++) {
        if (ty < 0 || ty >= maxTile) continue;
        const wx = ((tx % maxTile) + maxTile) % maxTile;
        const img = document.createElement("img");
        img.src = `https://tile.openstreetmap.org/${z}/${wx}/${ty}.png`;
        // Carried guest pages send `referrer-policy: no-referrer`; send origin only (never `?link=…`) for OSM tile policy (todo 164).
        img.referrerPolicy = "origin";
        img.alt = "";
        img.loading = "lazy";
        img.decoding = "async";
        img.setAttribute("part", "tile");
        img.style.left = `${((tx * TILE - ox) / W) * 100}%`;
        img.style.top = `${((ty * TILE - oy) / H) * 100}%`;
        img.style.width = `${(TILE / W) * 100}%`;
        img.style.height = `${(TILE / H) * 100}%`;
        tiles.push(img);
      }
    tilesEl.replaceChildren(...tiles);

    // Plot chronological polyline for planned stops (opt === false) and clickable pins for all stops
    const routePts: string[] = [];
    const buttons: HTMLButtonElement[] = [];
    let active: Pin | undefined;
    for (const p of pins) {
      const [px, py] = project(p.lat, p.lng, z);
      const lx = px - ox;
      const ly = py - oy;
      if (!p.opt) routePts.push(`${lx.toFixed(1)},${ly.toFixed(1)}`);
      const btn = document.createElement("button");
      btn.type = "button";
      btn.setAttribute(
        "part",
        `pin${p.opt ? " opt" : ""}${p.done ? " done" : ""}${p.key === this.#picked ? " active" : ""}`,
      );
      btn.style.left = `${(lx / W) * 100}%`;
      btn.style.top = `${(ly / H) * 100}%`;
      btn.style.setProperty("--mode", (MODES[p.mode] ?? MODES.see!).color);
      btn.textContent = p.opt ? "•" : p.seq || "•";
      btn.title = p.time ? `${p.time} · ${p.name}` : p.name;
      btn.setAttribute("aria-label", btn.title);
      btn.addEventListener("click", () => {
        this.#picked = p.key;
        this.draw();
        this.dispatchEvent(new CustomEvent("pick-card", { detail: p.key, bubbles: true }));
      });
      buttons.push(btn);
      if (p.key === this.#picked) active = p;
    }
    line.setAttribute("points", routePts.join(" "));
    pinsEl.replaceChildren(...buttons);
    const planned = pins.filter((p) => !p.opt).length;
    const opts = pins.length - planned;
    this.#$("picked").textContent = active
      ? [active.opt ? "Option" : `#${active.seq}`, active.time, active.name, active.notes].filter(Boolean).join(" · ")
      : `${planned} ${planned === 1 ? "stop" : "stops"} on the route${opts ? ` · ${opts} ${opts === 1 ? "option" : "options"}` : ""} — click a pin to inspect.`;
  }
}
define("japan-map", JapanMap);

/** Bind Deck/Timeline/Map view switching and live card/pin selection sync between `open`, `here`, and `map` (review 058). */
export function wireDeckView(open: HTMLElement, here: HTMLElement, map: JapanMap) {
  for (const btn of open.querySelectorAll<HTMLButtonElement>(".views button"))
    btn.addEventListener("click", () => {
      open.dataset.view = btn.dataset.view!;
      for (const other of open.querySelectorAll<HTMLButtonElement>(".views button"))
        other.setAttribute("aria-pressed", String(other === btn));
    });
  const highlight = (key: string) => {
    for (const el of here.querySelectorAll("a-card")) el.classList.toggle("picked", el.getAttribute("key") === key);
  };
  map.addEventListener("pick-card", (e) => highlight((e as CustomEvent<string>).detail));
  here.addEventListener("focus-card", (e) => {
    const key = (e as CustomEvent<string>).detail;
    highlight(key);
    map.pick(key);
  });
}
