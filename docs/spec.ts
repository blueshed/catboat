// The spec's picture, `docs/spec.svg`: the loop's phases as `docs/spec.md` names them, and beside the loop what it
// says sits there, each with the open todos that name it (`todo.jsonl`). `bun run phases` draws it again; a test
// fails while it is behind either.

type Todo = { n: number; status: string; phase: string };
type Box = { title: string; slugs: string[]; n?: number };

/** The phases an app writes: its queries and its web components. Every other is lightsail's. */
const APP = new Set(["query", "query-again", "component", "component-again"]);

/** The loop's phases from the spec's table, and what sits beside it from its list. */
export function phases(spec: string) {
  const loop: Box[] = [...spec.matchAll(/^\| (\d+) +\| ([^|]+?) +\| `([a-z-]+)` +\|/gm)].map((m) => ({
    n: Number(m[1]),
    title: m[2]!,
    slugs: [m[3]!],
  }));
  const beside: Box[] = [...spec.matchAll(/^- \*\*([^*]+)\*\* \(([^)]+)\):/gm)].map((m) => ({
    title: m[1]!,
    slugs: [...m[2]!.matchAll(/`([a-z-]+)`/g)].map((s) => s[1]!),
  }));
  return { loop, beside };
}

const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll("<", "&lt;");

