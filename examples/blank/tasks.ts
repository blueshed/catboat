// Tasks, as one assembly on a blank page that has lists: little projects kept to be done again, shared by
// whoever is in, each a wall of bricks (Peter's wall, as Can You? and medwyn's thinking had it). One thing is
// kept of order: a step waits on another. Next and while are how a step is added, from the one selected:
// next waits on it, a course down; while waits on what it waits on, a lane beside it. A step can be made to
// wait on one more (a join). A step is ready once what it waits on is done, and is done in any order.
//
// Lists and tasks share the column; the open list or task stands beside it, or, with nothing open, the wall
// of every task and how far it has got. Its migration is its own (`tasks.sql`), each doc a view of its own; its
// script puts its column and places beside lists' page (`home-page.js`), once that has run; and what an agent is
// told of lists (`skill.sql`) is given its words.
import { skill, words } from "./as-code.ts";

/** When it was: the time today, the day before that. */
const WHEN = `const when = (at) => {
  const d = new Date(at);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
    : d.toLocaleDateString([], { weekday: "short", day: "numeric", month: "short" });
};`;

const SQL = `-- Tasks: kept, to be done again, by whoever is in. A task's steps are bricks on its wall; one thing is
-- kept of their order: a step waits on another (waits). Next and while are how a step is added, not kept.
create table if not exists task (
  id integer primary key,
  name constraint "a task needs a name" check (name is not null and trim(name) <> ''),
  maker integer references member
);
create table if not exists brick (
  id integer primary key,
  task integer references task,
  name constraint "a step needs words" check (name is not null and trim(name) <> ''),
  how text,
  done integer not null default 0 constraint "a step is done or it isn't" check (done in (0, 1)),
  done_by integer references member,
  done_at text
);
create table if not exists waits (
  brick integer references brick,
  on_brick integer references brick,
  primary key (brick, on_brick),
  constraint "a step doesn't wait on itself" check (brick <> on_brick)
);
create index if not exists brick_task on brick (task);
create index if not exists waits_on on waits (on_brick);

drop view if exists tasks_said;
drop view if exists a_task;
drop view if exists a_brick;
drop view if exists before_brick;
-- what tasks said before the wall
drop view if exists a_step;
drop view if exists step_at;

-- Everything a step waits on, however far back: so nothing is made to wait on itself.
create view before_brick (brick, before) as
with recursive up (brick, before) as (
  select brick, on_brick from waits
  union
  select up.brick, w.on_brick from up join waits w on w.brick = up.before)
select brick, before from up;

-- A step, and whether it is ready: not done, and nothing it waits on waits to be.
create view a_brick as
select b.*, b.done = 0 and not exists (
    select 1 from waits w join brick o on o.id = w.on_brick where w.brick = b.id and o.done = 0) ready
  from brick b;

-- What is said of tasks. Everyone in sees every task: in the column and on the wall (a-task, with its steps
-- as they stand), and in its own doc the task itself and its steps: what each waits on, what waits on
-- it, and what it could be made to wait on. Each is a doc of its own: tasks, wall and each task/<id>.
create view a_task (who, id, body) as
select a.who, t.id, json_object('name', t.name,
    'steps', json((select json_group_array(json_object('name', name, 'done', done, 'ready', ready))
      from (select * from a_brick where task = t.id order by id))),
    'by', (select m.name from brick b join member m on m.id = b.done_by where b.task = t.id and b.done
      order by b.done_at desc, b.id desc limit 1),
    'at', (select max(done_at) from brick where task = t.id and done))
  from asks a join task t;
create view doc_tasks (who, doc, kind, key, fields) as select who, 'tasks', 'a-task', id, body from a_task;
create view doc_wall (who, doc, kind, key, fields) as select who, 'wall', 'a-task', id, body from a_task;

create view doc_task (who, doc, kind, key, fields) as
select a.who, 'task/' || t.id, 'the-task', t.id, json_object('name', t.name,
    'started', exists (select 1 from brick where task = t.id and done))
  from asks a join task t
union all
select a.who, 'task/' || s.task, 'a-step', s.id, json_object('name', s.name, 'how', s.how,
    'done', s.done, 'ready', s.ready, 'by', m.name, 'at', s.done_at,
    'waits', json((select json_group_array(json_object('id', o.id, 'name', o.name))
      from (select o.* from waits w join brick o on o.id = w.on_brick where w.brick = s.id order by o.id) o)),
    'then', (select group_concat(name, ' · ') from (
      select b.name from waits w join brick b on b.id = w.brick where w.on_brick = s.id order by b.id)),
    'can', json((select json_group_array(json_object('id', b.id, 'name', b.name)) from (
      select b.* from brick b where b.task = s.task and b.id <> s.id
        and not exists (select 1 from before_brick where brick = s.id and before = b.id)
        and not exists (select 1 from before_brick where brick = b.id and before = s.id)
      order by b.id) b)))
  from asks a join a_brick s left join member m on m.id = s.done_by;

-- A task is made by its name, and named by anyone in. Started again, none of its steps is done.
drop trigger if exists make_task;
create trigger make_task instead of insert on doc_tasks when new.doc = 'tasks' and new.kind = 'a-task' begin
  insert into task (name, maker) select trim(new.fields ->> 'name'), member from asks where who = new.who;
end;
drop trigger if exists change_task;
create trigger change_task instead of update on doc_task when new.kind = 'the-task' begin
  update task set name = trim(new.fields ->> 'name') where id = old.key and name is not trim(new.fields ->> 'name');
  update brick set done = 0, done_by = null, done_at = null where task = old.key and new.fields ->> 'again' and done;
end;
-- A task deleted takes its steps with it.
drop trigger if exists drop_task;
create trigger drop_task instead of delete on doc_task when old.kind = 'the-task' begin
  delete from waits where brick in (select id from brick where task = old.key);
  delete from brick where task = old.key;
  delete from task where id = old.key;
end;

-- A member who leaves: a task they made is their inviter's, and a step they did stays done, by nobody now.
drop trigger if exists task_member_leaves;
create trigger task_member_leaves before delete on member begin
  update task set maker = old.inviter where maker = old.id;
  update brick set done_by = null where done_by = old.id;
end;

-- A step is added to the task whose doc it is written in: next of a step waits on it; while a step
-- waits on what that one waits on; neither, it waits on nothing.
drop trigger if exists add_step;
create trigger add_step instead of insert on doc_task when new.kind = 'a-step' begin
  select raise(abort, 'that step isn''t in this task')
    from (select new.fields ->> 'next' step union all select new.fields ->> 'while') o
    where o.step is not null and not exists (
      select 1 from brick b join doc_task d on d.key = b.task
      where b.id = o.step and d.who = new.who and d.doc = new.doc and d.kind = 'the-task');
  insert into brick (task, name, how)
    select d.key, trim(new.fields ->> 'name'), nullif(trim(new.fields ->> 'how'), '')
    from doc_task d where d.who = new.who and d.doc = new.doc and d.kind = 'the-task';
  insert into waits (brick, on_brick)
    select (select max(id) from brick), new.fields ->> 'next' where new.fields ->> 'next' is not null;
  insert into waits (brick, on_brick)
    select (select max(id) from brick), on_brick from waits where brick = new.fields ->> 'while';
end;

-- A step is done once it is ready, and says by whom and when; undone, it says neither. Joined to another, it
-- waits on that one too, unless that one waits on it; and it is let go of one it waits on.
drop trigger if exists change_step;
create trigger change_step instead of update on doc_task when new.kind = 'a-step' begin
  select raise(abort, 'not yet: it waits on what comes before it')
    where new.fields ->> 'done' and not old.fields ->> 'done' and not old.fields ->> 'ready';
  select raise(abort, 'that step isn''t in this task') where new.fields ->> 'join' is not null and not exists (
    select 1 from brick a join brick b on b.task = a.task where a.id = old.key and b.id = new.fields ->> 'join');
  select raise(abort, 'that would have it wait on itself') where new.fields ->> 'join' = old.key
    or exists (select 1 from before_brick where brick = new.fields ->> 'join' and before = old.key);
  update brick set name = trim(new.fields ->> 'name'), how = nullif(trim(new.fields ->> 'how'), '')
    where id = old.key and (name is not trim(new.fields ->> 'name') or how is not nullif(trim(new.fields ->> 'how'), ''));
  update brick set done = new.fields ->> 'done',
      done_by = iif(new.fields ->> 'done', (select member from asks where who = new.who), null),
      done_at = iif(new.fields ->> 'done', strftime('%Y-%m-%dT%H:%M:%SZ', 'now'), null)
    where id = old.key and done is not new.fields ->> 'done';
  insert or ignore into waits (brick, on_brick) select old.key, new.fields ->> 'join' where new.fields ->> 'join' is not null;
  delete from waits where brick = old.key and on_brick = new.fields ->> 'unwait';
end;

-- A step taken away: what waited on it waits on what it waited on, so the wall holds.
drop trigger if exists drop_step;
create trigger drop_step instead of delete on doc_task when old.kind = 'a-step' begin
  insert or ignore into waits (brick, on_brick)
    select w.brick, x.on_brick from waits w join waits x on x.brick = old.key where w.on_brick = old.key;
  delete from waits where brick = old.key or on_brick = old.key;
  delete from brick where id = old.key;
end;
`;

