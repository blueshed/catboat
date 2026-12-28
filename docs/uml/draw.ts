// UML drawn as SVG: a class diagram, and a sequence. `files.ts` and `door.ts`, beside this, say what is in each.

/** What a class diagram says: each part, with the file it is in, what it is, where it is drawn (x, y and width) and what it
 * has; and who asks whom for what, with the line's corners. */
export type Classes = {
  size: [number, number];
  parts: Record<string, { in: string; is: string; at: [number, number, number]; has: Record<string, string> }>;
  asks: { from: string; to: string; calls: string[]; by: number[] }[];
};
/** One asks another for something, or answers it (a status). */
export type Step = [from: string, to: string, what: string];
/** What a sequence says: who is in it, what comes first, and what comes after, by what may happen. */
export type Sequence = { who: string[]; first: Step[]; when: Record<string, Step[]> };

const LINE = 17;
const words = (x: number, y: number, said: string, more = "") =>
  `<text x="${x}" y="${y}"${more}>${Bun.escapeHTML(said)}</text>`;
const middle = ' text-anchor="middle"';
const svg = (width: number, height: number, name: string, drawn: string[]) => `<svg xmlns="http://www.w3.org/2000/svg" \
viewBox="0 0 ${width} ${height}" role="img" aria-label="${name}">
<style>
text{font:13px system-ui,sans-serif;fill:#11131a;paint-order:stroke;stroke:#fff;stroke-width:4px;stroke-linejoin:round}
.n{font-weight:600} rect,path{fill:#fff;stroke:#11131a} .a{fill:none;marker-end:url(#h)} .d{fill:none;stroke-dasharray:4 4;stroke:#7b86ad}
@media (prefers-color-scheme:dark){text{fill:#e9ecf6;stroke:#0a0d18} rect,path{fill:#0a0d18;stroke:#e9ecf6} .a,.d{fill:none}}
</style>
<defs><marker id="h" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="9" markerHeight="9" orient="auto"><path class="v" style="fill:none" d="M0 0L10 5L0 10"/></marker></defs>
${drawn.join("\n")}
</svg>
`;

/** A class diagram. */
export function drawClasses(name: string, { size, parts, asks }: Classes) {
  const lines = asks.map(({ calls, by }) => {
    const corners = Array.from({ length: by.length / 2 }, (_, i) => [by[2 * i]!, by[2 * i + 1]!] as const);
    // what is asked is said over the line's longest level run, or beside it where it has none
    const runs = corners.slice(1).map(([x, y], i) => ({ x, y, from: corners[i]! }));
    const run = runs.toSorted((a, b) => Math.abs(b.x - b.from[0]) - Math.abs(a.x - a.from[0]))[0]!;
    const level = run.y === run.from[1];
    const said = Array.from({ length: Math.ceil(calls.length / 3) }, (_, i) =>
      calls.slice(3 * i, 3 * i + 3).join(", "),
    );
    const [x, y] = level
      ? [(run.x + run.from[0]) / 2, run.y - 6]
      : [run.x + 8, (run.y + run.from[1] + (Math.ceil(calls.length / 3) - 1) * LINE) / 2];
    return [
      `<path class="a" d="M${corners.map((at) => at.join(" ")).join("L")}"/>`,
      ...said.map((line, i) => words(x, y - (said.length - 1 - i) * LINE, line, level ? middle : "")),
    ].join("\n");
  });
  const boxes = Object.entries(parts).map(
    ([
      part,
      {
        is,
        at: [x, y, width],
        has,
      },
    ]) => {
      const rows = Object.entries(has);
      return [
        `<rect x="${x}" y="${y}" width="${width}" height="${50 + rows.length * LINE}"/>`,
        words(x + width / 2, y + 16, `«${is}»`, middle),
        words(x + width / 2, y + 33, part, `${middle} class="n"`),
        `<path d="M${x} ${y + 41}h${width}"/>`,
        ...rows.map(([call, takes], i) =>
          words(x + 10, y + 58 + i * LINE, /^[(:]/.test(takes) ? call + takes : `${call} ${takes}`),
        ),
      ].join("\n");
    },
  );
  return svg(...size, name, [...lines, ...boxes]);
}

/** A sequence, down the page. */
export function drawSequence(name: string, { who, first, when }: Sequence) {
  const [WIDE, HIGH] = [124, 36];
  const at = (one: string) => 62 + who.indexOf(one) * WIDE;
  const drawn: string[] = [];
  let y = 72;
  const step = ([from, to, what]: Step) => {
    const answers = /^\d+$/.test(what);
    const [a, b] = [at(from), at(to)];
    drawn.push(`<path class="a" d="M${a} ${y}H${b}"${answers ? ' stroke-dasharray="6 4"' : ""}/>`);
    drawn.push(words(Math.min(a, b) + 8, y - 6, what));
    y += HIGH;
  };
  first.forEach(step);
  for (const [what, then] of Object.entries(when)) {
    drawn.push(`<path class="d" d="M4 ${y - 18}h${who.length * WIDE - 8}"/>`, words(10, y, `[${what}]`, ' class="n"'));
    y += HIGH;
    then.forEach(step);
  }
  const heads = who.map((one) =>
    [
      `<path class="d" d="M${at(one)} 40V${y}"/>`,
      `<rect x="${at(one) - 54}" y="10" width="108" height="30"/>`,
      words(at(one), 30, one, `${middle} class="n"`),
    ].join("\n"),
  );
  return svg(who.length * WIDE, y + 6, name, [...heads, ...drawn]);
}
