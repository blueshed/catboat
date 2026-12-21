// The harbour, drawn: sky by day or night, clouds and waves that travel downwind as fast as the wind, a sea whose
// swell rises with it, a catboat on her mooring heeling a little away from the wind, her sail set to sail or furled on
// the boom to stay ashore, the crew aboard her or on the quay in their members' colours, and the quay's signal mast
// flying green or red. Over it, the wind as a card a person reads at any size. Drawn once, and moved by `show()`,
// which is told what the cells say; how it moves is `harbour.css`'s.
import { define } from "catboat/thing";

const NS = "http://www.w3.org/2000/svg";
/** Words put in markup as words. */
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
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
/** Stars, scattered the same way each time (a small generator of its own, so no two draws differ). */
let seed = 7;
const next = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const STARS = Array.from({ length: 60 }, () => {
  const [x, y, r, o] = [next() * 960, next() * 230 + 6, next(), next()];
  return `<circle cx="${x.toFixed(0)}" cy="${y.toFixed(0)}" r="${(0.6 + r * 1.2).toFixed(1)}" opacity="${(0.4 + o * 0.6).toFixed(2)}" style="--twinkle:${(2 + r * 4).toFixed(1)}s"/>`;
}).join("");

const SCENE = `<svg viewBox="0 0 960 440" class="scene" role="img" aria-labelledby="scene-says" xmlns="${NS}">
<title id="scene-says">The harbour</title>
<defs>
  <linearGradient id="hb-sky" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sky-top"/><stop offset="1" class="sky-low"/></linearGradient>
  <linearGradient id="hb-sea" x1="0" y1="0" x2="0" y2="1"><stop offset="0" class="sea-top"/><stop offset="1" class="sea-deep"/></linearGradient>
  <linearGradient id="hb-sail" x1="0" y1="0" x2="1" y2="0"><stop offset="0" class="sail-shade"/><stop offset="1" class="sail-lit"/></linearGradient>
  <radialGradient id="hb-sun"><stop offset=".45" stop-color="#fff2bf" stop-opacity=".7"/><stop offset="1" stop-color="#fff2bf" stop-opacity="0"/></radialGradient>
  <radialGradient id="hb-glow"><stop offset="0" stop-color="#ffd98a" stop-opacity=".9"/><stop offset="1" stop-color="#ffd98a" stop-opacity="0"/></radialGradient>
  <linearGradient id="hb-beam" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ffe9a8" stop-opacity=".55"/><stop offset="1" stop-color="#ffe9a8" stop-opacity="0"/></linearGradient>
  <pattern id="hb-stone" width="48" height="24" patternUnits="userSpaceOnUse">
    <rect width="48" height="24" class="stone"/><path d="M0 .5H48M0 12.5H48M.5 0V12M24.5 12V24" class="stone-line"/></pattern>
</defs>
<rect width="960" height="440" fill="url(#hb-sky)"/>
<g class="stars">${STARS}</g>
<g class="sun"><circle cx="640" cy="88" r="80" fill="url(#hb-sun)"/><circle cx="640" cy="88" r="34" class="disc"/></g>
<g class="moon"><circle cx="640" cy="80" r="28"/><circle cx="631" cy="72" r="6" class="crater"/><circle cx="650" cy="89" r="4" class="crater"/></g>
<g class="clouds">${cloud(120, 70, 1)}${cloud(520, 44, 0.8)}${cloud(820, 96, 1.15)}${cloud(330, 128, 0.6)}</g>
<path class="land far" d="M0 282 C80 262 150 250 240 258 S400 276 470 266 S620 240 700 252 S860 270 960 262 V300 H0Z"/>
<g class="lighthouse"><path class="beam" d="M95 218 L250 200 L250 238Z" fill="url(#hb-beam)"/>
  <path class="tower" d="M86 262 l4 -40 h10 l4 40z"/><rect class="lamp" x="89" y="214" width="12" height="9" rx="2"/></g>
<rect y="292" width="960" height="148" fill="url(#hb-sea)"/>
<g class="shimmer"><path d="M612 304h56M622 316h36M604 330h70M626 346h30M614 364h50"/></g>
<g class="swell">
  <g class="row" style="--y:300px"><path class="wave" style="--period:120px" d="${wave(300, 120, 5)}"/></g>
  <g class="row" style="--y:330px"><path class="wave" style="--period:160px" d="${wave(330, 160, 7)}"/></g>
  <g class="row" style="--y:372px"><path class="wave" style="--period:210px" d="${wave(372, 210, 10)}"/></g>
  <g class="row" style="--y:418px"><path class="wave" style="--period:260px" d="${wave(418, 260, 13)}"/></g>
</g>
<g class="caps">${Array.from({ length: 14 }, (_, i) => `<path d="M${(i * 173) % 700} ${310 + ((i * 53) % 120)} q8 -6 16 0" style="--at:${(i % 5) * 0.4}s"/>`).join("")}</g>
<ellipse class="shadow" cx="410" cy="352" rx="128" ry="9"/>
<g class="boat"><g class="buoy"><circle cx="604" cy="350" r="9"/><rect x="600" y="338" width="8" height="6" rx="1"/></g>
<g class="heel">
  <path class="mooring" d="M518 320 Q560 346 596 350"/>
  <g class="set"><path class="sail" d="M466 298 L466 176 L334 116 Q300 206 290 294 Q380 286 466 298 Z"/>
    <path class="seam" d="M466 268 Q380 258 296 262 M466 238 Q384 226 302 228 M466 208 Q388 194 310 192 M466 184 Q392 164 320 152"/>
    <path class="gaff" d="M466 176 L330 114"/></g>
  <g class="furled"><path class="bundle" d="M300 294 L462 298"/><path class="gaff" d="M308 288 L460 292"/>
    <path class="tie" d="M330 288v12M370 289v12M410 290v12M446 291v12"/></g>
  <path class="boom" d="M468 302 L282 296"/>
  <path class="mast" d="M468 330 L468 96"/>
  <g class="pennant"><path class="burgee" d="M468 98 l26 6 l-26 7z"/></g>
  <circle class="masthead" cx="468" cy="96" r="3"/>
  <g class="aboard"></g>
  <path class="tiller" d="M290 312 L330 304"/>
  <path class="hull" d="M286 314 Q410 326 520 306 L510 338 Q408 356 300 342 Z"/>
  <path class="boot" d="M300 338 Q408 352 511 334 L509 340 Q408 358 301 344 Z"/>
  <path class="rail" d="M286 314 Q410 326 520 306"/>
  <path class="rudder" d="M286 314 L278 340 L292 344 Z"/>
  <text class="more aboard-more" x="430" y="300"></text>
</g></g>
<g class="quay">
  <rect x="708" y="292" width="252" height="148" fill="url(#hb-stone)"/>
  <rect x="704" y="286" width="256" height="10" rx="2" class="coping"/>
  <rect x="722" y="270" width="12" height="18" rx="4" class="bollard"/>
  <g class="post"><rect x="932" y="200" width="5" height="88" class="iron"/><circle cx="934" cy="196" r="8" class="lantern"/>
    <circle cx="934" cy="196" r="44" class="glow" fill="url(#hb-glow)"/></g>
  <path class="signal" d="M850 288 V112 M824 132 H876"/>
  <g class="flag"></g>
  <g class="ashore"></g>
</g>
</svg>
<div class="reading"><svg viewBox="-26 -26 52 52" class="compass" aria-hidden="true"><circle r="23" class="ring"/>
  <text y="-12" class="pt">N</text><path class="needle" d="M0 -16 L6 8 L0 4 L-6 8 Z"/></svg>
  <p><strong class="kn">No wind heard</strong><span class="gusts"></span></p></div>`;