/** Tasks before the wall kept steps in order, each next or while: each moved onto the wall, waiting on the
 * group before its own. The steps are kept as they were. Run once, where they are. */
const MOVED = `create table if not exists brick (
  id integer primary key,
  task integer references task,
  name constraint "a step needs words" check (name is not null and trim(name) <> ''),
  how text,
  done integer not null default 0 constraint "a step is done or it isn't" check (done in (0, 1)),
  done_by integer references member,
  done_at text
);
create table if not exists waits (
  brick integer references brick,
  on_brick integer references brick,
  primary key (brick, on_brick),
  constraint "a step doesn't wait on itself" check (brick <> on_brick)
);
insert into brick (id, task, name, how, done, done_by, done_at)
  select id, task, name, how, done, done_by, done_at from step;
insert into waits (brick, on_brick)
  select s.id, t.id from step s join step_at a on a.id = s.id
    join step t on t.task = s.task join step_at b on b.id = t.id
  where b.g = a.g - 1;`;

const A_TASK = `const { define, template, Thing } = lightsail;
${WHEN}
const display = template(\`<a part="open"><span part="words"></span><small part="when"></small><span part="pips"></span><small part="now"></small></a>\`);
/** A task on the wall: its steps, done, ready or to come, and what is ready now. */
define("a-task", class extends Thing {
  static observedAttributes = ["key", "name", "steps", "by", "at"];
  #state = this.attachInternals().states;
  #here = () => location.hash === this.$("open").hash ? this.#state.add("here") : this.#state.delete("here");
  constructor() {
    super(display);
  }
  connectedCallback() {
    addEventListener("hashchange", this.#here);
    this.#here();
  }
  disconnectedCallback() {
    removeEventListener("hashchange", this.#here);
  }
  render() {
    const steps = JSON.parse(this.getAttribute("steps") || "[]");
    const at = this.getAttribute("at");
    const all = steps.length > 0 && steps.every((s) => s.done);
    this.$("open").href = \`#task/\${this.getAttribute("key")}\`;
    this.$("words").textContent = this.getAttribute("name");
    const by = this.getAttribute("by");
    this.$("when").textContent = at ? (by ? \`\${by}, \${when(at)}\` : when(at)) : "";
    this.$("pips").replaceChildren(...steps.map((s) => {
      const pip = document.createElement("i");
      pip.setAttribute("part", s.done ? "pip done" : s.ready ? "pip ready" : "pip");
      pip.title = s.name;
      return pip;
    }));
    this.$("now").textContent = !steps.length ? "No steps yet" : all ? "Done"
      : \`Now: \${steps.filter((s) => s.ready).map((s) => s.name).join(" · ")}\`;
    this.#here();
  }
});`;

