// A QR code as SVG, with no dependency: ISO/IEC 18004 byte mode, error correction level L, versions 1 to 10 (up to
// 271 UTF-8 bytes; a carried link is about 74). One `<path>` draws all dark modules, with a four-module
// quiet zone so a phone camera reads it cleanly on screen or printed.

/** [totalData, ecPerBlock, g1Blocks, g1Data, g2Blocks, g2Data, align] for versions 1–10, ECC L. */
const VERSIONS: readonly [number, number, number, number, number, number, readonly number[]][] = [
  [19, 7, 1, 19, 0, 0, []],
  [34, 10, 1, 34, 0, 0, [6, 18]],
  [55, 15, 1, 55, 0, 0, [6, 22]],
  [80, 20, 1, 80, 0, 0, [6, 26]],
  [108, 26, 1, 108, 0, 0, [6, 30]],
  [136, 18, 2, 68, 0, 0, [6, 34]],
  [156, 20, 2, 78, 0, 0, [6, 22, 38]],
  [194, 24, 2, 97, 0, 0, [6, 24, 42]],
  [232, 30, 2, 116, 0, 0, [6, 26, 46]],
  [274, 18, 2, 68, 2, 69, [6, 28, 50]],
];

const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++, x = x & 0x80 ? (x << 1) ^ 0x11d : x << 1) {
  EXP[i] = EXP[i + 255] = x;
  LOG[x] = i;
}

/** GF(256) product. */
const mul = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);

/** Reed-Solomon error-correction bytes for `data` with degree `ec`. */
function rs(data: Uint8Array, ec: number) {
  let gen = new Uint8Array([1]);
  for (let i = 0; i < ec; i++) {
    const next = new Uint8Array(gen.length + 1);
    const factor = EXP[i]!;
    for (let j = 0; j < gen.length; j++) {
      next[j] = next[j]! ^ gen[j]!;
      next[j + 1] = next[j + 1]! ^ mul(gen[j]!, factor);
    }
    gen = next;
  }
  const rem = new Uint8Array(ec);
  for (const b of data) {
    const lead = b ^ rem[0]!;
    rem.copyWithin(0, 1);
    rem[ec - 1] = 0;
    for (let j = 0; j < ec; j++) rem[j] = rem[j]! ^ mul(gen[j + 1]!, lead);
  }
  return rem;
}

/** BCH remainder: shifts `v` left by `bits` and divides by `poly`. */
function bch(v: number, bits: number, poly: number) {
  let r = v << bits;
  for (let i = 18; i >= bits; i--) if ((r >> i) & 1) r ^= poly << (i - bits);
  return (v << bits) | r;
}

/** Format bits for ECC level L (01) and mask 0..7. */
const formatBits = (mask: number) => bch((0b01 << 3) | mask, 10, 0x537) ^ 0x5412;

/** Version bits for versions 7–10. */
const versionBits = (v: number) => bch(v, 12, 0x1f25);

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

