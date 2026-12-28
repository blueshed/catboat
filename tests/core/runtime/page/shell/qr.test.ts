// QR code encoder: ISO/IEC 18004 round-trip decoding (format/version BCH, unmasking, de-interleaving, Reed-Solomon
// GF(256) syndrome verification, byte-mode payload recovery), inline SVG round-trip, and `qrDialog`/`showQr` DOM UI.
import { expect, test } from "bun:test";

import { matrix, qr, qrDialog, showQr } from "catboat/qr";

import { enter, leave } from "../../../../dom.ts";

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
const gfMul = (a: number, b: number) => (a && b ? EXP[LOG[a]! + LOG[b]!]! : 0);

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

function bchRemainder(bits: number, poly: number, degree: number): number {
  let r = bits;
  for (let i = 18; i >= degree; i--) if ((r >> i) & 1) r ^= poly << (i - degree);
  return r;
}

/** Verify RS syndromes S_0..S_{ec-1} are all zero for a single data+EC block. */
function rsSyndromes(block: Uint8Array, ec: number): number[] {
  const syndromes: number[] = [];
  for (let i = 0; i < ec; i++) {
    let s = 0;
    const root = EXP[i]!;
    for (const byte of block) s = gfMul(s, root) ^ byte;
    syndromes.push(s);
  }
  return syndromes;
}

/** Independently decode a byte-mode ECC-L QR matrix (versions 1–10), asserting format BCH, version BCH, and RS syndromes. */
function decodeQr(size: number, modules: Uint8Array): { version: number; mask: number; text: string } {
  const version = (size - 17) / 4;
  expect(Number.isInteger(version) && version >= 1 && version <= 10).toBe(true);
  const [totalData, ecLen, g1, g1Len, g2, g2Len, align] = VERSIONS[version - 1]!;
  const at = (r: number, c: number) => modules[r * size + c]!;

  // Read both copies of the 15-bit format information and verify BCH(15,5) + ECC level L (01)
  let fmtA = 0;
  for (const [r, c] of [
    [8, 0],
    [8, 1],
    [8, 2],
    [8, 3],
    [8, 4],
    [8, 5],
    [8, 7],
    [8, 8],
    [7, 8],
    [5, 8],
    [4, 8],
    [3, 8],
    [2, 8],
    [1, 8],
    [0, 8],
  ] as const)
    fmtA = (fmtA << 1) | at(r, c);
  let fmtB = 0;
  for (let i = 0; i < 7; i++) fmtB = (fmtB << 1) | at(size - 1 - i, 8);
  for (let i = 0; i < 8; i++) fmtB = (fmtB << 1) | at(8, size - 8 + i);
  expect(fmtA).toBe(fmtB);
  const unmaskedFmt = fmtA ^ 0x5412;
  expect(bchRemainder(unmaskedFmt, 0x537, 10)).toBe(0);
  const ecc = (unmaskedFmt >> 13) & 0b11;
  const mask = (unmaskedFmt >> 10) & 0b111;
  expect(ecc).toBe(0b01);

  // Verify both copies of the 18-bit version info for V7–V10
  if (version >= 7) {
    let verA = 0;
    let verB = 0;
    for (let i = 0; i < 18; i++) {
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      verA |= at(a, b) << i;
      verB |= at(b, a) << i;
    }
    expect(verA).toBe(verB);
    expect(bchRemainder(verA, 0x1f25, 12)).toBe(0);
    expect(verA >> 12).toBe(version);
  }

  // Reconstruct reserved function mask
  const fn = new Uint8Array(size * size);
  const reserve = (r: number, c: number) => {
    if (r >= 0 && c >= 0 && r < size && c < size) fn[r * size + c] = 1;
  };
  for (const [fr, fc] of [
    [0, 0],
    [0, size - 7],
    [size - 7, 0],
  ] as const)
    for (let dr = -1; dr <= 7; dr++) for (let dc = -1; dc <= 7; dc++) reserve(fr + dr, fc + dc);
  for (const ar of align)
    for (const ac of align)
      if (!fn[ar * size + ac])
        for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) reserve(ar + dr, ac + dc);
  for (let i = 8; i < size - 8; i++) {
    reserve(6, i);
    reserve(i, 6);
  }
  reserve(size - 8, 8);
  for (let i = 0; i < 9; i++) {
    reserve(8, i);
    reserve(i, 8);
  }
  for (let i = size - 8; i < size; i++) {
    reserve(8, i);
    reserve(i, 8);
  }
  if (version >= 7) {
    for (let i = 0; i < 18; i++) {
      const a = Math.floor(i / 3);
      const b = size - 11 + (i % 3);
      reserve(a, b);
      reserve(b, a);
    }
  }

  // Extract unmasked bits in zig-zag order into codewords
  const maskFn = MASKS[mask]!;
  const totalCodewords = totalData + (g1 + g2) * ecLen;
  const codewords = new Uint8Array(totalCodewords);
  let bitIdx = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      const r = ((right + 1) & 2) === 0 ? size - 1 - step : step;
      for (const c of [right, right - 1]) {
        if (fn[r * size + c]) continue;
        if (bitIdx < totalCodewords * 8) {
          const bit = at(r, c) ^ (maskFn(r, c) ? 1 : 0);
          codewords[bitIdx >> 3] = codewords[bitIdx >> 3]! | (bit << (7 - (bitIdx & 7)));
        }
        bitIdx++;
      }
    }
  }

  // De-interleave data and EC blocks and verify every RS syndrome is 0
  const blockLens = [...Array<number>(g1).fill(g1Len), ...Array<number>(g2).fill(g2Len)];
  const dataBlocks = blockLens.map((len) => new Uint8Array(len));
  const ecBlocks = blockLens.map(() => new Uint8Array(ecLen));
  let pos = 0;
  const maxLen = Math.max(g1Len, g2Len);
  for (let i = 0; i < maxLen; i++) for (const b of dataBlocks) if (i < b.length) b[i] = codewords[pos++]!;
  for (let i = 0; i < ecLen; i++) for (const e of ecBlocks) e[i] = codewords[pos++]!;

  for (let i = 0; i < dataBlocks.length; i++) {
    const full = new Uint8Array(dataBlocks[i]!.length + ecLen);
    full.set(dataBlocks[i]!);
    full.set(ecBlocks[i]!, dataBlocks[i]!.length);
    expect(rsSyndromes(full, ecLen).every((s) => s === 0)).toBe(true);
  }

  // Concatenate data blocks and parse byte-mode bit stream
  const data = new Uint8Array(totalData);
  let off = 0;
  for (const b of dataBlocks) {
    data.set(b, off);
    off += b.length;
  }
  let bitPos = 0;
  const readBits = (n: number) => {
    let val = 0;
    for (let i = 0; i < n; i++, bitPos++) val = (val << 1) | ((data[bitPos >> 3]! >> (7 - (bitPos & 7))) & 1);
    return val;
  };
  expect(readBits(4)).toBe(0b0100);
  const count = readBits(version < 10 ? 8 : 16);
  const payload = new Uint8Array(count);
  for (let i = 0; i < count; i++) payload[i] = readBits(8);
  return { version, mask, text: new TextDecoder().decode(payload) };
}