const THE_TASK = `const { asks, define, drop, template, Thing } = lightsail;
const display = template(\`<input part="name" aria-label="This task's name" /><button part="does again">Start again</button>\` +
  \`<span part="modes" role="group" aria-label="Run it or edit it"><button part="does run">Run</button><button part="does edit">Edit</button></span>\` +
  \`\${drop("Delete this task")}\` + asks("Delete “{name}” and its steps?", "Delete"));
/** A task, open: its name, written where it stands, and starting it again. Run, its steps are ticked; edit,
 * they are built. Which is the page's to say: the task tells it which is asked for. */
define("the-task", class extends Thing {
  static observedAttributes = ["name", "started"];
  constructor() {
    super(display);
    this.names(this.$("name"));
    this.$("again").addEventListener("click", () => this.write({ again: 1 }));
    for (const mode of ["run", "edit"])
      this.$(mode).addEventListener("click", () =>
        this.dispatchEvent(new CustomEvent("mode", { detail: mode, bubbles: true })));
  }
  /** Shown run or edit: the one it is, pressed. */
  shows(mode) {
    for (const m of ["run", "edit"]) {
      this.$(m).setAttribute("part", m === mode ? \`does \${m} on\` : \`does \${m}\`);
      this.$(m).ariaPressed = String(m === mode);
    }
  }
  render() {
    this.named(this.$("name"), true);
  }
});`;