/** Encode `text` into a square boolean matrix (side 21..57). */
export function matrix(text: string): { size: number; modules: Uint8Array } {
  const bytes = new TextEncoder().encode(text);
  const idx = VERSIONS.findIndex(([cap], i) => bytes.length <= cap - (i < 9 ? 2 : 3));
  if (idx < 0) throw new Error("too long for a QR code");
  const version = idx + 1;
  const [totalData, ecLen, g1, g1Len, g2, g2Len, align] = VERSIONS[idx]!;
  const size = version * 4 + 17;

  // Build bit stream: mode (0100), byte count (8 or 16 bits), payload, terminator, pad bytes
  const bits: number[] = [];
  const push = (val: number, len: number) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >> i) & 1);
  };
  push(0b0100, 4);
  push(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  const capBits = totalData * 8;
  push(0, Math.min(4, capBits - bits.length));
  while (bits.length % 8) bits.push(0);
  const raw = new Uint8Array(totalData);
  for (let i = 0; i < bits.length / 8; i++) {
    let v = 0;
    for (let b = 0; b < 8; b++) v = (v << 1) | bits[i * 8 + b]!;
    raw[i] = v;
  }
  for (let i = bits.length / 8, p = 0; i < totalData; i++, p ^= 1) raw[i] = p ? 0x11 : 0xec;

  // Split into blocks, compute Reed-Solomon EC, interleave
  const blocks: Uint8Array[] = [];
  const ecs: Uint8Array[] = [];
  let offset = 0;
  for (const [count, len] of [
    [g1, g1Len],
    [g2, g2Len],
  ] as const)
    for (let i = 0; i < count; i++) {
      const b = raw.subarray(offset, offset + len);
      blocks.push(b);
      ecs.push(rs(b, ecLen));
      offset += len;
    }
  const codewords: number[] = [];
  const maxLen = Math.max(g1Len, g2Len);
  for (let i = 0; i < maxLen; i++) for (const b of blocks) if (i < b.length) codewords.push(b[i]!);
  for (let i = 0; i < ecLen; i++) for (const e of ecs) codewords.push(e[i]!);

  // Place function patterns; `fn` marks reserved cells (not masked)
  const base = new Uint8Array(size * size);
  const fn = new Uint8Array(size * size);
  const set = (r: number, c: number, dark: boolean) => {
    if (r < 0 || c < 0 || r >= size || c >= size) return;
    base[r * size + c] = dark ? 1 : 0;
    fn[r * size + c] = 1;
  };
  // Finder patterns + separators
  for (const [fr, fc] of [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ] as const)
    for (let dr = -1; dr <= 7; dr++)
      for (let dc = -1; dc <= 7; dc++) {
        const d = Math.max(Math.abs(dr - 3), Math.abs(dc - 3));
        set(fr + dr, fc + dc, d !== 2 && d !== 4);
      }
  // Alignment patterns, before the timing lines: from version 7 some stand on them, and are skipped only where a
  // finder is
  for (const ar of align)
    for (const ac of align)
      if (!fn[ar * size + ac])
        for (let dr = -2; dr <= 2; dr++)
          for (let dc = -2; dc <= 2; dc++) set(ar + dr, ac + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
  // Timing patterns
  for (let i = 8; i < size - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // Dark module & reserve format info strips
  set(size - 8, 8, true);
  for (let i = 0; i < 9; i++) {
    fn[8 * size + i] = 1;
    fn[i * size + 8] = 1;
  }
  for (let i = size - 8; i < size; i++) {
    fn[8 * size + i] = 1;
    fn[i * size + 8] = 1;
  }
  // Version information (V7+)
  if (version >= 7) {
    const vb = versionBits(version);
    for (let i = 0; i < 18; i++) {
      const dark = ((vb >> i) & 1) === 1;
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      set(a, b, dark);
      set(b, a, dark);
    }
  }

  // Place data bits in two-column upward/downward zig-zag
  let bitIdx = 0;
  const totalBits = codewords.length * 8;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = ((right + 1) & 2) === 0 ? size - 1 - step : step;
      for (const c of [right, right - 1]) {
        if (fn[r * size + c]) continue;
        const bit = bitIdx < totalBits ? (codewords[bitIdx >> 3]! >> (7 - (bitIdx & 7))) & 1 : 0;
        base[r * size + c] = bit;
        bitIdx++;
      }
    }
  }

  // Try all 8 masks and pick the lowest penalty
  let best = base;
  let bestScore = Infinity;
  for (let m = 0; m < 8; m++) {
    const cand = base.slice();
    const mask = MASKS[m]!;
    for (let r = 0; r < size; r++)
      for (let c = 0; c < size; c++) if (!fn[r * size + c] && mask(r, c)) cand[r * size + c]! ^= 1;
    const fb = formatBits(m);
    const put = (r: number, c: number, bit: number) => (cand[r * size + c] = (fb >> bit) & 1);
    for (let i = 0; i <= 5; i++) put(8, i, 14 - i);
    put(8, 7, 8);
    put(8, 8, 7);
    put(7, 8, 6);
    for (let i = 0; i <= 5; i++) put(5 - i, 8, 5 - i);
    for (let i = 0; i < 7; i++) put(size - 1 - i, 8, 14 - i);
    for (let i = 0; i < 8; i++) put(8, size - 8 + i, 7 - i);

    const score = penalty(cand, size);
    if (score < bestScore) {
      bestScore = score;
      best = cand;
    }
  }
  return { size, modules: best };
}

/** Standard ISO/IEC 18004 mask penalty (runs, 2x2 blocks, dark balance). */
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

const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;");

/** A QR code for `text`, as one inline SVG with a four-module quiet zone. */
export function qr(text: string, label = "QR code"): string {
  const { size, modules } = matrix(text);
  const q = 4;
  const full = size + q * 2;
  const parts: string[] = [];
  for (let r = 0; r < size; r++)
    for (let c = 0; c < size; c++) if (modules[r * size + c]) parts.push(`M${c + q},${r + q}h1v1h-1z`);
  return (
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges" role="img" aria-label="${esc(label)}">` +
    `<rect width="${full}" height="${full}" fill="#fff"/><path fill="#111" d="${parts.join("")}"/></svg>`
  );
}

/** HTML for a modal QR-code `<dialog>` (with optional helper text), using the `qr-dialog`, `qr-title`, `qr-code`,
 * `qr-hint`, `answers`, and `keep` parts shared across examples (todo 279). */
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
