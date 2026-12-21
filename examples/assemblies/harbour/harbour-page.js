// The page at /harbour: do we sail? The wind at the harbour, what it has been and what it will be, who is aboard, and
// the most wind each of them will sail in, worked out into one answer. Nothing of it is worked out here: what the
// harbour needs of each member's compute is `harbour.needs.json` (the sources that bring the wind and the crew in, and
// the formulas over them), which each member sets up in Needs; the page draws what their cells say, kept up as they
// change, and, while some aren't set up, says so and opens Needs. Whether I am aboard is the `crew` doc's; the most wind
// I will sail in is my `harbour/max_wind`, shared with everyone.
// the panels it opens, Compute and Needs: the page's own, which loads each when first opened, are these same ones
import "catboat/the-cells";
import "catboat/the-needs";
import { define } from "catboat/thing";

import "./harbour-art.js";

/** Where the harbour is: the wind is asked of Open-Meteo there (`harbour.needs.json`). */
const PLACE = "Cowes, on the Solent";
/** The harbour's needs, by the file that says them. */
const FILE = "harbour.needs.json";
/** The workings' parts, in order, and which a need is: a source; a cell shared with everyone; a formula; or a value
 * kept (the bag's, made before its source, so a source keeps the way of the cell it writes and it draws as a line). */
const group = ({ what, need }) =>
  what === "source" ? "source" : need.shared ? "shared" : need.formula ? "formula" : "kept";
const GROUPS = [
  ["source", "Sources: what the server runs for you, page open or not"],
  ["theirs", "From the crew: a cell of yours reading one of theirs, which the server runs for them"],
  ["shared", "Yours, shared with everyone"],
  ["formula", "Formulas: each worked out again when what it reads changes"],
  ["kept", "Kept by the bag"],
];

const HTML = `<main class="harbour">
<catboat-doc id="mine" doc="cells" hidden></catboat-doc>
<catboat-doc id="crew" doc="crew" hidden></catboat-doc>
<catboat-doc id="asked" doc="needs" hidden></catboat-doc>
<catboat-doc id="theirs" hidden></catboat-doc>
<header><h1>Do we sail?</h1><p class="place">${PLACE}</p></header>
<harbour-scene id="scene"></harbour-scene>
<section id="verdict" class="verdict" aria-live="polite"><p id="says" class="says">Listening for the wind…</p><p id="why" class="why"></p>
  <p id="heard" class="heard"></p>
  <p id="unset" class="unset" hidden><span id="unset-is"></span> <button type="button" id="set-up" hidden>Set them up</button></p></section>
<section class="wind" aria-labelledby="wind-is"><h2 id="wind-is">The wind, before and ahead</h2>
  <svg id="chart" viewBox="0 0 640 200" role="img" aria-labelledby="chart-says"><title id="chart-says">The wind</title></svg>
  <p class="key"><span class="before" id="before-is">Heard, every ten minutes</span> <span class="ahead">Forecast, each hour</span> <span class="limit">The most the crew will sail in</span></p></section>
<section class="crew" aria-labelledby="crew-is"><h2 id="crew-is">Crew</h2><ul id="sailors"></ul>
  <form id="me"><label class="aboard"><input type="checkbox" id="aboard" /> I'm aboard</label>
  <label class="limit" for="limit">The most wind I'll sail in</label>
  <div class="slide"><input type="range" id="limit" min="6" max="35" step="1" /><output id="limit-is" for="limit"></output></div></form>
  <p id="said" role="status"></p></section>
<details class="workings"><summary>How it's worked out</summary>
  <p>Each line is one of your cells. The answer above is <code>harbour/verdict</code>, a formula of yours: change it,
  and only your answer changes. Try <code>{./gusts}</code> in place of <code>{./wind}</code>, or ask that
  <code>{./day}</code> is true.</p>
  <p><button type="button" id="open-compute" hidden>Open Compute</button></p>
  <table id="rows"><colgroup><col class="name" /><col /><col class="is" /></colgroup></table></details>
</main>`;

/** A cell's value, read. */
const value = (cell) => (cell?.json == null ? undefined : JSON.parse(cell.json));
/** Short, for the workings. */
const short = (v) => {
  const said = v === undefined ? "…" : JSON.stringify(v);
  return said.length > 48 ? `${said.slice(0, 47)}…` : said;
};
/** A time the server said, as this page's clock says it. */
const clock = (at) => new Date(at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });

