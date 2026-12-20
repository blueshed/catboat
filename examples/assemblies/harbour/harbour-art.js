// The harbour, drawn: sky by day or night, clouds that drift as fast as the wind, a sea whose swell rises with it,
// a catboat on its mooring heeling away from where the wind comes from, the crew aboard her or ashore on the quay,
// and the quay's signal mast flying green to sail or red to stay ashore. Drawn once, and moved by `show()`, which
// is told what the cells say; how it moves is `harbour.css`'s.
import { define } from "catboat/thing";

const NS = "http://www.w3.org/2000/svg";
/** One wave's row, twice as wide as the scene, so sliding it by its own period never shows an edge. */
const wave = (y, period, height) => {
  let d = `M-${period} ${y}`;
  for (let x = -period; x < 960 + period * 2; x += period)
    d += ` q${period / 4} -${height} ${period / 2} 0 t${period / 2} 0`;
  return d;
};
/** A cloud of round puffs, at x, y, as big as s. */
const cloud = (x, y, s) =>
  `<g class="cloud" style="--from:${x}px"><g transform="translate(${x} ${y}) scale(${s})">
    <ellipse cx="0" cy="0" rx="46" ry="18"/><ellipse cx="-26" cy="4" rx="28" ry="14"/>
    <ellipse cx="22" cy="-10" rx="30" ry="22"/><ellipse cx="-4" cy="-16" rx="24" ry="18"/></g></g>`;
/** Stars, always in the same places. */
const STARS = Array.from({ length: 46 }, (_, i) => {
  const x = (i * 211) % 960;
  const y = (i * 97) % 220;
  return `<circle cx="${x}" cy="${y + 8}" r="${i % 5 === 0 ? 1.6 : 1}" style="--twinkle:${2 + (i % 7) * 0.6}s"/>`;
}).join("");

