import { emblem, guide } from "./cat.js";
import { goods, portrait } from "./draw.js";
import {
  c,
  canvas,
  dot,
  during,
  ease,
  end,
  ink,
  layer,
  mix,
  navy,
  path,
  pi,
  rect,
  sea,
  seek,
  smooth,
  t,
  text,
  unit,
} from "./pen.js";
let take, captions;
// An exact seek in seconds drives the whole composition, including the cursor and lettering.
const paper = document.createElement("canvas");
function backdrop() {
  paper.width = 1920;
  paper.height = 1080;
  const b = paper.getContext("2d"),
    g = b.createLinearGradient(0, 0, 1720, 1100);
  g.addColorStop(0, "#dce8f5");
  g.addColorStop(0.58, "#f1f5f6");
  g.addColorStop(1, "#f9eddc");
  b.fillStyle = g;
  b.fillRect(0, 0, 1920, 1080);
  // Fine, stationary paper tooth. Kept still to avoid sparkle after compression.
  const pixel = b.getImageData(0, 0, 1920, 1080);
  let seed = 173;
  for (let k = 0; k < pixel.data.length; k += 4) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const d = (seed / 4294967296) * 7 - 3.5;
    for (let j = 0; j < 3; j++) pixel.data[k + j] += d;
  }
  b.putImageData(pixel, 0, 0);
}
function seaLines() {
  layer(0, 0, 0.13);
  for (let i = 0; i < 6; i++) {
    const off = Math.sin(t * 0.73 - i * 0.2) * 10;
    path(
      "M-20 " +
        (809 + off + 30 * i) +
        " Q345 " +
        (770 + off + i * 19) +
        " 600 " +
        (911 + 22 * i) +
        " T1980 " +
        (768 + off + 33 * i),
      "#7093b7",
      1.7,
    );
  }
  end();
}
function card(x, y, w, h, r = 36) {
  c.save();
  c.shadowColor = "#21395220";
  c.shadowBlur = 48;
  c.shadowOffsetY = 18;
  rect(x, y, w, h, r, "white");
  c.restore();
  rect(x, y, w, h, r, "#334d6719", 2);
}
function who(sam, x, y) {
  portrait(sam, x, y, 0.97);
  text(sam ? "Sam" : "Alex", x + 40, y + 11, 32, 680);
}
function button(label, x, y, w, when) {
  const pressed = during(when - 0.115, when + 0.18, 0.105);
  layer(x, y, 1, 1 - 0.065 * pressed);
  rect(-w / 2, -35, w, 70, 35, pressed > 0.5 ? "#213b60" : "#345982");
  text(label, 0, 11, 32, 650, "white", "DM", "center");
  end();
}
function ripple(x, y, q, color) {
  layer(x, y, (1 - q) * 0.78);
  dot(0, 0, 23 + 44 * q, color, 3.2);
  end();
}
function row(name, y, check, attention, mark) {
  layer(0, y);
  if (attention > 0) {
    layer(0, 0, attention);
    rect(27, -34, 714, 68, 19, name === "Milk" ? "#e0f2eb" : "#fff2c8");
    end();
  }
  layer(83, 0, 1, 0.95);
  goods[name]();
  end();
  const w = text(name, 145, 13, 37, 540, check > 0.6 ? "#657987" : ink);
  if (check > 0) path("M144 2 H" + (144 + check * (w + 4)), "#496277", 3.1);
  const q = 1 + 0.15 * Math.sin(check * pi);
  layer(687, 0, 1, q);
  dot(0, 0, 20, check > 0 ? sea : "#95a7b8", check > 0 ? 0 : 3.1);
  if (check > 0) {
    layer(0, 0, check);
    path("M-10 0 L-3 7 L11 -8", "white", 4.5);
    end();
  }
  end();
  if (mark > 0 && mark < 1) ripple(687, 0, mark, sea);
  end();
}
// The two animated views are keyed to the rows read from live, preview and approved documents.
const oldY = (i) => 164 + i * 88,
  newY = (i) => 188 + Math.floor(i / 2) * 184 + (i % 2) * 69;
