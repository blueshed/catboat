// A QR code as SVG, with no dependency: ISO/IEC 18004 byte mode, error correction level L, versions 1 to 10 (up to
// 271 UTF-8 bytes; a carried link is about 74). One `<path>` draws all dark modules, with a four-module
// quiet zone so a phone camera reads it cleanly on screen or printed.

/** Versions 1 to 10 at level L: the bytes of error correction each block has, the bytes of data in each block, and where
 * the alignment patterns are centred, across and down. */
const VERSIONS: readonly [ec: number, blocks: number[], align: number[]][] = [
  [7, [19], []],
  [10, [34], [6, 18]],
  [15, [55], [6, 22]],
  [20, [80], [6, 26]],
  [26, [108], [6, 30]],
  [18, [68, 68], [6, 34]],
  [20, [78, 78], [6, 22, 38]],
  [24, [97, 97], [6, 24, 42]],
  [30, [116, 116], [6, 26, 46]],
  [18, [68, 68, 69, 69], [6, 28, 50]],
];
const sum = (blocks: number[]) => blocks.reduce((a, b) => a + b, 0);

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++, x = x & 0x80 ? (x << 1) ^ 0x11d : x << 1) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
}

/** GF(256) product. */
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);

/** Reed-Solomon error-correction bytes for `data` with degree `ec`. */
function reedSolomon(data: Uint8Array, ec: number) {
  let gen = new Uint8Array([1]);
  for (let i = 0; i < ec; i++) {
    const next = new Uint8Array(gen.length + 1);
    for (let j = 0; j < gen.length; j++) {
      next[j]! ^= gen[j]!;
      next[j + 1]! ^= mul(gen[j]!, EXP[i]!);
    }
    gen = next;
  }
  const rem = new Uint8Array(ec);
  for (const b of data) {
    const lead = b ^ rem[0]!;
    rem.copyWithin(0, 1);
    rem[ec - 1] = 0;
    for (let j = 0; j < ec; j++) rem[j]! ^= mul(gen[j + 1]!, lead);
  }
  return rem;
}

/** `v`, and after it its BCH remainder: `bits` long, by `poly`. */
function bch(v: number, bits: number, poly: number) {
  let r = v << bits;
  for (let i = 18; i >= bits; i--) if ((r >> i) & 1) r ^= poly << (i - bits);
  return (v << bits) | r;
}

const MASKS: readonly ((r: number, c: number) => boolean)[] = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (_, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

/** Every byte the code carries, in the order it is laid: its blocks' data, a byte of each in turn, then their error
 * correction, so. */
function codewords(bytes: Uint8Array, version: number): number[] {
  const [ec, blocks] = VERSIONS[version - 1]!;
  // in hex: byte mode (4), how many bytes, the bytes, and the end (0); then these two in turn, to fill it
  const hex = (n: number, digits: number) => n.toString(16).padStart(digits, "0");
  const said = `4${hex(bytes.length, version < 10 ? 2 : 4)}${Array.from(bytes, (b) => hex(b, 2)).join("")}0`;
  const data = Uint8Array.from(
    said
      .padEnd(sum(blocks) * 2, "ec11")
      .match(/../g)!
      .map((byte) => parseInt(byte, 16)),
  );
  let at = 0;
  const parts = blocks.map((length) => data.subarray(at, (at += length)));
  const inTurn = (rows: Uint8Array[]) =>
    Array.from(rows.at(-1)!, (_, i) => rows.flatMap((row) => (i < row.length ? row[i]! : []))).flat();
  return [...inTurn(parts), ...inTurn(parts.map((part) => reedSolomon(part, ec)))];
}

/** A code as it is made: each module dark (1) or light (0), row by row, and which of them are its patterns (`fixed`), and
 * so are no part of what it says. */
type Grid = { size: number; modules: Uint8Array; fixed: Uint8Array };

/** What a camera finds a code of this version by, with nothing said in it yet. */
function patterns(version: number): Grid {
  const size = version * 4 + 17;
  const modules = new Uint8Array(size * size);
  const fixed = new Uint8Array(size * size);
  const set = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    modules[r * size + c] = dark ? 1 : 0;
    fixed[r * size + c] = 1;
  };
  /** Squares, one in another, about a centre: `light` says which are, by how far out. */
  const rings = (row: number, col: number, out: number, light: number[]) => {
    for (let r = -out; r <= out; r++)
      for (let c = -out; c <= out; c++) set(row + r, col + c, !light.includes(Math.max(Math.abs(r), Math.abs(c))));
  };
  // the finders, in three corners, each with a light edge
  for (const [r, c] of [
    [3, 3],
    [3, size - 4],
    [size - 4, 3],
  ] as const)
    rings(r, c, 4, [2, 4]);
  // the alignment patterns, before the timing lines: from version 7 some stand on them, and are skipped only where a
  // finder is
  const [, , align] = VERSIONS[version - 1]!;
  for (const r of align) for (const c of align) if (!fixed[r * size + c]) rings(r, c, 2, [1]);
  // the timing lines
  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // room for the mask to be named, twice (`masked`), and the one module beside it that is always dark
  for (let i = 0; i < size; i++)
    if (i < 9 || i >= size - 8) {
      fixed[8 * size + i] = 1;
      fixed[i * size + 8] = 1;
    }
  set(size - 8, 8, true);
  // from version 7, the version, twice
  if (version >= 7) {
    const bits = bch(version, 12, 0x1f25);
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >> i) & 1) === 1;
      const [a, b] = [Math.floor(i / 3), size - 11 + (i % 3)];
      set(a, b, dark);
      set(b, a, dark);
    }
  }
  return { size, modules, fixed };
}

