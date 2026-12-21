// The page at /harbour: do we sail? The wind at the harbour, what it has been and what it will be, who is aboard, and
// the most wind each of them will sail in, worked out into one answer. Nothing of it is worked out here: the page
// gives a member who has none of the harbour's cells their cells (`cells`, `catboat/compute`), the sources that bring
// the wind and the crew in and the formulas over them, and then draws what the cells say, kept up as they change.
// Whether I am aboard is the `crew` doc's; the most wind I will sail in is my `harbour/max_wind`, shared with everyone.
import { define } from "catboat/thing";

import "./harbour-art.js";

/** Where the harbour is, and what is asked of Open-Meteo there: the wind now, and each hour of two days. */
const PLACE = "Cowes, on the Solent";
const WEATHER =
  "https://api.open-meteo.com/v1/forecast?latitude=50.76&longitude=-1.30" +
  "&current=wind_speed_10m,wind_direction_10m,wind_gusts_10m,is_day&hourly=wind_speed_10m" +
  "&wind_speed_unit=kn&timezone=auto&forecast_days=2";
const NUMBER = "application/json; shows=number";
/** The cells a member is given, in the order they read each other: each a value, a formula or a source, and what
 * the workings call it. A formula says what it gives while something it reads isn't there yet, never an error. */
const CELLS = [
  [
    "sources/harbour-weather",
    "source",
    { json: { kind: "fetch", url: WEATHER, every: 600_000, into: "~/harbour/weather" } },
  ],
  ["sources/harbour-crew", "source", { json: { kind: "doc", doc: "crew", into: "~/harbour/crew" } }],
  ["harbour/max_wind", "shared", { json: 18, shared: ["*"], type: NUMBER }],
  [
    "harbour/wind",
    "formula",
    {
      formula:
        "typeof {./weather}?.current?.wind_speed_10m === 'number' ? Math.round({./weather}.current.wind_speed_10m) : undefined",
      type: NUMBER,
    },
  ],
  [
    "harbour/gusts",
    "formula",
    {
      formula:
        "typeof {./weather}?.current?.wind_gusts_10m === 'number' ? Math.round({./weather}.current.wind_gusts_10m) : undefined",
      type: NUMBER,
    },
  ],
  ["harbour/from", "formula", { formula: "{./weather}?.current?.wind_direction_10m", type: NUMBER }],
  ["harbour/day", "formula", { formula: "{./weather}?.current?.is_day === 1" }],
  [
    "harbour/ahead",
    "formula",
    {
      formula:
        "{./weather}?.hourly ? (({ current, hourly }) => ((i) => hourly.time.slice(i, i + 24).map((t, n) => ({ at: t.slice(11, 16), " +
        "kn: hourly.wind_speed_10m[i + n] })))(Math.max(0, hourly.time.findIndex((t) => t.slice(0, 13) === current.time.slice(0, 13)))))" +
        "({./weather}) : []",
    },
  ],
  [
    "harbour/aboard",
    "formula",
    {
      formula:
        "({./crew} ?? []).filter((c) => c.fields.aboard).map((c) => ({ id: String(c.key), name: c.fields.name }))",
    },
  ],
  ["harbour/limits", "formula", { formula: "{/*/harbour/max_wind}" }],
  [
    "harbour/cautious",
    "formula",
    {
      formula:
        "({./aboard} ?? []).filter((c) => typeof ({./limits} ?? {})[c.id] === 'number')" +
        ".map((c) => ({ id: c.id, name: c.name, kn: {./limits}[c.id] }))" +
        ".reduce((a, c) => (a === null || c.kn < a.kn ? c : a), null)",
    },
  ],
  [
    "harbour/verdict",
    "formula",
    {
      formula:
        "({./aboard} ?? []).length < 2 ? { go: false, why: 'Two are needed aboard, and ' + (({./aboard} ?? []).length ? 'only one is' : 'no one is') }" +
        " : typeof {./wind} !== 'number' ? { go: null, why: 'Waiting for the wind' }" +
        ' : !{./cautious} ? { go: null, why: "Waiting for the crew\'s limits" }' +
        " : {./wind} > {./cautious}.kn ? { go: false, why: {./wind} + ' knots is over ' + {./cautious}.name + \"'s \" + {./cautious}.kn }" +
        " : { go: true, why: {./wind} + ' knots, within ' + {./cautious}.name + \"'s \" + {./cautious}.kn }",
    },
  ],
  [
    "harbour/next",
    "formula",
    { formula: "{./cautious} ? (({./ahead} ?? []).slice(1).find((h) => h.kn <= {./cautious}.kn)?.at ?? null) : null" },
  ],
  // the bag's own cell, made first so it is drawn as a line in Compute: a source keeps the way of a cell it writes
  ["harbour/winds", "kept", { json: [], type: "application/json; shows=line" }],
  [
    "sources/harbour-winds",
    "source",
    { json: { kind: "bag", from: "~/harbour/wind", keep: 48, into: "~/harbour/winds" } },
  ],
];
/** The workings' parts, in order. */
const GROUPS = [
  ["source", "Sources: what the server runs for you, page open or not"],
  ["shared", "Yours, shared with everyone"],
  ["formula", "Formulas: each worked out again when what it reads changes"],
  ["kept", "Kept by the bag"],
];