/** Where the open task and the wall stand, after lists' page. */
const PLACES = `
    <main id="task" hidden>
      <a class="back" href="#">Back</a>
      <div id="bricks">
        <svg id="lines" aria-hidden="true"></svg>
        <lightsail-doc id="the-task"></lightsail-doc>
      </div>
      <input id="new-step" placeholder="First step" aria-label="Add a step" />
    </main>
    <section id="wall" aria-label="Every task, and how far it has got">
      <lightsail-doc id="wall-tasks" doc="wall"></lightsail-doc>
    </section>`;

/** What tasks put in lists' column: its name over lists, and the tasks under them. */
const LISTS = `<h2>Lists</h2>`;
const TASKS = `<h2>Tasks</h2>
      <lightsail-doc id="tasks" doc="tasks"></lightsail-doc>
      <input id="new-task" placeholder="New task" aria-label="New task" />`;

/** What lists' page held of tasks when tasks were put in its html (a store from before, `forward.ts`), taken out:
 * tasks' own script puts them in now. */
export const apart = (html: string) => {
  const at = html.indexOf(`\n    <main id="task" hidden>`);
  return (at >= 0 ? html.slice(0, at) : html)
    .replace(`<nav>\n      ${LISTS}`, "<nav>")
    .replace(`  ${TASKS}\n    </nav>`, "</nav>");
};

const PAGE = `import "./home-page.js";
const $ = (id) => document.getElementById(id);
// lists' page, given tasks: the column has its lists and then its tasks; beside it, the open task as the open
// list is, or the wall. Where there is no lists' page, there is no wall.
const home = document.querySelector("home-page");
const nav = home?.parentElement.querySelector(":scope > nav");
if (!nav) throw new Error("there is no lists' page to put tasks beside");
nav.insertAdjacentHTML("afterbegin", ${JSON.stringify(LISTS)});
nav.insertAdjacentHTML("beforeend", ${JSON.stringify(TASKS)});
home.insertAdjacentHTML("beforebegin", ${JSON.stringify(PLACES)});
const task = $("the-task");
const main = $("task");
const bricks = () => [...task.querySelectorAll("a-step")];
const key = (b) => b?.getAttribute("key") ?? null;
const waits = (b) => JSON.parse(b.getAttribute("waits") || "[]").map((w) => String(w.id));
// The one selected, and how a step is added from it: next (waits on it) or while (waits on what it waits on).
let selected = null;
let mode = "next";
let adding = false;
const chosen = () => bricks().find((b) => key(b) === selected);
function show() {
  const c = chosen();
  for (const b of bricks()) {
    b.toggleAttribute("data-selected", b === c);
    b.toggleAttribute("data-while", b === c && mode === "while");
  }
  task.querySelector("the-task")?.shows?.(main.dataset.mode);
  const name = c?.getAttribute("name");
  $("new-step").placeholder = c ? (mode === "next" ? \`Next after “\${name}”\` : \`While “\${name}”\`)
    : bricks().length ? "A step that waits on nothing" : "First step";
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
    const on = waits(b).filter((w) => lane.has(w)).map((w) => lane.get(w));
    lane.set(key(b), free(course.get(key(b)), on.length ? Math.min(...on) : null));
  }
  const lanes = Math.max(1, ...[...lane.values()].map((l) => l + 1));
  for (const b of all) {
    b.style.gridRow = String(course.get(key(b)) + 2);
    b.style.gridColumn = String(lane.get(key(b)) + 1);
  }
  const head = task.querySelector("the-task");
  if (head) head.style.gridColumn = \`1 / span \${Math.max(2, lanes)}\`;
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
      const from = waits(b).filter((w) => by.has(w)).map((w) => at(by.get(w))).sort((p, q) => p.x - q.x);
      from.forEach((f, i) => {
        const x1 = f.x + f.w / 2, y1 = f.y + f.h;
        const x2 = to.x + (to.w * (i + 1)) / (from.length + 1), y2 = to.y - 8;
        const k = Math.max(12, (y2 - y1) / 2);
        paths.push(\`<path d="M\${x1} \${y1} C\${x1} \${y1 + k}, \${x2} \${y2 - k}, \${x2} \${y2}"/>\`);
      });
    }
    // what of the wall is in sight, for the head to be as wide as
    $("bricks").style.setProperty("--seen", \`\${$("bricks").clientWidth - 8}px\`);
    svg.setAttribute("width", String($("bricks").scrollWidth));
    svg.setAttribute("height", String($("bricks").scrollHeight));
    svg.innerHTML = '<defs><marker id="head" viewBox="0 0 10 10" refX="0" refY="5" markerUnits="userSpaceOnUse" markerWidth="8" markerHeight="8" orient="auto"><path d="M0,0L10,5L0,10z"/></marker></defs>' + paths.join("");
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
  if (keep) try {
    localStorage.setItem("tasks-mode", m);
  } catch {}
  if (m === "run") {
    selected = null;
    mode = "next";
  }
  show();
}
task.addEventListener("mode", (e) => as(e.detail, true));
function here() {
  const doc = location.hash.startsWith("#task/") ? location.hash.slice(1) : "";
  if (task.getAttribute("doc") !== doc) {
    task.setAttribute("doc", doc);
    selected = null;
    mode = "next";
    fresh = true;
  }
  main.hidden = !doc;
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
  for (const c of changes) for (const n of c.addedNodes)
    if (adding && n.localName === "a-step") {
      selected = key(n);
      mode = "next";
      adding = false;
    }
  if (fresh && task.querySelector("the-task")) {
    // how many steps it has, as the column says: its own may not all be drawn yet
    const row = $("tasks").querySelector(\`a-task[key="\${task.getAttribute("doc").slice(5)}"]\`);
    const steps = JSON.parse(row?.getAttribute("steps") || "[]").length || bricks().length;
    fresh = false;
    main.dataset.mode = steps ? kept() ?? "run" : "edit";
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
$("new-task").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  $("no").textContent = "";
  const name = e.target.value.trim();
  e.target.value = "";
  if (name) $("tasks").write("a-task", null, { name });
});
$("new-step").addEventListener("keydown", (e) => {
  if (e.key !== "Enter" || e.isComposing) return;
  $("no").textContent = "";
  const name = e.target.value.trim();
  e.target.value = "";
  if (!name) return;
  adding = true;
  task.write("a-step", null, selected && chosen() ? { name, [mode]: Number(selected) } : { name });
});`;

