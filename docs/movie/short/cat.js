import { c, catGray, dot, during, ease, end, layer, mix, oval, path, pi, smooth, t, unit } from "./pen.js";
// Local units follow the side profile on the alternate CatBoat badge.
// The shoulder and hip lift out of the seated outline. Paws take alternating
// steps, then extend into the jump. No eye or other markings on the cat.
function cat(x, y, size, face, stand, leap, stride, look, squash = 0) {
  layer(x, y, 1, size * face, size * (1 - squash));
  const a = stand,
    b = leap,
    grey = catGray,
    swing = Math.sin(t * 3.8);
  const hip = -5 - 11 * a - 3 * b,
    back = -11.9 - 16 * a - 1.6 * Math.sin(2 * stride) * a * (1 - b);
  const chest = 12 + 3 * a + 4 * b,
    shoulder = -29 + 1.5 * a - 2 * b;
  const neck = chest + 4 + 6 * a + 5 * b,
    top = shoulder - 18 + 11 * a + 4 * b + look * 3;
  const wag = 2.9 * swing + 2 * Math.sin(t * 5);
  const tx = hip - 6,
    ty = back + 7 - 8 * a;
  path(
    "M" +
      tx +
      " " +
      ty +
      " c" +
      (-26 + 9 * a) +
      " " +
      (-1 - 3 * a) +
      " " +
      (2 - 29 * a - 11 * b) +
      " " +
      (-30 + 13 * b) +
      " " +
      (-16 - 16 * a - 10 * b + wag) +
      " " +
      (-31 + 17 * b + 3 * swing) +
      "",
    grey,
    4.9,
  );
  // Two bent hind legs, then two forelegs.
  for (let side of [-1, 1]) {
    const phase = stride + (side > 0 ? 0 : pi);
    const step = 12 * Math.cos(phase) * a * (1 - b),
      lift = 7 * Math.max(0, Math.sin(phase)) * a * (1 - b);
    const footX = hip + 4 + step - 29 * b,
      footY = -2 - lift - 18 * b;
    const hockX = hip - 4 + 0.6 * step - 12 * b,
      hockY = Math.min(-5, back + 13 - lift * 0.35 - 7 * b);
    const kneeX = hip + 5 + 0.26 * step - 13 * b,
      kneeY = back + 7;
    path("M" + hip + " " + back + " Q" + kneeX + " " + kneeY + " " + hockX + " " + hockY, grey, 8);
    path(
      "M" +
        hockX +
        " " +
        hockY +
        " Q" +
        (hockX - 2) +
        " " +
        Math.min(-3, hockY + 6 - 5 * b) +
        " " +
        footX +
        " " +
        footY,
      grey,
      4.7,
    );
    oval(footX + 1.5, footY, 4.3, 2.3, grey);
    const phase2 = phase + 2.2;
    const dx = Math.cos(phase2) * 13 * a * (1 - b),
      dy = Math.max(0, Math.sin(phase2)) * 7 * a * (1 - b);
    const toeX = chest + 4 + dx + 21 * b,
      toeY = -2 - dy - 17 * b;
    const elbowX = chest + 1 + dx * 0.37 + 8 * b,
      elbowY = shoulder + 14 - dy * 0.45 - 6 * b;
    path("M" + chest + " " + shoulder + " L" + elbowX + " " + elbowY, grey, 8);
    path("M" + elbowX + " " + elbowY + " L" + toeX + " " + toeY, grey, 4.9);
    oval(toeX + 1.8, toeY, 4.5, 2.3, grey);
  }
  oval(hip, back, 10.5, 11.7, grey, 0.34);
  // Back, throat, chest and tucked belly.
  path(
    "M" +
      (hip - 10) +
      " " +
      back +
      " C" +
      (hip - 7) +
      " " +
      (back - 19) +
      " " +
      (neck - 13) +
      " " +
      (top + 17 - 12 * a) +
      " " +
      (neck - 7) +
      " " +
      (top - 2) +
      " L" +
      (neck + 5) +
      " " +
      top +
      " Q" +
      (chest + 13) +
      " " +
      shoulder +
      " " +
      (chest + 6) +
      " " +
      (shoulder + 8) +
      " C" +
      (chest - 4) +
      " " +
      (shoulder + 18 - 8 * a) +
      " " +
      (hip + 11) +
      " " +
      (back + 5) +
      " " +
      (hip + 8) +
      " " +
      (back + 9) +
      " Q" +
      (hip - 1) +
      " " +
      (back + 13) +
      " " +
      (hip - 10) +
      " " +
      back,
    grey,
  );
  oval(chest, shoulder, 9.6, 11, grey, 0.18);
  layer(neck, top, 1, 1, 1, look * 0.32 + 0.16 * a);
  // Ears swivel toward the next movement.
  const tip = 1.6 * Math.sin(t * 5) * Math.pow(Math.cos(t * 3), 14);
  path("M-7 -4 Q-5 -11 " + (2 + tip) + " -15 L4 -8 Q10 -7 11 -2 L14 1 Q15 3 12 5 Q13 9 7 9 L1 10 Q-9 9 -9 0Z", grey);
  path("M-6 -6 L-4 -14 L2 -7", grey);
  end();
  end();
}