const HTML = `<main class="harbour">
<catboat-doc id="mine" doc="cells" hidden></catboat-doc>
<catboat-doc id="crew" doc="crew" hidden></catboat-doc>
<header><h1>Do we sail?</h1><p class="place">${PLACE}</p></header>
<harbour-scene id="scene"></harbour-scene>
<section id="verdict" class="verdict" aria-live="polite"><p id="says" class="says">Listening for the wind…</p><p id="why" class="why"></p>
  <p id="heard" class="heard"></p></section>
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
      // a member who has never had the harbour is given its cells, once; one who has keeps what they made of it, a
      // cell taken away staying away. The server says which: my `harbour/max_wind` is added first, and is refused
      // where I have one (the doc can't say: it says it changed, empty, before the server has said what I have).
      // That refusal is asked by an element of no page's, so it is answered to the page alone, not said on it
      let given = false;
      const add = ([name, , { json, formula, shared = [], type }], by = this) =>
        mine.write(
          "a-cell",
          null,
          { name, shared, ...(type ? { type } : {}), ...(formula ? { formula } : { json: JSON.stringify(json) }) },
          by,
        );
      const give = async () => {
        if (given) return;
        given = true;
        const first = CELLS.find(([name]) => name === "harbour/max_wind");
        const no = await add(first, document.createElement("span"));
        if (no) return void (no.startsWith("there is a cell called") || said(no));
        // written together: one that is refused is said, and no other's answer says it away
        for (const each of CELLS) if (each !== first) void add(each).then((no) => no && said(no));
      };
      const compute = document.getElementById("cells");
      if (typeof compute?.show === "function") {
        $("open-compute").hidden = false;
        $("open-compute").addEventListener("click", () => compute.show());
      }
      const draw = () => {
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
        const unheard = wind === undefined ? cell("sources/harbour-weather")?.error : undefined;
        $("says").textContent = go === true ? "We sail" : go === false ? "Stay ashore" : "Listening for the wind…";
        const next = read("next");
        $("why").textContent = unheard
          ? `The wind can't be heard: ${unheard}`
          : verdict
            ? `${verdict.why}.${go === false && next && read("aboard")?.length >= 2 ? ` Fair again from ${next}.` : ""}`
            : (cell("harbour/verdict")?.error ?? "");
        const at = cell("harbour/weather")?.at;
        $("heard").textContent = at ? `From Open-Meteo, heard at ${clock(at)}, by the server, page open or not.` : "";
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
        // the workings: each of the harbour's cells by its kind, what it is and what it holds now
        for (const body of $("rows").querySelectorAll("tbody")) body.remove();
        for (const [kind, title] of GROUPS) {
          const body = document.createElement("tbody");
          body.innerHTML = `<tr class="group"><th colspan="3"></th></tr>`;
          body.querySelector("th").textContent = title;
          for (const [name] of CELLS.filter(([, k]) => k === kind)) {
            const c = cell(name);
            const tr = document.createElement("tr");
            tr.innerHTML = '<th></th><td><code></code></td><td class="is"></td>';
            tr.querySelector("th").textContent = name;
            tr.querySelector("code").textContent = c?.formula ?? (kind === "source" ? short(value(c)) : "a value");
            tr.querySelector(".is").textContent = c?.error ? c.error : kind === "source" ? "" : short(value(c));
            if (c?.error) tr.classList.add("error");
            body.append(tr);
          }
          $("rows").append(body);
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
      mine.addEventListener("changed", () => {
        void give();
        draw();
      });
      crewDoc.addEventListener("changed", draw);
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