/** Parse the `<path d="...">` of `qr()` back into its module matrix (stripping the 4-module quiet zone). */
function parseQrSvg(svg: string): { size: number; modules: Uint8Array } {
  const full = Number(/viewBox="0 0 (\d+) \d+"/.exec(svg)![1]);
  const size = full - 8;
  const modules = new Uint8Array(size * size);
  const d = /d="([^"]*)"/.exec(svg)![1]!;
  for (const m of d.matchAll(/M(\d+),(\d+)h1v1h-1z/g)) {
    const c = Number(m[1]) - 4;
    const r = Number(m[2]) - 4;
    modules[r * size + c] = 1;
  }
  return { size, modules };
}

test("matrix encodes short, medium and long payloads into valid QR dimensions with finder and timing patterns", () => {
  // V1 (21x21)
  const v1 = matrix("hello");
  expect(v1.size).toBe(21);
  expect(v1.modules.length).toBe(21 * 21);
  expect(v1.modules[0]).toBe(1);
  expect(v1.modules[3 * 21 + 3]).toBe(1);
  expect(v1.modules[1 * 21 + 1]).toBe(0);
  expect(v1.modules[7 * 21 + 0]).toBe(0);
  expect([v1.modules[6 * 21 + 8], v1.modules[6 * 21 + 9], v1.modules[6 * 21 + 10]]).toEqual([1, 0, 1]);
  expect(v1.modules[(21 - 8) * 21 + 8]).toBe(1);

  // V4 (33x33) typical carried URL (~70 bytes)
  const url = "https://catboat.up.railway.app/order?link=0123456789abcdef0123456789abcdef";
  const v4 = matrix(url);
  expect(v4.size).toBe(33);

  // V7+ exercises version info bits (18-bit BCH) and multi-block interleaving
  const v7 = matrix("https://example.com/?" + "a".repeat(120));
  expect(v7.size).toBeGreaterThanOrEqual(45);

  // V10 exercises 16-bit byte count and asymmetric group 1 / group 2 blocks
  const v10 = matrix("x".repeat(250));
  expect(v10.size).toBe(57);
});

