// The page at /harbour: do we sail? The wind at the harbour, what it has been and what it will be, who is aboard, and
// the most wind each of them will sail in, worked out into one answer. Nothing of it is worked out here: the page
// gives a member who has none their cells (`cells`, `catboat/compute`), the sources that bring the wind and the crew
// in and the formulas over them, and then draws what the cells say, kept up as they change. Whether I am aboard is
// the `crew` doc's; the most wind I will sail in is my `harbour/max_wind`, shared with everyone.
import { define } from "catboat/thing";

import "./harbour-art.js";

/** Where the harbour is, and what is asked of Open-Meteo there: the wind now, and each hour of two days. */
const PLACE = "Cowes, on the Solent";
const WEATHER =
  "https://api.open-meteo.com/v1/forecast?latitude=50.76&longitude=-1.30" +
  "&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day&hourly=wind_speed_10m" +
  "&wind_speed_unit=kn&timezone=auto&forecast_days=2";
/** The cells a member is given, in the order they read each other: each a value, a formula or a source. */
const CELLS = [
  ["sources/harbour-weather", { json: { kind: "fetch", url: WEATHER, every: 600_000, into: "~/harbour/weather" } }],
  ["sources/harbour-crew", { json: { kind: "doc", doc: "crew", into: "~/harbour/crew" } }],
  ["harbour/max_wind", { json: 18, shared: ["*"] }],
  ["harbour/wind", { formula: "{./weather}?.current?.wind_speed_10m" }],
  ["harbour/gusts", { formula: "{./weather}?.current?.wind_gusts_10m" }],
  ["harbour/from", { formula: "{./weather}?.current?.wind_direction_10m" }],
  ["harbour/day", { formula: "{./weather}?.current?.is_day === 1" }],
  [
    "harbour/ahead",
    {
      formula:
        "(({ current, hourly }) => ((i) => hourly.time.slice(i, i + 24).map((t, n) => ({ at: t.slice(11, 16), " +
        "kn: hourly.wind_speed_10m[i + n] })))(hourly.time.findIndex((t) => t.slice(0, 13) === current.time.slice(0, 13))))" +
        "({./weather})",
    },
  ],
  [
    "harbour/aboard",
    {
      formula:
        "({./crew} ?? []).filter((c) => c.fields.aboard).map((c) => ({ id: String(c.key), name: c.fields.name }))",
    },
  ],
  ["harbour/limits", { formula: "{/*/harbour/max_wind}" }],
  [
    "harbour/cautious",
    {
      formula:
        "{./aboard}.map((c) => ({ name: c.name, kn: {./limits}[c.id] ?? 99 }))" +
        ".reduce((a, c) => (c.kn < a.kn ? c : a), { name: '', kn: 99 })",
    },
  ],
  [
    "harbour/verdict",
    {
      formula:
        "{./aboard}.length < 2 ? { go: false, why: 'Two are needed aboard, and ' + ({./aboard}.length ? 'only one is' : 'no one is') }" +
        " : {./wind} > {./cautious}.kn ? { go: false, why: Math.round({./wind}) + ' knots is over ' + {./cautious}.name + \"'s \" + {./cautious}.kn }" +
        " : { go: true, why: Math.round({./wind}) + ' knots, under ' + {./cautious}.name + \"'s \" + {./cautious}.kn }",
    },
  ],
  ["harbour/next", { formula: "{./ahead}.find((h) => h.kn <= {./cautious}.kn)?.at ?? null" }],
  ["sources/harbour-winds", { json: { kind: "bag", from: "~/harbour/wind", keep: 48, into: "~/harbour/winds" } }],
];