const A_STEP = `const { define, drop, template, Thing } = lightsail;
${WHEN}
const display = template(\`<button part="toggle" role="checkbox"><i part="tick"></i></button>\` +
  \`<details part="detail"><summary part="words"></summary><div part="open">\` +
  \`<input part="name" aria-label="This step" />\` +
  \`<textarea part="how" rows="2" placeholder="How it's done" aria-label="How it's done"></textarea>\` +
  \`<p part="needs"><span part="needs-words">Waits on</span></p>\` +
  \`<select part="join" aria-label="Make it wait on one more"></select><p part="then"></p>\` +
  \`<p part="foot">\${drop("Remove this step")}</p></div></details><small part="said-how"></small><small part="whose"></small>\` +
  \`<button part="add add-next" title="A step that waits on this one">next</button>\` +
  \`<button part="add add-while" title="A step alongside this one: it waits on what this one waits on">while</button>\`);
/** A step: a brick on its task's wall, done once it is ready. Opened by its name, what it waits on (each let go
 * of by its ×), one more to wait on, and what waits on it. Selected, it adds next of it or while it. */
define("a-step", class extends Thing {
  static observedAttributes = ["name", "how", "done", "ready", "by", "at", "waits", "then", "can"];
  #state = this.attachInternals().states;
  constructor() {
    super(display);
    this.names(this.$("name"));
    this.names(this.$("how"), "how", true);
    this.$("toggle").addEventListener("click", () => this.write({ done: this.getAttribute("done") === "1" ? 0 : 1 }));
    const join = this.$("join");
    join.addEventListener("change", () => {
      const id = Number(join.value);
      join.value = "";
      if (id) this.write({ join: id });
    });
    for (const mode of ["next", "while"])
      this.$("add-" + mode).addEventListener("click", (e) => {
        e.stopPropagation();
        this.dispatchEvent(new CustomEvent("adding", { detail: mode, bubbles: true }));
      });
  }
  /** Done, or not done again: as its tick does. */
  tick() {
    this.$("toggle").click();
  }
  render() {
    const said = (name) => this.getAttribute(name) ?? "";
    const list = (name) => JSON.parse(said(name) || "[]");
    const done = said("done") === "1";
    const now = done ? "done" : said("ready") === "1" ? "ready" : "waiting";
    for (const s of ["done", "ready", "waiting"]) s === now ? this.#state.add(s) : this.#state.delete(s);
    this.$("words").textContent = said("name");
    this.named(this.$("name"), true);
    this.named(this.$("how"), true, "how");
    this.$("toggle").ariaChecked = String(done);
    this.$("toggle").ariaLabel = \`\${said("name")}: \${now}\`;
    // how it's done, said under its name while it is run
    this.$("said-how").textContent = said("how");
    this.$("said-how").setAttribute("part", said("how") ? "said-how some" : "said-how");
    this.$("whose").textContent = done && said("by") ? \`\${said("by")}, \${when(said("at"))}\` : "";
    // what it waits on, each let go of by its ×
    const needs = this.$("needs");
    needs.replaceChildren(this.$("needs-words"), ...list("waits").map((w) => {
      const b = document.createElement("button");
      b.setAttribute("part", "does unwait");
      b.textContent = \`\${w.name} ×\`;
      b.title = \`It doesn’t wait on “\${w.name}”\`;
      b.addEventListener("click", () => this.write({ unwait: w.id }));
      return b;
    }));
    // shown by its part's name: the page's stylesheet sets a part's display, over any it is given here
    needs.setAttribute("part", list("waits").length ? "needs some" : "needs");
    const join = this.$("join");
    const option = (text, value) => Object.assign(document.createElement("option"), { text, value });
    join.replaceChildren(option("Also waits on…", ""), ...list("can").map((c) => option(c.name, c.id)));
    join.style.display = list("can").length ? "" : "none";
    this.$("then").textContent = said("then") && \`Then: \${said("then")}\`;
    this.$("then").setAttribute("part", said("then") ? "then some" : "then");
  }
});`;

