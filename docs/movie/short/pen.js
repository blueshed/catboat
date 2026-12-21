const canvas = document.querySelector("canvas");
const c = canvas.getContext("2d", { alpha: false });
const ink = "#203752",
  navy = "#38577f",
  sea = "#187969",
  catGray = "#5a5b60";
const mix = (a, b, p) => a + (b - a) * p,
  unit = (x) => Math.min(1, Math.max(0, x));
const smooth = (x) => unit(x) ** 2 * (3 - 2 * unit(x)),
  pi = Math.PI;
const ease = (start, duration) => smooth((t - start) / duration);
const during = (start, end, d = 0.3) => ease(start, d) * (1 - ease(end - d, d));
function layer(x = 0, y = 0, alpha = 1, sx = 1, sy = sx, angle = 0) {
  c.save();
  c.globalAlpha *= unit(alpha);
  c.translate(x, y);
  c.rotate(angle);
  c.scale(sx, sy);
}
function end() {
  c.restore();
}
function paint(shape, color, width = 0) {
  if (width) {
    c.strokeStyle = color;
    c.lineWidth = width;
    c.stroke(shape);
  } else {
    c.fillStyle = color;
    c.fill(shape);
  }
}
function path(d, color = ink, width = 0) {
  paint(new Path2D(d), color, width);
}
function oval(x, y, w, h, color, rot = 0, width = 0) {
  const shape = new Path2D();
  shape.ellipse(x, y, w, h, rot, 0, pi * 2);
  paint(shape, color, width);
}
function dot(x, y, r, color, width = 0) {
  oval(x, y, r, r, color, 0, width);
}
function rect(x, y, w, h, r, color, width = 0) {
  const p = new Path2D();
  p.roundRect(x, y, w, h, r);
  paint(p, color, width);
}
function text(value, x, y, size, weight = 500, color = ink, font = "DM", align = "left", spacing = 0) {
  c.font = weight + " " + size + "px " + font;
  c.fillStyle = color;
  c.textAlign = align;
  c.letterSpacing = spacing + "px";
  c.fillText(value, x, y);
  return c.measureText(value).width;
}
let t = 0;
function seek(time) {
  t = time;
}
export {
  canvas,
  c,
  ink,
  navy,
  sea,
  catGray,
  mix,
  unit,
  smooth,
  pi,
  ease,
  during,
  layer,
  end,
  path,
  oval,
  dot,
  rect,
  text,
  t,
  seek,
};