const SCENE = `<svg viewBox="0 0 960 440" class="scene" role="img" aria-labelledby="scene-says" xmlns="${NS}">
<title id="scene-says">The harbour</title>
<defs>
  <linearGradient id="hb-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sky-top"/><stop offset="1" class="sky-low"/></linearGradient>
  <linearGradient id="hb-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sea-top"/><stop offset="1" class="sea-deep"/></linearGradient>
  <linearGradient id="hb-sail" x1="0" y1="0" x2="1" y2="0"><stop offset="0" class="sail-shade"/><stop offset="1" class="sail-lit"/></linearGradient>
  <radialGradient id="hb-glow"><stop offset="0" stop-color="#ffd98a" stop-opacity=".9"/><stop offset="1" stop-color="#ffd98a" stop-opacity="0"/></radialGradient>
  <pattern id="hb-stone" width="48" height="24" patternUnits="userSpaceOnUse">
    <rect width="48" height="24" class="stone"/><path d="M0 .5H48M0 12.5H48M.5 0V12M24.5 12V24" class="stone-line"/></pattern>
</defs>
<rect width="960" height="440" fill="url(#hb-sky)"/>
<g class="stars">${STARS}</g>
<g class="sun"><circle cx="640" cy="88" r="62" class="halo"/><circle cx="640" cy="88" r="34"/></g>
<g class="moon"><circle cx="640" cy="80" r="28"/><circle cx="631" cy="72" r="6" class="crater"/><circle cx="650" cy="89" r="4" class="crater"/></g>
<g class="clouds">${cloud(120, 70, 1)}${cloud(520, 44, 0.8)}${cloud(820, 96, 1.15)}${cloud(330, 128, 0.6)}</g>
<path class="land far" d="M0 282 C80 262 150 250 240 258 S400 276 470 266 S620 240 700 252 S860 270 960 262 V300 H0Z"/>
<g class="lighthouse"><path class="tower" d="M86 262 l4 -40 h10 l4 40z"/><rect class="lamp" x="89" y="214" width="12" height="9" rx="2"/>
  <path class="beam" d="M95 218 L-10 196 L-10 240Z"/></g>
<rect y="292" width="960" height="148" fill="url(#hb-sea)"/>
<g class="swell">
  <g class="row" style="--y:300px"><path class="wave" style="--period:120px" d="${wave(300, 120, 5)}"/></g>
  <g class="row" style="--y:330px"><path class="wave" style="--period:160px" d="${wave(330, 160, 7)}"/></g>
  <g class="row" style="--y:372px"><path class="wave" style="--period:210px" d="${wave(372, 210, 10)}"/></g>
  <g class="row" style="--y:418px"><path class="wave" style="--period:260px" d="${wave(418, 260, 13)}"/></g>
</g>
<g class="caps">${Array.from({ length: 14 }, (_, i) => `<path d="M${(i * 173) % 700} ${310 + ((i * 53) % 120)} q8 -6 16 0" style="--at:${(i % 5) * 0.4}s"/>`).join("")}</g>
<ellipse class="shadow" cx="410" cy="356" rx="130" ry="10"/>
<g class="buoy"><path class="line" d="M520 328 Q560 350 596 352"/><circle cx="600" cy="350" r="9"/><rect x="596" y="338" width="8" height="6" rx="1"/></g>
<g class="boat"><g class="heel">
  <path class="boom" d="M468 302 L282 296"/>
  <path class="sail" d="M466 298 L466 176 L334 116 Q306 210 290 294 Z"/>
  <path class="seam" d="M466 268 L296 262 M466 238 L302 228 M466 208 L310 192 M466 184 L320 152"/>
  <path class="gaff" d="M466 176 L330 114"/>
  <path class="mast" d="M468 330 L468 96"/>
  <g class="pennant"><path class="burgee" d="M468 98 l26 6 l-26 7z"/></g>
  <circle class="masthead" cx="468" cy="96" r="3"/>
  <g class="aboard"></g>
  <path class="hull" d="M286 314 Q410 326 520 306 L510 338 Q408 356 300 342 Z"/>
  <path class="boot" d="M300 338 Q408 352 511 334 L509 340 Q408 358 301 344 Z"/>
  <path class="rail" d="M286 314 Q410 326 520 306"/>
  <path class="rudder" d="M286 314 L278 340 L292 344 Z"/>
</g></g>
<g class="quay">
  <rect x="708" y="292" width="252" height="148" fill="url(#hb-stone)"/>
  <rect x="704" y="286" width="256" height="10" rx="2" class="coping"/>
  <rect x="722" y="270" width="12" height="18" rx="4" class="bollard"/>
  <path class="warp" d="M728 274 Q640 300 520 308"/>
  <g class="post"><rect x="932" y="200" width="5" height="88" class="iron"/><circle cx="934" cy="196" r="8" class="lantern"/>
    <circle cx="934" cy="196" r="44" class="glow" fill="url(#hb-glow)"/></g>
  <path class="signal" d="M850 288 V112 M824 132 H876"/>
  <g class="flag"></g>
  <g class="ashore"></g>
</g>
<g class="reading" transform="translate(24 24)">
  <rect width="208" height="72" rx="10" class="card"/>
  <g class="compass" transform="translate(40 36)"><circle r="24" class="ring"/>
    <text y="-13" class="pt">N</text><path class="needle" d="M0 -17 L6 8 L0 4 L-6 8 Z"/></g>
  <text x="76" y="32" class="kn">–</text><text x="76" y="54" class="gusts"></text>
</g>
</svg>`;

/** Where the wind comes from, in words. */
const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const point = (deg) => POINTS[Math.round(deg / 45) % 8];
/** A person, standing or sat, in their member's colour. */
const person = (x, y, { name, id, me }, sat) => `<g class="person${me ? " me" : ""}" style="--hue:${(id * 137) % 360}"
  transform="translate(${x} ${y})"><title>${name.replace(/[<&]/g, "")}</title>
  <path class="body" d="${sat ? "M-8 0 Q-9 -16 0 -18 Q9 -16 8 0Z" : "M-8 0 L-7 -22 Q0 -28 7 -22 L8 0Z"}"/>
  <circle class="head" cy="${sat ? -24 : -33}" r="7"/></g>`;