const CSS = `/* Lists and tasks share the column, each under its name. */
nav h2 {
  margin: 0 0.5rem 0.25rem;
  font-size: 0.75rem;
  font-weight: 600;
  text-transform: uppercase;
  letter-spacing: 0.06em;
  opacity: 0.6;
}
nav h2:not(:first-child) {
  margin-block-start: 1.75rem;
}
#tasks > a-task {
  padding: 0;
  font-weight: 600;
}
#tasks > a-task::part(open) {
  flex: 1;
  padding: 0.3rem 0.5rem;
  border-radius: 0.5rem;
  color: inherit;
  text-decoration: none;
}
#tasks > a-task::part(when),
#tasks > a-task::part(pips),
#tasks > a-task::part(now) {
  display: none;
}
#tasks > a-task:state(here) {
  color: var(--blue);
}
@media (hover: hover) {
  #tasks > a-task:hover {
    background: color-mix(in srgb, currentColor 7%, transparent);
  }
}

/* The wall of every task: where nothing is open, how far each has got. An open task leads back to it at
   any width: the column has each task, but not the wall. */
body:has(> main:not([hidden])) > #wall {
  display: none;
}
#task > .back {
  display: flex;
}
#wall-tasks {
  gap: 0.75rem;
}
#wall-tasks > a-task {
  padding: 0;
}
#wall-tasks > a-task::part(open) {
  flex: 1;
  min-inline-size: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 0.4rem 0.75rem;
  padding: 0.75rem 1rem;
  border: 1px solid var(--line);
  border-radius: 0.75rem;
  color: inherit;
  text-decoration: none;
}
#wall-tasks > a-task::part(words) {
  font-weight: 600;
}
#wall-tasks > a-task::part(when) {
  opacity: 0.7;
  text-align: end;
}
/* a mark for each step: done green, ready blue, to come grey */
a-task::part(pips) {
  grid-column: 1 / -1;
  display: flex;
  gap: 4px;
}
a-task::part(pip) {
  flex: 1;
  block-size: 6px;
  border-radius: 3px;
  background: color-mix(in srgb, currentColor 18%, transparent);
}
a-task::part(ready) {
  background: var(--blue);
}
a-task::part(done) {
  background: light-dark(#1e8e3e, #5bd17a);
}
a-task::part(now) {
  grid-column: 1 / -1;
  font-size: 0.9rem;
}

/* A task's wall: courses down, lanes beside; the lines beneath the bricks. */
#bricks {
  position: relative;
  overflow-x: auto;
  /* room for a selected step's ring, which the scrolling would cut off */
  padding: 4px 4px 2.5rem;
  margin-inline: -4px;
}
#lines {
  position: absolute;
  inset: 0 auto auto 0;
  pointer-events: none;
  fill: none;
  stroke: color-mix(in srgb, currentColor 45%, transparent);
  stroke-width: 1.5;
}
#lines path {
  marker-end: url(#head);
}
#lines marker path {
  fill: color-mix(in srgb, currentColor 45%, transparent);
  stroke: none;
}
#the-task {
  position: relative;
  display: grid;
  grid-auto-columns: 11rem;
  gap: 2.75rem 2.25rem;
  align-items: start;
  justify-content: start;
}
/* on a phone, two lanes in sight */
@media (max-width: 42rem) {
  #the-task {
    grid-auto-columns: 9rem;
    column-gap: 1rem;
  }
}
/* the task's head stays in sight as the wall scrolls beside it, as wide as what is seen, its buttons under
   its name where they don't fit beside it */
the-task {
  grid-row: 1;
  position: sticky;
  inset-inline-start: 0;
  justify-self: start;
  inline-size: var(--seen, auto);
  box-sizing: border-box;
  flex-wrap: wrap;
  gap: 0.25rem 0.5rem;
  font-weight: 600;
  font-size: 1.1rem;
  margin-block-end: -1rem;
}
the-task::part(name) {
  flex: 1;
}
/* run or edit: one pressed of the two, side by side */
the-task::part(modes) {
  display: flex;
  border: 1px solid var(--line);
  border-radius: 1rem;
  overflow: hidden;
  font-size: 0.8rem;
}
the-task::part(run),
the-task::part(edit) {
  opacity: 1;
  min-block-size: auto;
  padding: 0.1rem 0.75rem;
  border-radius: 0;
}
the-task::part(on) {
  color: Canvas;
  background: CanvasText;
}
/* running, the task is done: started again, not renamed or deleted; editing, it is built */
#task[data-mode="edit"] the-task::part(again),
#task[data-mode="run"] the-task::part(drop),
#task[data-mode="run"] #new-step,
#task[data-mode="run"] a-step::part(add),
#task[data-mode="run"] a-step::part(open) {
  display: none;
}
a-step::part(said-how) {
  display: none;
}
#task[data-mode="run"] a-step::part(said-how some) {
  display: block;
  flex-basis: 100%;
  padding-inline-start: 1.4rem;
  font-size: 0.75rem;
  opacity: 0.7;
}
#task[data-mode="run"] the-task::part(name),
#task[data-mode="edit"] a-step::part(toggle) {
  pointer-events: none;
}
the-task::part(again) {
  font-size: 0.8rem;
  font-weight: 400;
  opacity: 1;
  border: 1px solid var(--line);
  border-radius: 1rem;
  padding: 0.1rem 0.75rem;
}
/* a brick: its tick and its words; who did it, under */
a-step {
  position: relative;
  flex-wrap: wrap;
  align-items: start;
  gap: 0 0.4rem;
  padding: 0.4rem 0.6rem;
  border: 1px solid var(--line);
  border-radius: 0.5rem;
  background: Canvas;
  cursor: pointer;
}
a-step[data-selected] {
  border-color: var(--blue);
  box-shadow: 0 0 0 1px var(--blue);
}
a-step:state(ready)::part(words) {
  font-weight: 600;
}
a-step:state(waiting)::part(toggle),
a-step:state(waiting)::part(words) {
  opacity: 0.5;
}
a-step::part(toggle) {
  flex: none;
  padding: 0.15rem 0;
}
a-step::part(tick) {
  display: block;
  inline-size: 1rem;
  block-size: 1rem;
  border: 1.5px solid;
  border-radius: 50%;
  box-sizing: border-box;
}
a-step:state(waiting)::part(tick) {
  border-style: dashed;
}
a-step:state(done)::part(tick) {
  background: currentColor;
  opacity: 0.6;
}
a-step::part(detail) {
  flex: 1;
  min-inline-size: 0;
}
a-step::part(words) {
  list-style: none;
  padding-block: 0.05rem;
}
a-step:state(done)::part(words) {
  text-decoration: line-through;
  opacity: 0.6;
}
a-step::part(whose) {
  flex: 1 0 100%;
  font-size: 0.75rem;
  opacity: 0.7;
  padding-inline-start: 1.4rem;
}
a-step::part(whose):empty {
  display: none;
}
/* opened: what it is, and what it waits on, changed there */
a-step::part(open) {
  display: flex;
  flex-direction: column;
  gap: 0.35rem;
  margin-block-start: 0.4rem;
  cursor: auto;
}
a-step::part(name),
a-step::part(how),
a-step::part(join) {
  font: inherit;
  font-size: 0.9rem;
  inline-size: 100%;
  box-sizing: border-box;
  padding: 0.25rem 0.4rem;
  border: 1px solid var(--line);
  border-radius: 0.4rem;
  background: none;
  color: inherit;
}
a-step::part(how) {
  resize: vertical;
}
a-step::part(needs),
a-step::part(then) {
  display: none;
}
a-step::part(needs some),
a-step::part(then some) {
  display: flex;
  flex-wrap: wrap;
  gap: 0.25rem;
  margin: 0;
  font-size: 0.8rem;
}
a-step::part(unwait) {
  font-size: 0.8rem;
  opacity: 1;
  min-inline-size: 0;
  min-block-size: 0;
  padding: 0 0.45rem;
  border: 1px solid var(--line);
  border-radius: 0.75rem;
}
a-step::part(foot) {
  display: flex;
  justify-content: end;
  margin: 0;
}
/* selected: next on its foot, while on its side */
a-step::part(add) {
  display: none;
  position: absolute;
  z-index: 2;
  font: inherit;
  font-size: 0.75rem;
  padding: 0.1rem 0.55rem;
  border-radius: 0.75rem;
  border: 1px solid currentColor;
  background: Canvas;
  cursor: pointer;
}
a-step[data-selected]::part(add) {
  display: block;
}
a-step::part(add-next) {
  inset: calc(100% + 0.5rem) auto auto 50%;
  translate: -50% 0;
  color: var(--m2);
}
a-step::part(add-while) {
  inset: 0.4rem auto auto calc(100% + 0.4rem);
  color: var(--m3);
}
a-step[data-selected]:not([data-while])::part(add-next),
a-step[data-while]::part(add-while) {
  background: currentColor;
  box-shadow: inset 0 0 0 2rem color-mix(in srgb, Canvas 82%, transparent);
}`;