/** Lay what it says round its patterns: two columns at a time from the right, up and then down. */
function lay({ size, modules, fixed }: Grid, words: number[]) {
  let n = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    // the timing line's own column is passed over
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = ((right + 1) & 2) === 0 ? size - 1 - step : step;
      for (const c of [right, right - 1]) {
        if (fixed[r * size + c]) continue;
        // a few modules may be left over, light
        modules[r * size + c] = ((words[n >> 3] ?? 0) >> (7 - (n & 7))) & 1;
        n++;
      }
    }
  }
}

/** The code with one of the masks over what it says, and the mask named in it, twice. */
function masked({ size, modules, fixed }: Grid, mask: number) {
  const out = modules.slice();
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++) if (!fixed[r * size + c] && MASKS[mask]!(r, c)) out[r * size + c]! ^= 1;
  // level L (01) and the mask
  const bits = bch((0b01 << 3) | mask, 10, 0x537) ^ 0x5412;
  const put = (r: number, c: number, bit: number) => (out[r * size + c] = (bits >> bit) & 1);
  for (let i = 0; i <= 5; i++) {
    put(8, i, 14 - i);
    put(i, 8, i);
  }
  put(8, 7, 8);
  put(8, 8, 7);
  put(7, 8, 6);
  for (let i = 0; i < 7; i++) put(size - 1 - i, 8, 14 - i);
  for (let i = 0; i < 8; i++) put(8, size - 8 + i, 7 - i);
  return out;
}

/** How hard a masked code is to read: its runs of one shade, its 2x2 blocks, and how far from half of it is dark. (The
 * standard counts runs like a finder's too; a camera reads a code by any of its masks.) */
function penalty(g: Uint8Array, n: number) {
  let score = 0;
  let dark = 0;
  for (let r = 0; r < n; r++) {
    let runR = 1;
    let runC = 1;
    for (let c = 0; c < n; c++) {
      const v = g[r * n + c]!;
      dark += v;
      if (c > 0) {
        if (v === g[r * n + c - 1]) {
          runR++;
          if (runR === 5) score += 3;
          else if (runR > 5) score += 1;
        } else runR = 1;
        if (g[c * n + r] === g[(c - 1) * n + r]) {
          runC++;
          if (runC === 5) score += 3;
          else if (runC > 5) score += 1;
        } else runC = 1;
      }
      if (r > 0 && c > 0 && v === g[r * n + c - 1] && v === g[(r - 1) * n + c] && v === g[(r - 1) * n + c - 1])
        score += 3;
    }
  }
  score += Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
  return score;
}

/** Encode `text` into a square boolean matrix (side 21..57). */
export function matrix(text: string): { size: number; modules: Uint8Array } {
  const bytes = new TextEncoder().encode(text);
  // the smallest that holds it, with its mode, length and end
  const at = VERSIONS.findIndex(([, blocks], i) => bytes.length <= sum(blocks) - (i < 9 ? 2 : 3));
  if (at < 0) throw new Error("too long for a QR code");
  const grid = patterns(at + 1);
  lay(grid, codewords(bytes, at + 1));
  const { size } = grid;
  const [best] = MASKS.map((_, mask) => masked(grid, mask))
    .map((modules) => ({ modules, score: penalty(modules, size) }))
    .sort((a, b) => a.score - b.score);
  return { size, modules: best!.modules };
}

const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/** A QR code for `text`, as one inline SVG with a four-module quiet zone. */
export function qr(text: string, label = "QR code"): string {
  const { size, modules } = matrix(text);
  const quiet = 4;
  const full = size + quiet * 2;
  const dark = Array.from(modules, (is, i) =>
    is ? `M${(i % size) + quiet},${Math.floor(i / size) + quiet}h1v1h-1z` : "",
  );
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges" role="img" aria-label="${esc(label)}">` +
    `<rect width="${full}" height="${full}" fill="#fff"/><path fill="#111" d="${dark.join("")}"/></svg>`
  );
}

/** HTML for a modal QR-code `<dialog>` (with optional helper text), using the `qr-dialog`, `qr-title`, `qr-code`,
 * `qr-hint`, `answers`, and `keep` parts shared across examples. */
export function qrDialog(hint = ""): string {
  return (
    `<dialog part="qr-dialog" aria-labelledby="qr-title"><p id="qr-title" part="qr-title"></p>` +
    `<div part="qr-code"></div>${hint ? `<p part="qr-hint">${esc(hint)}</p>` : ""}` +
    `<form method="dialog" part="answers"><button part="keep" value="" autofocus>Close</button></form></dialog>`
  );
}

/** Populate and open a `qrDialog()` inside a component's shadow root. */
export function showQr(root: ParentNode, href: string, title: string, label: string): void {
  root.querySelector(`[part~="qr-title"]`)!.textContent = title;
  root.querySelector(`[part~="qr-code"]`)!.innerHTML = qr(href, label);
  root.querySelector<HTMLDialogElement>(`[part~="qr-dialog"]`)!.showModal();
}