const label = (x, y, { name, me }) =>
  `<text class="name${me ? " me" : ""}" x="${x}" y="${y}">${name.replace(/[<&]/g, "").slice(0, 10)}</text>`;

define(
  "harbour-scene",
  class extends HTMLElement {
    connectedCallback() {
      if (!this.firstChild) this.innerHTML = SCENE;
    }
    /** Draw what the cells say: `wind`, `gusts` (knots), `from` (degrees), `day`, `go` (true, false, or null
     * while it isn't known), and the crew (`name`, `id`, `aboard`, `me`). */
    show({ wind, gusts, from, day, go, crew }) {
      const svg = this.querySelector("svg");
      const kn = typeof wind === "number" ? wind : 0;
      // the wind blows toward its opposite: the boat heels, the burgee and flag stream, that way
      const east = typeof from === "number" ? Math.sin(((from + 180) * Math.PI) / 180) >= 0 : true;
      svg.classList.toggle("night", day === false);
      svg.classList.toggle("west", !east);
      svg.style.setProperty("--heel", `${(east ? 1 : -1) * Math.min(kn, 30) * 0.7}deg`);
      svg.style.setProperty("--swell", String(0.5 + Math.min(kn, 35) / 14));
      svg.style.setProperty("--chop", `${Math.max(2.5, 14 - kn / 2.5)}s`);
      svg.style.setProperty("--drift", `${Math.max(14, 160 / (1 + kn / 4))}s`);
      svg.style.setProperty("--flutter", `${Math.max(0.18, 1.2 - kn / 30)}s`);
      svg.style.setProperty("--caps", String(Math.max(0, Math.min(1, (kn - 9) / 12))));
      svg.querySelector(".needle").setAttribute("transform", `rotate(${(from ?? 0) + 180})`);
      svg.querySelector(".kn").textContent = typeof wind === "number" ? `${Math.round(wind)} knots` : "No wind heard";
      svg.querySelector(".gusts").textContent =
        typeof gusts === "number" ? `gusts ${Math.round(gusts)} · from ${point(from ?? 0)}` : "";
      // green swallow-tail to sail, red square to stay ashore, none while it isn't known
      const flag = svg.querySelector(".flag");
      flag.setAttribute("class", `flag ${go === true ? "go" : go === false ? "stay" : "none"}`);
      flag.innerHTML =
        go === true
          ? `<path d="M850 114 h64 l-16 15 l16 15 h-64z"/>`
          : go === false
            ? `<path d="M850 114 h50 v34 h-50z"/><path class="saltire" d="M854 118 l42 26 M896 118 l-42 26"/>`
            : "";
      const aboard = crew.filter((c) => c.aboard);
      const ashore = crew.filter((c) => !c.aboard);
      svg.querySelector(".aboard").innerHTML = aboard
        .slice(0, 4)
        .map((c, i) => person(330 + i * 28, 318, c, true))
        .join("");
      svg.querySelector(".ashore").innerHTML = ashore
        .slice(0, 5)
        .map((c, i) => person(752 + i * 34, 288, c, false) + label(752 + i * 34, 318 + (i % 2) * 16, c))
        .join("");
      svg.querySelector("title").textContent =
        `The harbour: ${typeof wind === "number" ? `${Math.round(wind)} knots from ${point(from ?? 0)}` : "no wind heard yet"}, ` +
        `${aboard.length} aboard and ${ashore.length} ashore, flying ${go === true ? "green: we sail" : go === false ? "red: stay ashore" : "no flag"}.`;
    }
  },
);