const MD = `Tasks, kept to be done again, shared by whoever is in: each a wall of steps.

- \`tasks\`: every task (a-task: \`name\`, \`steps\` as they stand: \`name\`, \`done\`, \`ready\`; \`by\` and \`at\`, the last step done). \`wall\` says the same, for the wall. Make one: \`add_thing {"doc": "tasks", "kind": "a-task", "fields": {"name": "Cup of tea"}}\`.
- \`task/<id>\`: the task (the-task: \`name\`, \`started\`; \`{"again": 1}\` makes none of its steps done) and its steps (a-step: \`name\`, \`how\`, \`done\`, \`ready\`, \`by\`, \`at\`, \`waits\`: what it waits on, \`then\`: what waits on it, \`can\`: what it could wait on too).
- One thing is kept of order: a step waits on another. A step is added next of one (it waits on that one), while one (it waits on what that one waits on), or on its own (it waits on nothing): \`add_thing {"doc": "task/1", "kind": "a-step", "fields": {"name": "Boil kettle", "next": 1}}\`, or \`"while": 2\`.
- \`edit_thing\` of a step: \`{"join": 3}\`, it waits on that one too (refused if that would have it wait on itself); \`{"unwait": 3}\`, it doesn't; \`{"done": 1}\`, only once all it waits on is done. Removed, what waited on it waits on what it waited on.`;