const HTML = `<main class="harbour">
<catboat-doc id="mine" doc="cells" hidden></catboat-doc>
<catboat-doc id="crew" doc="crew" hidden></catboat-doc>
<header><h1>Do we sail?</h1><p class="place">${PLACE}</p></header>
<harbour-scene id="scene"></harbour-scene>
<section id="verdict" class="verdict" aria-live="polite"><p id="says" class="says">Listening for the wind…</p><p id="why" class="why"></p></section>
<section class="wind" aria-labelledby="wind-is"><h2 id="wind-is">The wind, before and ahead</h2>
  <svg id="chart" viewBox="0 0 640 200" role="img" aria-labelledby="chart-says"><title id="chart-says">The wind</title></svg>
  <p class="key"><span class="before">Heard, every ten minutes</span> <span class="ahead">Forecast, each hour</span> <span class="limit">The most the crew will sail in</span></p></section>
<section class="crew" aria-labelledby="crew-is"><h2 id="crew-is">Crew</h2><ul id="sailors"></ul>
  <form id="me"><label class="aboard"><input type="checkbox" id="aboard" /> I'm aboard</label>
  <label class="limit" for="limit">The most wind I'll sail in</label>
  <div class="slide"><input type="range" id="limit" min="6" max="35" step="1" /><output id="limit-is" for="limit"></output></div></form>
  <p id="said" role="status"></p></section>
<details class="workings"><summary>How it's worked out</summary>
  <p>Each line is one of your cells, kept up by the server whether this page is open or not. Change any of them in Compute, from your avatar.</p>
  <table><tbody id="cells"></tbody></table></details>
</main>`;