test("round-trip decodes payloads across versions 1–10 with verified BCH, Reed-Solomon syndromes, UTF-8, and SVG", () => {
  const cases: [string, number][] = [
    ["hello", 1],
    ["café 日本語 ⛵", 2],
    ["https://catboat.up.railway.app/order?link=0123456789abcdef0123456789abcdef", 4],
    ["https://example.com/?" + "a".repeat(120), 7],
    ["x".repeat(250), 10],
    ["z".repeat(271), 10], // exact V10 byte-mode ceiling
  ];
  for (const [text, expectedVersion] of cases) {
    const { size, modules } = matrix(text);
    expect(decodeQr(size, modules)).toEqual({ version: expectedVersion, mask: expect.any(Number), text });
    const parsed = parseQrSvg(qr(text));
    expect(decodeQr(parsed.size, parsed.modules).text).toBe(text);
  }
  // Negative check: corrupting a codeword breaks RS syndromes
  const bad = new Uint8Array([0x40, 0x56, 0x86, 0x56, 0xc6, 0xc6, 0xf0, 0xec, 0x11, 0xec]);
  expect(rsSyndromes(bad, 7).some((s) => s !== 0)).toBe(true);
});

test("matrix refuses text longer than version 10 capacity", () => {
  expect(() => matrix("x".repeat(272))).toThrow("too long for a QR code");
  expect(() => matrix("x".repeat(300))).toThrow("too long for a QR code");
});

test("qr renders a single-path crisp SVG with quiet zone and escaped aria-label", () => {
  const svg = qr("https://example.com/order?link=abc", 'Order "A & B" <1>');
  expect(svg).toContain('viewBox="0 0 37 37"');
  expect(svg).toContain('role="img"');
  expect(svg).toContain('aria-label="Order &quot;A &amp; B&quot; &lt;1>"');
  expect(svg).toContain('<rect width="37" height="37" fill="#fff"/>');
  expect(svg).toContain('<path fill="#111" d="M');
});

test("from version 7, the alignment patterns on the timing lines are drawn, as a reader looks for them", () => {
  const { size, modules } = matrix("https://example.com/?" + "a".repeat(130));
  expect(size).toBe(45);
  const ring = (r: number, c: number) =>
    [-2, -1, 0, 1, 2].map((dr) => [-2, -1, 0, 1, 2].map((dc) => modules[(r + dr) * size + c + dc]).join("")).join(" ");
  for (const [r, c] of [
    [6, 22],
    [22, 6],
    [22, 22],
    [22, 38],
    [38, 22],
    [38, 38],
  ] as const)
    expect(ring(r, c)).toBe("11111 10001 10101 10001 11111");
});

test("qrDialog and showQr render optional hint text, populate the SVG, and open the modal dialog", async () => {
  enter("http://localhost/");
  try {
    expect(qrDialog()).not.toContain('part="qr-hint"');
    const host = document.createElement("div");
    host.innerHTML = qrDialog('Scan with "phone" & go');
    document.body.append(host);
    expect(host.querySelector('[part="qr-hint"]')?.textContent).toBe('Scan with "phone" & go');

    const dialog = host.querySelector<HTMLDialogElement>('[part="qr-dialog"]')!;
    let opened = false;
    dialog.showModal = () => {
      opened = true;
      dialog.setAttribute("open", "");
    };
    showQr(host, "https://example.com/in/tok", "Share link", "QR for Share link");
    expect(opened).toBe(true);
    expect(host.querySelector('[part="qr-title"]')?.textContent).toBe("Share link");
    const svg = host.querySelector('[part="qr-code"]')?.innerHTML ?? "";
    expect(svg).toContain('aria-label="QR for Share link"');
    const parsed = parseQrSvg(svg);
    expect(decodeQr(parsed.size, parsed.modules).text).toBe("https://example.com/in/tok");
  } finally {
    await leave();
  }
});