/** Where the wind comes from, in words. */
const POINTS = ["N", "NE", "E", "SE", "S", "SW", "W", "NW"];
const point = (deg) => POINTS[Math.round(deg / 45) % 8];
/** A person, standing or sat, in their member's colour. */
const person = (
  x,
  y,
  { name, colour, me },
  sat,
) => `<g class="person${me ? " me" : ""}" data-colour="${esc(colour ?? 1)}"
  transform="translate(${x} ${y})"><title>${esc(name)}</title>
  <path class="body" d="${sat ? "M-8 0 Q-9 -16 0 -18 Q9 -16 8 0Z" : "M-8 0 L-7 -22 Q0 -28 7 -22 L8 0Z"}"/>
  <circle class="head" cy="${sat ? -24 : -33}" r="7"/></g>`;
/** A name on the quay, on a pill of its own so it reads on the stone. */
const label = (x, y, { name, me }) => {
  const words = esc(String(name).slice(0, 10));
  const w = Math.max(28, String(name).slice(0, 10).length * 7.4 + 12);
  return `<g class="name${me ? " me" : ""}" transform="translate(${x} ${y})"><rect x="${-w / 2}" y="-11" width="${w}" height="17" rx="8.5"/><text y="2">${words}</text></g>`;
};
/** How many more there are than are drawn. */
const more = (n) => (n > 0 ? `+${n}` : "");

