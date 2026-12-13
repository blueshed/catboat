// QR code encoder: standard ISO/IEC 18004 structure across short (V1), medium (V2–V6), long (V7–V10) payloads,
// error handling, and inline SVG output.
import { expect, test } from "bun:test";

import { matrix, qr } from "catboat/qr";

test("matrix encodes short, medium and long payloads into valid QR dimensions with finder and timing patterns", () => {
  // V1 (21x21)
  const v1 = matrix("hello");
  expect(v1.size).toBe(21);
  expect(v1.modules.length).toBe(21 * 21);
  // top-left finder outer border (0,0..6) is dark, separator (7,0..7) is light, center (3,3) is dark
  expect(v1.modules[0]).toBe(1);
  expect(v1.modules[3 * 21 + 3]).toBe(1);
  expect(v1.modules[1 * 21 + 1]).toBe(0);
  expect(v1.modules[7 * 21 + 0]).toBe(0);
  // timing pattern alternates on row 6
  expect([v1.modules[6 * 21 + 8], v1.modules[6 * 21 + 9], v1.modules[6 * 21 + 10]]).toEqual([1, 0, 1]);
  // dark module at (size - 8, 8)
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

test("matrix refuses text longer than version 10 capacity", () => {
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