function list(sam) {
  const preview = !sam && t > 15.4;
  const folded = preview ? 1 : ease(22.13, 0.98);
  const bar = preview ? 1 - ease(22.03, 0.42) : 0;
  const x = sam ? 1060 : 92,
    away = ease(29.63, 0.74);
  const off = sam ? 0 : ease(5.56, 0.76) - ease(15.65, 0.49);
  layer(x - off * 920, 164 + away * 500, (1 - away) * (1 - off));
  card(0, 0, 768, 710);
  if (bar > 0) {
    layer(0, 0, bar);
    rect(1, 1, 766, 708, 35, "#d49330", 4);
    rect(4, 4, 760, 102, [32, 32, 0, 0], "#fff5df");
    path("M43 53 Q64 22 87 53 Q65 84 43 53Z", "#885019", 3.4);
    dot(65, 53, 8, "#885019");
    text("Preview", 104, 66, 39, 630, "#75491a");
    button("Approve", 618, 54, 206, 22.04);
    end();
  }
  if (bar < 1) {
    layer(0, 0, 1 - bar);
    text(take.shared.title, 48, 72, 49, 555, ink, "Book", "left", -1.6);
    who(sam, 591, 55);
    end();
  }
  path("M46 108 H722", "#e2e9ed", 2);
  const groups = [...new Set(take.approved.rows.map((r) => r.aisle))];
  for (let i = 0; i < groups.length; i++) {
    const a = smooth((folded - 0.64) / 0.36);
    layer(50, 150 + i * 184, a);
    const w = text(groups[i].toUpperCase(), 0, 0, 23, 800, navy, "DM", "left", 3.1);
    path("M" + (w + 20) + " -8 H670", "#dae3e9", 2);
    end();
  }
  const milkAt = sam ? 19.91 : 22.21,
    butterAt = sam ? 29.01 : 28.91;
  const state =
    t >= butterAt
      ? take.butter
      : t >= 22.04
        ? take.approved
        : preview
          ? take.preview
          : t >= milkAt
            ? take.milk
            : take.shared;
  const data = state.rows;
  const all = take.shared.rows;
  for (let i = 0; i < all.length; i++) {
    const name = all[i].name;
    const j = take.approved.rows.findIndex((r) => r.name === name);
    const start = oldY(i),
      target = newY(j);
    const a = smooth((folded - (i % 3) * 0.038) / 0.924);
    // Follow the milk continuously. Other rows clear its path, then slide in by aisle.
    const follow = name === "Milk";
    const leave = smooth(a / 0.32),
      join = smooth((a - 0.65) / 0.35);
    const change = follow ? 0 : (a < 0.5 ? -leave : 1 - join) * 30;
    const y = follow ? mix(start, target, smooth((a - 0.18) / 0.55)) : a < 0.5 ? start : target;
    const add = ease(sam ? 2.57 : 2.46, 0.32);
    const entering = i >= take.start.rows.length;
    if (entering && !sam && t < 2.5) {
      layer(0, y, 1 - ease(2.33, 0.16));
      rect(42, -35, 681, 70, 18, "#f2f6fa");
      const txt = name.slice(0, Math.floor(ease(1.14, 1.17) * name.length));
      const w = text(txt || "Add an item", 73, 12, 35, 500, txt ? ink : "#798b9b");
      if (t > 1.03) path("M" + (78 + w) + " -20 v40", navy, 3);
      end();
    }
    if (!entering && i < 5 && folded < 0.32) {
      layer(0, y, 1 - smooth(folded / 0.3));
      path("M46 43 H722", "#e9eef1", 2);
      end();
    }
    layer(change, y + (entering ? 22 * (1 - add) : 0), (entering ? add : 1) * (follow ? 1 : 1 - leave + join));
    const at = name === "Milk" ? milkAt : butterAt;
    const tick = data.find((r) => r.name === name).checked ? ease(at, 0.24) : 0;
    const focus =
      name === "Butter"
        ? (sam ? during(9.23, 11.21, 0.4) : 0) + during(28.24, 29.77, 0.33)
        : name === "Milk"
          ? (sam ? during(18.88, 21.19, 0.42) : 0) + during(22.16, 23.91, 0.31) + during(25.7, 28.1, 0.4)
          : 0;
    row(name, 0, tick, focus, unit((t - at) / 0.66) * Math.sign(tick));
    end();
  }
  end();
}
function quote() {
  const a = during(6.03, 11.29, 0.55);
  if (!a) return;
  layer(134, 302 + 32 * (1 - a), a);
  text("“", -14, 24, 140, 530, navy, "Book");
  text("Can we group", 0, 56, 86, 480, ink, "Book", "left", -2);
  text("things", 0, 156, 86, 480, ink, "Book", "left", -2);
  text("by aisle?", 257, 156, 86, 480, "#335e8a", "Slant", "left", -2);
  const more = ease(8.62, 0.48);
  layer(0, 270 + 25 * (1 - more), more);
  text("I keep going back", 0, 0, 64, 420, ink, "Book", "left", -1.2);
  text("for the butter.”", 0, 80, 64, 420, ink, "Book", "left", -1.2);
  const w = unit((t - 9.78) / 0.53);
  if (w > 0) path("M213 97 q" + 96 * w + " " + -9 * w + " " + 198 * w + " " + -6 * w, "#e0a33b", 6);
  end();
  end();
}
function chat() {
  const a = during(11.09, 15.73, 0.41);
  if (!a) return;
  layer(92 - (1 - a) * 180, 235, a);
  card(0, 0, 768, 568);
  who(false, 69, 62);
  const msg = "Group our list by aisle.";
  const n = Math.floor(ease(11.55, 1.85) * msg.length);
  rect(38, 120, 692, 109, 24, "#ebf2f8");
  const w = text(msg.slice(0, n), 67, 187, 40, 530, ink);
  if (t < 13.47) path("M" + (72 + w) + " 152 v44", navy, 3);
  const tap = during(13.34, 13.63, 0.12);
  layer(668, 174, 1, 1 - 0.14 * tap);
  dot(0, 0, 36, navy);
  path("M0 14 V-14 M-13 -1 L0 -14 L13 -1", "white", 4);
  end();
  const answer = ease(13.43, 0.36);
  layer(0, 268 + 14 * (1 - answer), answer);
  dot(69, 43, 28, sea);
  path("M69 22 Q70 42 89 43 Q70 44 69 63 Q67 44 49 43 Q67 42 69 22", "white");
  text("AI", 109, 55, 32, 740);
  if (t < 14.03) {
    for (let i = 0; i < 3; i++) dot(60 + 22 * i, 120 + 5 * Math.sin(t * 14 - i), 5, navy);
  } else {
    const ready = ease(14.03, 0.32);
    layer(0, 0, ready);
    text("All six items fit into three aisles.", 43, 125, 39, 520);
    button("Preview", 154, 211, 222, 15.37);
    end();
  }
  end();
  end();
}
function cursor(at, click, x, y, dx, dy) {
  const r = during(at, click + 0.41, 0.22);
  if (!r) return;
  const m = 1 - ease(at, click - at - 0.12);
  layer(x + dx * m, y + dy * m, r);
  const q = unit((t - click) / 0.45);
  if (q > 0) ripple(0, 0, q, navy);
  const outline = "M0 0 L3 48 L15 35 L26 55 L36 50 L25 30 L43 29Z";
  c.shadowBlur = 6;
  c.shadowColor = "#1b274741";
  c.shadowOffsetY = 3;
  path(outline, "#fff", 6);
  path(outline, "#142538");
  end();
}
function closing() {
  const a = ease(29.72, 0.74);
  emblem(a);
  layer(960, 0, ease(30.52, 0.5));
  text("CatBoat", 0, 650, 113, 555, ink, "Book", "center", -4);
  end();
  const reveal = ease(31.79, 0.61);
  layer(960, 782 + 21 * (1 - reveal), reveal);
  const w = text("You can ", -341, 0, 68, 470, ink, "Book", "left", -1.6);
  const v = text("still", -341 + w, 0, 68, 530, navy, "Slant", "left", -1.6);
  text(" change it.", -341 + w + v, 0, 68, 470, ink, "Book", "left", -1.6);
  end();
  layer(960, 966, ease(32.39, 0.49));
  text("github.com/blueshed/catboat", 0, 0, 33, 560, navy, "DM", "center", 0.4);
  end();
}
function draw(time) {
  seek(time);
  c.lineJoin = c.lineCap = "round";
  c.drawImage(paper, 0, 0);
  seaLines();
  if (t < 30.45) {
    list(false);
    list(true);
    quote();
    chat();
    cursor(12.96, 13.45, 768, 420, -128, 135);
    cursor(14.52, 15.37, 284, 725, 271, 130);
    cursor(20.53, 22.04, 757, 229, -228, 265);
    cursor(28.08, 28.91, 775, 604, -145, 145);
  }
  if (t > 29.72) closing();
  guide();
  for (const [i, start, stop, line] of captions) {
    // Dialogue and the closing line are already typeset in the scene.
    if (i === 4 || i === 5 || i >= 14) continue;
    if (t > start && t < stop) {
      const a = during(start, stop, 0.125);
      layer(960, 985 + 5 * (1 - a), a);
      text(line, 0, 0, 49, 550, ink, "DM", "center", -0.8);
      end();
    }
  }
}

// Only local, bundled assets are used during the render.
window.ready = Promise.all(["DM", "Book", "Slant"].map((name) => document.fonts.load("500 48px " + name))).then(
  backdrop,
);
window.setup = async (recording, cues) => {
  take = recording;
  captions = cues;
  await window.ready;
};
window.frame = (time, format) => {
  draw(time);
  return canvas.toDataURL("image/" + format, 0.985).split(",")[1];
};
