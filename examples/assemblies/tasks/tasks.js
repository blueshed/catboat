import "./home-page.js";
import { sent, text } from "catboat/thing";
const $ = (id) => document.getElementById(id);
// lists' page, given tasks: the column has its lists and then its tasks; beside it, the open task as the open
// list is, or the wall. A page that isn't lists' (`/chat`, or another at `/`) has no column for them, and is let be.
const home = document.querySelector("home-page:has(nav #lists)");
if (home) beside(home);

function beside(home) {
  home
    .querySelector("nav")
    .insertAdjacentHTML(
      "beforeend",
      '<h1>Tasks</h1>\n      <catboat-doc id="tasks" doc="tasks" class="links"></catboat-doc>\n      <form><input id="new-task" name="name" placeholder="New task" aria-label="New task" required /><button>Make</button></form>',
    );
  home.insertAdjacentHTML(
    "beforeend",
    '\n    <main id="task" class="column">\n      <a class="back" href="#">Back</a>\n      <div id="bricks">\n        <svg id="lines" aria-hidden="true"></svg>\n        <catboat-doc id="the-task"></catboat-doc>\n      </div>\n      <form><input id="new-step" name="name" placeholder="First step" aria-label="Add a step" required /><button>Add</button></form>\n    </main>\n    <section id="wall" aria-label="Every task, and how far it has got">\n      <catboat-doc id="wall-tasks" doc="wall"></catboat-doc>\n    </section>',
  );
  const task = $("the-task");
  const main = $("task");
  const bricks = () => [...task.querySelectorAll("a-step")];
  const key = (b) => b?.getAttribute("key") ?? null;
  const waits = (b) => JSON.parse(b.getAttribute("data-waits") || "[]").map((w) => String(w.id));
  // The one selected, and how a step is added from it: next (waits on it) or while (waits on what it waits on).
  let selected = null;
  let mode = "next";
  let adding = false;
  const chosen = () => bricks().find((b) => key(b) === selected);
  function show() {
    const c = chosen();
    for (const b of bricks()) {
      b.classList.toggle("selected", b === c);
      b.classList.toggle("while", b === c && mode === "while");
    }
    task.querySelector("the-task")?.shows?.(main.dataset.mode);
    const name = c?.getAttribute("data-name");
    $("new-step").placeholder = c
      ? mode === "next"
        ? `Next after “${name}”`
        : `While “${name}”`
      : bricks().length
        ? "A step that waits on nothing"
        : "First step";
  }
  // The wall: a step's course is how far down the waiting it is; its lane, beside those in its course. One that
  // waits on one step keeps to that step's lane, so a run of next reads straight down.
  function lay() {
    const all = bricks().sort((a, b) => key(a) - key(b));
    const by = new Map(all.map((b) => [key(b), b]));
    const course = new Map();
    const depth = (b, seen = new Set()) => {
      if (course.has(key(b))) return course.get(key(b));
      seen.add(key(b));
      const on = waits(b).filter((w) => by.has(w) && !seen.has(w));
      const d = on.length ? Math.max(...on.map((w) => depth(by.get(w), seen))) + 1 : 0;
      course.set(key(b), d);
      return d;
    };
    all.forEach((b) => depth(b));
    const lane = new Map();
    const taken = new Map();
    const free = (c, want) => {
      const used = taken.get(c) ?? new Set();
      let l = want != null && !used.has(want) ? want : 0;
      while (used.has(l)) l++;
      used.add(l);
      taken.set(c, used);
      return l;
    };
    for (const b of [...all].sort((a, b) => course.get(key(a)) - course.get(key(b)) || key(a) - key(b))) {
      const on = waits(b)
        .filter((w) => lane.has(w))
        .map((w) => lane.get(w));
      lane.set(key(b), free(course.get(key(b)), on.length ? Math.min(...on) : null));
    }
    const lanes = Math.max(1, ...[...lane.values()].map((l) => l + 1));
    for (const b of all) {
      b.style.gridRow = String(course.get(key(b)) + 2);
      b.style.gridColumn = String(lane.get(key(b)) + 1);
    }
    const head = task.querySelector("the-task");
    if (head) head.style.gridColumn = `1 / span ${Math.max(2, lanes)}`;
    draw();
  }
  // The lines: from the foot of what a step waits on to its head, where the arrow's head touches it. Lines into
  // one step arrive spread along its head, in the order of where they come from.
  let drawing = 0;
  function draw() {
    cancelAnimationFrame(drawing);
    drawing = requestAnimationFrame(() => {
      const svg = $("lines");
      const box = $("bricks").getBoundingClientRect();
      const at = (b) => {
        const r = b.getBoundingClientRect();
        return { x: r.left - box.left + $("bricks").scrollLeft, y: r.top - box.top, w: r.width, h: r.height };
      };
      const by = new Map(bricks().map((b) => [key(b), b]));
      const paths = [];
      for (const b of by.values()) {
        const to = at(b);
        const from = waits(b)
          .filter((w) => by.has(w))
          .map((w) => at(by.get(w)))
          .sort((p, q) => p.x - q.x);
        from.forEach((f, i) => {
          const x1 = f.x + f.w / 2,
            y1 = f.y + f.h;
          const x2 = to.x + (to.w * (i + 1)) / (from.length + 1),
            y2 = to.y - 8;
          const k = Math.max(12, (y2 - y1) / 2);
          paths.push(`<path d="M${x1} ${y1} C${x1} ${y1 + k}, ${x2} ${y2 - k}, ${x2} ${y2}"/>`);
        });
      }
      // what of the wall is in sight, for the head to be as wide as
      $("bricks").style.setProperty("--seen", `${$("bricks").clientWidth - 8}px`);
      svg.setAttribute("width", String($("bricks").scrollWidth));
      svg.setAttribute("height", String($("bricks").scrollHeight));
      svg.innerHTML =
        '<defs><marker id="head" viewBox="0 0 10 10" refX="0" refY="5" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" orient="auto"><path d="M0,0L10,5L0,10z"/></marker></defs>' +
        paths.join("");
    });
  }
  // Run or edit: run, a step tapped is ticked; edit, it is selected, added to and opened. Each device keeps the
  // one it was last; a task with no steps opens to be built.
  let fresh = true;
  const kept = () => {
    try {
      return localStorage.getItem("tasks-mode");
    } catch {
      return null;
    }
  };
  function as(m, keep) {
    main.dataset.mode = m;
    if (keep)
      try {
        localStorage.setItem("tasks-mode", m);
      } catch {
        /* ignore storage errors */
      }
    if (m === "run") {
      selected = null;
      mode = "next";
    }
    show();
  }
  task.addEventListener("mode", (e) => as(e.detail, true));
  function here() {
    const doc = location.hash.startsWith("#task/") ? location.hash.slice(1) : "";
    if ((task.getAttribute("doc") ?? "") !== doc) {
      if (doc) task.setAttribute("doc", doc);
      else task.removeAttribute("doc");
      selected = null;
      mode = "next";
      fresh = true;
    }
    show();
  }
  addEventListener("hashchange", here);
  here();
  // a step tapped is selected; the wall tapped where there is none, nothing is
  $("bricks").addEventListener("click", (e) => {
    const path = e.composedPath();
    const b = path.find((n) => n.localName === "a-step");
    if (main.dataset.mode === "run") {
      // running, a step tapped anywhere is ticked, and not opened
      if (!b) return;
      e.preventDefault();
      if (!path.some((n) => n.getAttribute?.("part")?.split(" ").includes("toggle"))) b.tick();
      return;
    }
    if (key(b) !== selected) mode = "next";
    selected = key(b);
    show();
  });
  // next or while, from the one selected: the field says where the step goes, and takes it
  task.addEventListener("adding", (e) => {
    selected = key(e.target);
    mode = e.detail;
    show();
    $("new-step").focus();
  });
  // a step added is selected; any step drawn again lays the wall again: drawn, a step has only what the store
  // says of it, not its place or its ring. What laying it again writes is let go, so it is not laid a second time.
  const watch = new MutationObserver((changes) => {
    for (const c of changes)
      for (const n of c.addedNodes)
        if (adding && n.localName === "a-step") {
          selected = key(n);
          mode = "next";
          adding = false;
        }
    if (fresh && task.querySelector("the-task")) {
      // how many steps it has, as the column says: its own may not all be drawn yet
      const row = $("tasks").querySelector(`a-task[key="${task.getAttribute("doc").slice(5)}"]`);
      const steps = JSON.parse(row?.getAttribute("data-steps") || "[]").length || bricks().length;
      fresh = false;
      main.dataset.mode = steps ? (kept() ?? "run") : "edit";
    }
    lay();
    show();
    watch.takeRecords();
  });
  watch.observe(task, { childList: true, attributes: true, subtree: true });
  if (globalThis.ResizeObserver) new ResizeObserver(draw).observe(task);
  addEventListener("toggle", draw, true);
  task.addEventListener("gone", (e) => {
    if (e.detail.kind === "the-task") location.hash = "";
  });
  function adds(id, send) {
    const input = $(id);
    const form = input.form;
    form.addEventListener("submit", (e) => {
      e.preventDefault();
      const name = text(form, "name").trim();
      if (name) void sent(send(name), input);
    });
  }
  adds("new-task", (name) => $("tasks").add("a-task", { name }));
  adds("new-step", (name) => {
    adding = true;
    return task.add("a-step", selected && chosen() ? { name, [mode]: Number(selected) } : { name });
  });
}
