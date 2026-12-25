// The map of Japan's docs on catboat: who reads and writes each, and its rules in a line. Placed by hand.
// `bun examples/japan/map.ts` writes map.svg beside it. The app's own Map view is `components/japan-map.ts`.

const W = 1180;
const H = 640;
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

const who = {
  member: { label: "member", colour: "#2e7d32" },
  agent: { label: "agent", colour: "#5f6670" },
  pocket: { label: "pocket link", colour: "#7b3fc4" },
} as const;
type Who = keyof typeof who;
type Chip = [Who, "w" | "r"];

const out: string[] = [];
const text = (x: number, y: number, s: string, cls: string, anchor = "start") =>
  out.push(`<text x="${x}" y="${y}" class="${cls}" text-anchor="${anchor}">${esc(s)}</text>`);

function chip(x: number, y: number, [k, how]: Chip) {
  const { label, colour } = who[k];
  const w = label.length * 6.4 + 16;
  const fill = how === "w" ? colour : "#fff";
  const ink = how === "w" ? "#fff" : colour;
  out.push(
    `<rect x="${x}" y="${y}" width="${w}" height="18" rx="9" fill="${fill}" stroke="${colour}" stroke-width="1.5"/>`,
  );
  text(x + w / 2, y + 13, label, "chip", "middle");
  out[out.length - 1] = out[out.length - 1]!.replace('class="chip"', `class="chip" style="fill: ${ink}"`);
  return w;
}

const BW = 270;
const BH = 195;
function doc(x: number, y: number, d: { route: string; is: string; kinds: string; chips: Chip[]; rules: string[] }) {
  out.push(
    `<rect x="${x}" y="${y}" width="${BW}" height="${BH}" rx="8" class="box"/>`,
    `<path d="M${x} ${y + 8} a8 8 0 0 1 8 -8 h${BW - 16} a8 8 0 0 1 8 8 v22 h-${BW} z" class="head"/>`,
  );
  text(x + 12, y + 20, d.route, "route");
  text(x + 12, y + 48, d.is, "is");
  text(x + 12, y + 68, d.kinds, "kinds");
  let cx = x + 12;
  for (const c of d.chips) cx += chip(cx, y + 82, c) + 6;
  d.rules.forEach((r, i) => text(x + 12, y + 122 + i * 16, r, "rule"));
}

function arrow(x1: number, y1: number, x2: number, y2: number, label: string) {
  const L = 10;
  const hw = 5;
  const long = Math.hypot(x2 - x1, y2 - y1);
  const dx = (x2 - x1) / long;
  const dy = (y2 - y1) / long;
  const bx = x2 - dx * L;
  const by = y2 - dy * L;
  out.push(`<line x1="${x1}" y1="${y1}" x2="${bx}" y2="${by}" class="link"/>`);
  const px = -dy * hw;
  const py = dx * hw;
  out.push(`<path d="M${x2} ${y2} L${bx + px} ${by + py} L${bx - px} ${by - py} z" class="linkhead"/>`);
  text((x1 + x2) / 2, (y1 + y2) / 2 - 8, label, "linklabel", y1 === y2 ? "middle" : "end");
}

text(30, 38, "Japan — travel card decks, day timeline & live map on catboat", "title");
text(
  30,
  58,
  "One <catboat-doc> per deck switches live between Deck, Timeline and Map views; QR opens a pocket link. A chip is who reads it (ring) or writes it (filled).",
  "sub",
);

doc(30, 95, {
  route: "decks",
  is: "Every deck in the trip, with live stops, time & km",
  kinds: "a-deck",
  chips: [
    ["member", "w"],
    ["agent", "w"],
  ],
  rules: [
    "• everyone in sees and adds decks",
    "• stops, visited, mins & route km computed in SQL",
    "• cover: the first file by day and time, planned",
    "   cards before options; else the first photo",
  ],
});

doc(430, 95, {
  route: "deck/<id>",
  is: "One deck: Deck · Timeline · Map over one doc",
  kinds: "the-deck, a-card",
  chips: [
    ["member", "w"],
    ["agent", "w"],
  ],
  rules: [
    "• planned cards numbered 1..N by day and time",
    "• end time computed from start + mins",
    "• opt=1 marks a backup option (off the route line)",
    "• QR opens read-only pocket link /deck?link=…",
    "• deleting the deck removes its cards",
  ],
});

doc(840, 95, {
  route: "/deck?link=…",
  is: "Pocket deck on a phone (carried link, no login)",
  kinds: "the-deck, a-card",
  chips: [["pocket", "r"]],
  rules: [
    "• same Deck · Timeline · Map views, read-only",
    "• never sees path or member links",
    "• updates live while people or agents edit",
    "• writes refused cleanly (nothing changed)",
  ],
});

doc(30, 365, {
  route: "calendar",
  is: "Whole-trip schedule, by day & time",
  kinds: "a-plan",
  chips: [
    ["member", "w"],
    ["agent", "w"],
  ],
  rules: [
    "• planned cards (opt=0) across every deck",
    "• ordered by day, start time, deck",
    "• drag to move day/time or how long (15m snap)",
    "• clicking any stop opens its deck",
  ],
});

doc(430, 365, {
  route: "members",
  is: "Who's in & links for AI agents",
  kinds: "a-member, a-link",
  chips: [
    ["member", "w"],
    ["agent", "r"],
  ],
  rules: [
    "• catboat's trust network",
    "• invite travel companions or create agent links",
    "• agents never see links or invite members",
    "• member removal hands decks to inviter",
  ],
});

doc(840, 365, {
  route: "instructions",
  is: "What an agent is told of the trip at its door",
  kinds: "a-word",
  chips: [
    ["member", "r"],
    ["agent", "r"],
  ],
  rules: ["• each deck as it is now: stops, options & km", "• japan.md after it: docs, fields, worked calls"],
});

arrow(300, 192, 430, 192, "open #/deck/<id>");
arrow(700, 192, 840, 192, "QR / pocket link");
arrow(165, 365, 430, 260, "jump to deck");

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}">
<style>
  text { font-family: system-ui, -apple-system, sans-serif; fill: #1d2129; }
  .title { font-size: 18px; font-weight: 600; }
  .sub { font-size: 13px; fill: #5f6670; }
  .box { fill: #fff; stroke: #c9cfd8; stroke-width: 1.5; }
  .head { fill: #eef2f7; }
  .route { font-size: 13px; font-weight: 600; font-family: ui-monospace, SFMono-Regular, monospace; }
  .is { font-size: 12px; fill: #333; }
  .kinds { font-size: 11px; font-family: ui-monospace, SFMono-Regular, monospace; fill: #5f6670; }
  .chip { font-size: 11px; font-weight: 500; }
  .rule { font-size: 11px; fill: #444; }
  .link { stroke: #6e7781; stroke-width: 1.5; }
  .linkhead { fill: #6e7781; }
  .linklabel { font-size: 11px; fill: #5f6670; }
</style>
<rect width="${W}" height="${H}" fill="#f8fafc"/>
${out.join("\n")}
</svg>
`;

await Bun.write(new URL("./map.svg", import.meta.url), svg);
console.log("Wrote examples/japan/map.svg");