/** The picture, drawn from the spec's words and the todos. */
export function draw(spec: string, todos: string) {
  const open = new Map<string, number[]>();
  for (const line of todos.split("\n").filter(Boolean)) {
    const t = JSON.parse(line) as Todo;
    if (t.status === "open") open.set(t.phase, [...(open.get(t.phase) ?? []), t.n]);
  }
  const { loop, beside } = phases(spec);
  const [W, BW, BH, GAP, X0] = [980, 215, 96, 18, 30];
  const out: string[] = [];
  const box = (x: number, y: number, w: number, h: number, kind: string, b: Box, wrap: number) => {
    const nums = b.slugs.flatMap((s) => open.get(s) ?? []);
    out.push(`<g class="${kind}"><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="8"/>`);
    out.push(`<text class="h" x="${x + w / 2}" y="${y + 22}">${esc(b.title)}</text>`);
    out.push(`<text class="s" x="${x + w / 2}" y="${y + 42}">${b.n ? `${b.n} · ` : ""}${b.slugs.join(", ")}</text>`);
    const lines = nums.length
      ? Array.from({ length: Math.ceil(nums.length / wrap) }, (_, k) => nums.slice(k * wrap, k * wrap + wrap))
      : [];
    if (!lines.length) out.push(`<text class="n" x="${x + w / 2}" y="${y + 64}">none open</text>`);
    lines.forEach((l, k) => out.push(`<text class="n" x="${x + w / 2}" y="${y + 64 + k * 17}">${l.join(" ")}</text>`));
    out.push("</g>");
  };
  const arrow = (d: string) => out.push(`<path class="a" d="${d}" marker-end="url(#h)"/>`);
  // four to a row; a line ends at the arrowhead's back, and the head touches the box
  const rows = Math.ceil(loop.length / 4);
  const Y = Array.from({ length: rows }, (_, r) => 96 + r * 146);
  loop.forEach((b, i) => {
    const [r, c] = [Math.floor(i / 4), i % 4];
    const [x, y] = [X0 + c * (BW + GAP), Y[r]!];
    box(x, y, BW, BH, APP.has(b.slugs[0]!) ? "app" : "ls", b, 7);
    if (i === loop.length - 1) return;
    if (c < 3) arrow(`M${x + BW} ${y + BH / 2} H${x + BW + GAP - 8}`);
    else arrow(`M${x + BW / 2} ${y + BH} V${y + BH + 25} H${X0 + BW / 2} V${Y[r + 1]! - 8}`);
  });
  const wide = 4 * BW + 3 * GAP;
  const below = Y[rows - 1]! + BH;
  const write = loop.find((b) => b.slugs[0] === "write")?.n;
  out.push(
    `<text class="s" style="text-anchor:end" x="${X0 + wide}" y="${below + 24}">↻ the component the write began at: back to ${write} at the next write</text>`,
  );
  // beside the loop, four to a row too, each row as tall as its most todos need
  const top = below + 70;
  const bw = (wide - 3 * 12) / 4;
  const tall = (b: Box) =>
    Math.max(BH, 84 + 17 * (Math.ceil(b.slugs.flatMap((s) => open.get(s) ?? []).length / 7) - 1));
  out.push(`<text class="s l" x="${X0}" y="${top - 12}">Beside the loop</text>`);
  let y = top;
  for (let r = 0; r < beside.length; r += 4) {
    const row = beside.slice(r, r + 4);
    const h = Math.max(...row.map(tall));
    row.forEach((b, c) => box(X0 + c * (bw + 12), y, bw, h, "side", b, 7));
    y += h + 16;
  }
  const H = y + 40;
  // the key: what each colour is
  const key = [
    ["app", "Green: the app writes it, once (its queries, their triggers, its web components)", 0],
    ["ls", "Purple: lightsail does it", 560],
    ["side", "Grey: beside the loop", 760],
  ] as const;
  for (const [kind, words, x] of key)
    out.push(
      `<g class="${kind}"><rect x="${X0 + x}" y="50" width="20" height="20" rx="4"/></g>`,
      `<text class="n l t" x="${X0 + x + 28}" y="60">${words}</text>`,
    );
  out.push(`<text class="s l" x="${X0}" y="${H - 24}">The numbers on each are its open todos, from todo.jsonl.</text>`);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="100%" role="img" aria-labelledby="t d">
<title id="t">lightsail's ${loop.length} phases (docs/spec.md), with the open todos on each</title>
<desc id="d">From ${esc(loop[0]?.title ?? "")} to ${esc(loop.at(-1)?.title ?? "")}, four to a row; then what sits beside the loop.</desc>
<style>
text{font-family:system-ui,-apple-system,sans-serif;text-anchor:middle;dominant-baseline:central}
.l{text-anchor:start} .h{font-size:15px;font-weight:600} .s{font-size:12px} .n{font-size:13px}
rect{stroke-width:1} .a{fill:none;stroke:#888780;stroke-width:1.5} #h path{fill:#888780}
.app rect{fill:#E1F5EE;stroke:#0F6E56} .app text{fill:#085041}
.ls rect{fill:#EEEDFE;stroke:#534AB7} .ls text{fill:#3C3489}
.side rect{fill:#F1EFE8;stroke:#5F5E5A} .side text{fill:#444441} svg>text{fill:#5F5E5A} svg>text.t{fill:#2C2C2A}
@media (prefers-color-scheme:dark){svg{background:#1f1f1e}
.app rect{fill:#085041;stroke:#5DCAA5} .app text{fill:#E1F5EE}
.ls rect{fill:#3C3489;stroke:#AFA9EC} .ls text{fill:#EEEDFE}
.side rect{fill:#444441;stroke:#B4B2A9} .side text{fill:#F1EFE8} svg>text{fill:#B4B2A9} svg>text.t{fill:#F1EFE8}}
</style>
<defs><marker id="h" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" refX="0" refY="4" orient="auto"><path d="M0 0L8 4L0 8z"/></marker></defs>
<text class="h l t" x="${X0}" y="28">lightsail, phase by phase</text>
${out.join("\n")}
</svg>
`;
}

/** The picture as the spec and the todos say it now: `bun run phases` writes it to `docs/spec.svg`. */
export const drawn = async () => {
  const at = (p: string) => new URL(p, import.meta.url);
  return draw(await Bun.file(at("spec.md")).text(), await Bun.file(at("../todo.jsonl")).text());
};