define(
  "harbour-page",
  class extends HTMLElement {
    connectedCallback() {
      this.setAttribute("data-catboat-page", "");
      if (this.firstChild) return;
      this.innerHTML = HTML;
      const $ = (id) => this.querySelector(`#${id}`);
      const mine = $("mine");
      const crewDoc = $("crew");
      const cell = (name) => [...mine.children].find((c) => c.getAttribute("key") === name)?.dataset;
      const read = (name) => value(cell(`harbour/${name}`));
      const said = (no) => ($("said").textContent = no || "");
      // the harbour's needs, as my `needs` doc says them: each set up by me in Needs, never here
      const needs = () =>
        [...$("asked").children]
          .map((n) => ({ ...n.dataset, key: n.getAttribute("key"), need: JSON.parse(n.dataset.need ?? "{}") }))
          .filter((n) => n.file === FILE);
      // the page's panels, where it has them: Compute, and Needs
      for (const [button, id] of [
        ["open-compute", "cells"],
        ["set-up", "needs"],
      ]) {
        const panel = document.getElementById(id);
        if (typeof panel?.show !== "function") continue;
        $(button).hidden = false;
        $(button).addEventListener("click", () => panel.show());
      }
      const draw = () => {
        const asked = needs();
        const unset = asked.filter((n) => n.met !== "true" && n.optional !== "true").length;
        $("unset").hidden = unset === 0;
        $("unset-is").textContent = !unset
          ? ""
          : unset === asked.length
            ? "The harbour is worked out by cells of yours, not set up yet: in Needs, at your avatar."
            : `${unset === 1 ? "One of the harbour's cells isn't" : `${unset} of the harbour's cells aren't`} set up yet: in Needs, at your avatar.`;
        const crew = [...crewDoc.children].map((c) => ({
          id: Number(c.getAttribute("key")),
          name: c.dataset.name ?? "",
          aboard: c.dataset.aboard === "1",
          me: c.dataset.me === "1",
          colour: c.dataset.colour,
        }));
        const verdict = read("verdict");
        const limits = read("limits") ?? {};
        const cautious = read("cautious");
        const wind = read("wind");
        const go = typeof verdict?.go === "boolean" ? verdict.go : null;
        $("scene").show({ wind, gusts: read("gusts"), from: read("from"), day: read("day"), go, crew });
        // the answer, and why; and where the wind is heard from, and when
        $("verdict").dataset.go = go === null ? "" : String(go);
        // with no wind yet, its source says why; where the one there is isn't up to date, it says so itself
        const unheard = wind === undefined ? cell("sources/harbour-weather")?.error : undefined;
        const late = wind === undefined ? undefined : cell("harbour/wind")?.trouble;
        $("says").textContent =
          go === true
            ? "We sail"
            : go === false
              ? "Stay ashore"
              : unset && !cell("harbour/verdict")
                ? "Not set up yet"
                : "Listening for the wind…";
        const next = read("next");
        $("why").textContent = unheard
          ? `The wind can't be heard: ${unheard}`
          : verdict
            ? `${verdict.why}.${go === false && next && read("aboard")?.length >= 2 ? ` Fair again from ${next}.` : ""}`
            : (cell("harbour/verdict")?.error ?? "");
        // the weather I read from another member's was heard when theirs was: a formula keeps no time, their cell does
        const weather = cell("harbour/weather");
        const from = /^\{\/(\d+)\/harbour\/weather\}$/.exec(weather?.formula ?? "");
        const theirs = from ? `cells/${from[1]}` : "";
        if (($("theirs").getAttribute("doc") ?? "") !== theirs) $("theirs").setAttribute("doc", theirs);
        const at = from
          ? [...$("theirs").children].find((c) => c.getAttribute("key") === "harbour/weather")?.dataset.at
          : weather?.at;
        const by = from && crew.find((c) => c.id === Number(from[1]))?.name;
        const when = `heard ${by ? `for ${by} ` : ""}at ${clock(at)}`;
        $("heard").textContent = !at
          ? ""
          : late
            ? `Going by the last wind ${when}. It can't be heard now: ${late}`
            : `From Open-Meteo, ${when}, by the server, page open or not.`;
        $("heard").dataset.late = late ? "1" : "";
        chart(read("winds") ?? [], read("ahead") ?? [], wind, cautious?.kn);
        // the crew in their colours, each with the most wind they'll sail in; mine, mine to change
        $("sailors").innerHTML = "";
        for (const c of crew) {
          const li = document.createElement("li");
          li.className = c.aboard ? "on" : "off";
          if (c.colour) li.dataset.colour = c.colour;
          const kn = limits[c.id];
          li.innerHTML = `<span class="dot"></span><span class="who"></span><span class="where">${c.aboard ? "aboard" : "ashore"}</span><span class="kn">${typeof kn === "number" ? `${kn} kn` : ""}</span>`;
          li.querySelector(".who").textContent = c.me ? `${c.name} (you)` : c.name;
          if (String(c.id) === cautious?.id && c.aboard) li.classList.add("cautious");
          $("sailors").append(li);
        }
        const me = crew.find((c) => c.me);
        if (me) $("aboard").checked = me.aboard;
        const max = value(cell("harbour/max_wind"));
        if (typeof max === "number" && document.activeElement !== $("limit")) $("limit").value = String(max);
        knots();
        // the workings: each of the harbour's cells by its kind, what it is and what it holds now, or that it isn't
        // set up
        for (const body of $("rows").querySelectorAll("tbody")) body.remove();
        for (const [kind, title] of GROUPS) {
          const body = document.createElement("tbody");
          body.innerHTML = `<tr class="group"><th colspan="3"></th></tr>`;
          body.querySelector("th").textContent = title;
          for (const n of asked) {
            // a source used from another member's is no source of mine: it is the cell it feeds, reading theirs
            const used = group(n) === "source" && n.met === "true" && !cell(n.key);
            if ((used ? "theirs" : group(n)) !== kind) continue;
            const key = used ? n.need.json.into.slice(2) : n.key;
            const c = cell(key);
            const whose = crew.find((m) => m.id === Number(/^\{\/(\d+)\//.exec(c?.formula ?? "")?.[1]))?.name;
            const is = kind === "source" || !c ? "" : used ? (whose ? `${whose}'s` : "") : short(value(c));
            const tr = document.createElement("tr");
            tr.innerHTML = '<th></th><td><code></code></td><td class="is"></td>';
            tr.querySelector("th").textContent = key;
            tr.querySelector("code").textContent = !c
              ? "not set up"
              : (c.formula ?? (kind === "source" ? short(value(c)) : "a value"));
            tr.querySelector(".is").textContent = c?.error || is;
            if (c?.error) tr.classList.add("error");
            if (!c) tr.classList.add("unset");
            body.append(tr);
          }
          // a part with none, none read from the crew, is left out
          if (body.children.length > 1) $("rows").append(body);
        }
      };
      /** The wind heard (the bag's readings, ten minutes apart) to the left of now, and from it, the forecast to its
       * right, over the most the crew will sail in. Now moves right as the bag fills. */
      const chart = (heard, coming, wind, limit) => {
        const svg = $("chart");
        const before = heard.filter(Number.isFinite);
        const ahead = coming.filter((h) => Number.isFinite(h?.kn));
        const W = 640;
        const H = 200;
        const step = (W * 0.34 - 36) / 47;
        const now = Math.max(64, 36 + (before.length - 1) * step);
        const top = Math.max(30, Number.isFinite(limit) ? limit : 0, ...before, ...ahead.map((h) => h.kn)) * 1.1;
        const y = (kn) => H - 28 - (kn / top) * (H - 44);
        const bx = (i) => now - (before.length - 1 - i) * step;
        const ax = (i) => now + (i * (W - 12 - now)) / 23;
        const line = (pts) => pts.map(([x, v], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
        const past = before.map((v, i) => [bx(i), v]);
        const from = Number.isFinite(wind) ? wind : ahead[0]?.kn;
        const next = from === undefined ? [] : [[now, from], ...ahead.slice(1).map((h, i) => [ax(i + 1), h.kn])];
        const area = (pts) => (pts.length ? `${line(pts)} L${pts.at(-1)[0]} ${y(0)} L${pts[0][0]} ${y(0)} Z` : "");
        let grid = "";
        for (let kn = 0; kn <= top; kn += 10)
          grid += `<path class="grid" d="M36 ${y(kn)} H${W - 8}"/><text class="tick" x="30" y="${y(kn) + 4}">${kn}</text>`;
        const hours = ahead
          .map((h, i) => (i % 6 === 3 ? `<text class="hour" x="${ax(i)}" y="${H - 8}">${h.at}</text>` : ""))
          .join("");
        const known = Number.isFinite(limit);
        svg.innerHTML =
          `<title id="chart-says">${known ? `The wind, and the crew's limit of ${limit} knots` : "The wind"}</title>${grid}` +
          (known
            ? `<rect class="over" x="36" y="16" width="${W - 44}" height="${Math.max(0, y(limit) - 16)}"/>` +
              `<path class="limit" d="M36 ${y(limit)} H${W - 8}"/>`
            : "") +
          `<path class="ahead-area" d="${area(next)}"/><path class="ahead" d="${line(next)}"/>` +
          `<path class="before-area" d="${area(past)}"/><path class="before" d="${line(past)}"/>` +
          `<path class="now" d="M${now} 16 V${H - 28}"/><text class="hour now-is" x="${now}" y="${H - 8}">now</text>${hours}` +
          (past.length ? `<circle class="here" cx="${past.at(-1)[0]}" cy="${y(past.at(-1)[1])}" r="5"/>` : "") +
          (known ? `<text class="limit-is" x="42" y="${y(limit) - 6}">${limit} kn</text>` : "");
        $("before-is").textContent =
          before.length < 6
            ? `Heard, every ten minutes: ${["none yet", "one reading so far"][before.length] ?? `${before.length} readings so far`}`
            : "Heard, every ten minutes";
      };
      const knots = () => {
        $("limit-is").textContent = `${$("limit").value} kn`;
        $("limit").setAttribute("aria-valuetext", `${$("limit").value} knots`);
      };
      for (const doc of [mine, crewDoc, $("asked"), $("theirs")]) doc.addEventListener("changed", draw);
      $("aboard").addEventListener("change", async () => {
        const me = crewDoc.querySelector('[data-me="1"]');
        if (me)
          said(await crewDoc.write("a-sailor", me.getAttribute("key"), { aboard: $("aboard").checked ? 1 : 0 }, this));
      });
      $("limit").addEventListener("input", knots);
      $("limit").addEventListener("change", async () => {
        said(await mine.write("a-cell", "harbour/max_wind", { json: String(Number($("limit").value)) }, this));
      });
      $("me").addEventListener("submit", (e) => e.preventDefault());
    }
  },
);