define(
  "harbour-scene",
  class extends HTMLElement {
    connectedCallback() {
      if (!this.firstChild) this.innerHTML = SCENE;
    }
    /** Draw what the cells say: `wind`, `gusts` (knots), `from` (degrees), `day`, `go` (true, false, or null
     * while it isn't known), and the crew (`name`, `colour`, `aboard`, `me`). */
    show({ wind, gusts, from, day, go, crew }) {
      const svg = this.querySelector("svg.scene");
      const kn = typeof wind === "number" ? wind : 0;
      // the wind blows toward its opposite: the boat heels, the burgee, flag, clouds and waves go, that way
      const east = typeof from === "number" ? Math.sin(((from + 180) * Math.PI) / 180) >= 0 : true;
      svg.classList.toggle("night", day === false);
      svg.classList.toggle("west", !east);
      svg.classList.toggle("stowed", go === false);
      svg.style.setProperty("--heel", `${(east ? 1 : -1) * Math.min(kn, 30) * 0.2}deg`);
      svg.style.setProperty("--swell", String(0.5 + Math.min(kn, 35) / 14));
      svg.style.setProperty("--chop", `${Math.max(2.5, 14 - kn / 2.5)}s`);
      svg.style.setProperty("--drift", `${Math.max(14, 160 / (1 + kn / 4))}s`);
      svg.style.setProperty("--flutter", `${Math.max(0.18, 1.2 - kn / 30)}s`);
      svg.style.setProperty("--caps", String(Math.max(0, Math.min(1, (kn - 9) / 12))));
      this.querySelector(".needle").setAttribute("transform", `rotate(${(from ?? 0) + 180})`);
      this.querySelector(".kn").textContent = typeof wind === "number" ? `${wind} knots` : "No wind heard";
      this.querySelector(".gusts").textContent =
        typeof gusts === "number" ? `gusts ${gusts} · from ${point(from ?? 0)}` : "";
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
        .map((c, i) => person(338 + i * 26, 326, c, true))
        .join("");
      svg.querySelector(".aboard-more").textContent = more(aboard.length - 4);
      svg.querySelector(".ashore").innerHTML =
        ashore
          .slice(0, 5)
          .map((c, i) => person(752 + i * 40, 288, c, false) + label(752 + i * 40, 312 + (i % 2) * 20, c))
          .join("") + (ashore.length > 5 ? `<text class="more" x="946" y="360">${more(ashore.length - 5)}</text>` : "");
      svg.querySelector("title").textContent =
        `The harbour: ${typeof wind === "number" ? `${wind} knots from ${point(from ?? 0)}` : "no wind heard yet"}, ` +
        `${aboard.length} aboard and ${ashore.length} ashore, ` +
        `${go === true ? "the sail set and the flag green: we sail" : go === false ? "the sail furled and the flag red: stay ashore" : "no flag yet"}.`;
    }
  },
);