/** The assembly, from what an agent is told of lists, as it is everyone's now; and, where tasks were kept before the
 * wall (tasks.sql), each step moved onto it. */
export function tasks(said: string, before?: string) {
  return {
    says: "Tasks beside lists, each a wall of steps: select a step and add next of it, or while it; a step can wait on one more. What is ready is done in any order, and a wall shows how far each task has got.",
    code: {
      ...(before?.includes("create table if not exists step (") ? { "wall.step.sql": MOVED } : {}),
      "tasks.sql": SQL,
      "skill.sql": skill([...words(said).filter(([name]) => name !== "tasks"), ["tasks", MD]]),
      "tasks.css": CSS,
      "tasks.js": PAGE,
      "a-task.js": A_TASK,
      "the-task.js": THE_TASK,
      "a-step.js": A_STEP,
    },
  };
}

/** Write tasks in, as an agent would, through the door of an agent's link. Answers what the door says. */
export async function write(door: string) {
  const call = async (name: string, args: object) => {
    const res = await fetch(door, {
      method: "POST",
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }),
    });
    return ((await res.json()) as { result: { content: { text: string }[] } }).result.content[0]!.text;
  };
  const code = JSON.parse(await call("read_doc", { doc: "code" })) as { key: string; fields: { code?: string } }[];
  const [lists, home, said, before] = ["lists.sql", "home-page.js", "skill.sql", "tasks.sql"].map(
    (id) => code.find((v) => v.key === id)?.fields.code,
  );
  if (!lists || !home)
    throw new Error("there are no lists to put tasks beside: write lists first (bun run blank:lists <door>)");
  return call("add_thing", { doc: "assemblies", kind: "an-assembly", fields: tasks(said ?? "", before) });
}