// The sail, mast and hull are traced in the same 460-unit coordinates as the cat.
function emblem(zoom) {
  layer(960, 322, zoom, 0.88 * zoom);
  c.translate(-230, -230);
  dot(230, 230, 197.6, "#a3b2c7", 12.1);
  path("M120 260 L200 79 L296.5 135 L296.5 279.5Z", "#a3b2c7");
  path("M301 89 H307 L312 309 H301Z", "#666");
  path(
    "M105 299 L113 298 L113 300 L145 296 L146 300 L114 305 L129 349 L105 349 Q102 336 108 329 Q111 324 109 317Z M119 308 Q171 314 234 310 L239 296.5 H282 Q287 297 293 304 L347 294 L348 289 L356 287 C353 320 346 349 327 349 H133Z",
    "#374e77",
  );
  end();
}
function guide() {
  const leapTime = (s, d) => unit((t - s) / d);
  const one = leapTime(2.13, 0.79),
    two = leapTime(15.27, 0.79),
    three = leapTime(19.25, 0.84);
  const p = leapTime(29.63, 1.13);
  const air = (u) => 4 * u * (1 - u);
  const first = air(one),
    second = air(two),
    last = air(three);
  const leaps = first + second + last;
  const stroll = ease(2.92, 1.52) - ease(12.5, 2.72);
  const x = 725 + 215 * stroll + 433 * one - 433 * two + 433 * three;
  const rise =
    during(1.48, 4.94, 0.5) + during(12.1, 16.53, 0.46) + during(18.78, 20.62, 0.42) + during(29.11, 30.95, 0.33);
  const peek =
    during(0.54, 1.69, 0.48) +
    during(7.91, 10.7, 0.72) +
    during(16.7, 18.54, 0.55) +
    during(21.5, 23.62, 0.62) +
    during(25.8, 28.78, 0.8);
  const turn = ease(5.16, 0.33) - ease(17.88, 0.32) + ease(24.93, 0.35) - ease(30.55, 0.35);
  const direction = (turn > 0.5 ? -1 : 1) * (1 - 0.25 * Math.sin(turn * pi));
  const bounce = [2.13, 2.92, 15.27, 16.06, 19.25, 20.09, 29.63, 30.76].reduce(
    (sum, q) => sum + 0.17 * Math.exp(-(((t - q + 0.01) / 0.095) ** 2)),
    0,
  );
  const height = 164 - 30 * leaps + 230 * p * p - 45 * air(p);
  // On the final leap the cards drop away, leaving the sailor on the deck.
  cat(
    mix(x, 916, p),
    height,
    mix(2.04, 0.88, smooth(p)),
    direction,
    rise,
    leaps + air(p),
    2 * pi * (stroll * 2.22 + 0.42),
    peek,
    bounce,
  );
}

export { emblem, guide };