/** A cell's value, read. */
const value = (cell) => (cell?.json == null ? undefined : JSON.parse(cell.json));
/** Short, for the workings. */
const short = (v) => {
  const said = v === undefined ? "…" : JSON.stringify(v);
  return said.length > 48 ? `${said.slice(0, 47)}…` : said;
};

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
      // a member with none of the harbour's cells is given them, once
      let given = false;
      const give = () => {
        if (given) return;
        given = true;
        for (const [name, { json, formula, shared = [] }] of CELLS)
          if (!cell(name))
            void mine
              .write(
                "a-cell",
                null,
                { name, shared, ...(formula ? { formula } : { json: JSON.stringify(json) }) },
                this,
              )
              .then(said);
      };
      const draw = () => {
        const crew = [...crewDoc.children].map((c) => ({
          id: Number(c.getAttribute("key")),
          name: c.dataset.name ?? "",
          aboard: c.dataset.aboard === "1",
          me: c.dataset.me === "1",
        }));
        const verdict = read("verdict");
        const limits = read("limits") ?? {};
        const cautious = read("cautious");
        const wind = read("wind");
        $("scene").show({ wind, gusts: read("gusts"), from: read("from"), day: read("day"), go: verdict?.go, crew });
        // the answer, and why
        $("verdict").dataset.go = verdict ? String(verdict.go) : "";
        $("says").textContent = verdict ? (verdict.go ? "We sail" : "Stay ashore") : "Listening for the wind…";
        const next = read("next");
        $("why").textContent = verdict
          ? `${verdict.why}.${!verdict.go && next && read("aboard")?.length >= 2 ? ` Fair again from ${next}.` : ""}`
          : (cell("harbour/verdict")?.error ?? "");
        chart(read("winds") ?? [], read("ahead") ?? [], cautious?.kn < 99 ? cautious.kn : undefined);
        // the crew, each with the most wind they'll sail in; mine, mine to change
        $("sailors").innerHTML = "";
        for (const c of crew) {
          const li = document.createElement("li");
          li.className = c.aboard ? "on" : "off";
          li.style.setProperty("--hue", String((c.id * 137) % 360));
          const kn = limits[c.id];
          li.innerHTML = `<span class="dot"></span><span class="who"></span><span class="where">${c.aboard ? "aboard" : "ashore"}</span><span class="kn">${kn === undefined ? "" : `${kn} kn`}</span>`;
          li.querySelector(".who").textContent = c.me ? `${c.name} (you)` : c.name;
          if (c.name === cautious?.name && c.aboard) li.classList.add("cautious");
          $("sailors").append(li);
        }
        const me = crew.find((c) => c.me);
        if (me) $("aboard").checked = me.aboard;
        const max = value(cell("harbour/max_wind"));
        if (typeof max === "number" && document.activeElement !== $("limit")) $("limit").value = String(max);
        $("limit-is").textContent = `${$("limit").value} kn`;
        // the workings: each of the harbour's cells, what it is and what it holds now
        $("cells").innerHTML = "";
        for (const [name] of CELLS) {
          const c = cell(name);
          const tr = document.createElement("tr");
          tr.innerHTML = '<th></th><td><code></code></td><td class="is"></td>';
          tr.querySelector("th").textContent = name;
          tr.querySelector("code").textContent =
            c?.formula ?? (name.startsWith("sources/") ? short(value(c)) : "a value");
          tr.querySelector(".is").textContent = c?.error ? c.error : name.startsWith("sources/") ? "" : short(value(c));
          if (c?.error) tr.classList.add("error");
          $("cells").append(tr);
        }
      };
      /** The wind heard (the bag's readings, ten minutes apart) to the left of now, and the forecast to its right,
       * over the most the crew will sail in. */
      const chart = (before, ahead, limit) => {
        const svg = $("chart");
        const W = 640;
        const H = 200;
        const top = Math.max(30, limit ?? 0, ...before, ...ahead.map((h) => h.kn)) * 1.1;
        const y = (kn) => H - 28 - (kn / top) * (H - 44);
        const now = W * 0.34;
        const bx = (i) => now - (before.length - 1 - i) * ((now - 36) / 47);
        const ax = (i) => now + (i * (W - 12 - now)) / 23;
        const line = (pts) => pts.map(([x, v], i) => `${i ? "L" : "M"}${x.toFixed(1)} ${y(v).toFixed(1)}`).join(" ");
        const past = before.map((v, i) => [bx(i), v]);
        const next = ahead.map((h, i) => [ax(i), h.kn]);
        const area = (pts) => (pts.length ? `${line(pts)} L${pts.at(-1)[0]} ${y(0)} L${pts[0][0]} ${y(0)} Z` : "");
        let grid = "";
        for (let kn = 0; kn <= top; kn += 10)
          grid += `<path class="grid" d="M36 ${y(kn)} H${W - 8}"/><text class="tick" x="30" y="${y(kn) + 4}">${kn}</text>`;
        const hours = ahead
          .map((h, i) => (i % 6 === 3 ? `<text class="hour" x="${ax(i)}" y="${H - 8}">${h.at}</text>` : ""))
          .join("");
        svg.innerHTML =
          `<title id="chart-says">${limit === undefined ? "The wind" : `The wind, and the crew's limit of ${limit} knots`}</title>${grid}` +
          (limit === undefined
            ? ""
            : `<rect class="over" x="36" y="16" width="${W - 44}" height="${Math.max(0, y(limit) - 16)}"/>` +
              `<path class="limit" d="M36 ${y(limit)} H${W - 8}"/><text class="limit-is" x="42" y="${y(limit) - 6}">${limit} kn</text>`) +
          `<path class="ahead-area" d="${area(next)}"/><path class="ahead" d="${line(next)}"/>` +
          `<path class="before-area" d="${area(past)}"/><path class="before" d="${line(past)}"/>` +
          `<path class="now" d="M${now} 16 V${H - 28}"/><text class="hour now-is" x="${now}" y="${H - 8}">now</text>${hours}` +
          (past.length ? `<circle class="here" cx="${past.at(-1)[0]}" cy="${y(past.at(-1)[1])}" r="5"/>` : "");
      };
      mine.addEventListener("changed", () => {
        give();
        draw();
      });
      crewDoc.addEventListener("changed", draw);
      $("aboard").addEventListener("change", async () => {
        const me = crewDoc.querySelector('[data-me="1"]');
        if (me)
          said(await crewDoc.write("a-sailor", me.getAttribute("key"), { aboard: $("aboard").checked ? 1 : 0 }, this));
      });
      $("limit").addEventListener("input", () => ($("limit-is").textContent = `${$("limit").value} kn`));
      $("limit").addEventListener("change", async () => {
        said(await mine.write("a-cell", "harbour/max_wind", { json: String(Number($("limit").value)) }, this));
      });
      $("me").addEventListener("submit", (e) => e.preventDefault());
    }
  },
);
