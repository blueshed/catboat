// The patterns bench: for each pattern (`patterns.ts`), at each size, each of its writes timed through today's
// catboat and through docs/12/design.md's delta (`design.ts`), asked three ways, and what that delta keeps checked
// against asking every open doc whole. What a write costs, as known quantities, before a design is built.
// bun tests/bench/run.ts [a word of a pattern's name] [--people 10,100,1000]
import { Database } from "bun:sqlite";

import { catboat, Unchanged } from "catboat";
import { members } from "catboat/members";

import { design } from "./design.ts";
import { type Pattern, patterns } from "./patterns.ts";

const args = process.argv.slice(2);
const flag = args.indexOf("--people");
const sizes = flag >= 0 ? args[flag + 1]!.split(",").map(Number) : [10, 100, 1000];
const only = args.find((a, i) => !a.startsWith("--") && args[i - 1] !== "--people");

const median = (ts: number[]) => ts.sort((a, b) => a - b)[ts.length >> 1]!;
const ms = (t: number) => (t < 10 ? t.toFixed(2) : t.toFixed(0));

function store(p: Pattern, people: number) {
  const db = new Database(":memory:");
  db.run(`pragma foreign_keys = on`);
  // what is kept of each open doc is in a temp table: in memory, as the store is, not in a file beside it
  db.run(`pragma temp_store = memory`);
  members(db, p.sql, { secret: "bench", root: "bench" });
  db.transaction(() => p.seed(db, people))();
  return db;
}

/** Each write, `reps` times, through today's catboat: its time until it is answered, and until every open doc is
 * told (those past the writer's own and 32 others are told after the answer), and what it told before its answer. */
async function today(p: Pattern, people: number) {
  const db = store(p, people);
  const s = catboat(db, "bench");
  for (const [who, doc] of p.open(people)) s.open(who, doc);
  const out: { ms: number; all: number; told: number; reps: number }[] = [];
  for (const { by } of p.writes) {
    const ts: number[] = [];
    const alls: number[] = [];
    let told = 0;
    const until = performance.now() + 2000;
    for (let i = 0; i < 5 && (i < 1 || performance.now() < until); i++) {
      const [who, w] = by(db, people, i);
      const t = performance.now();
      try {
        const said = s.write(who, w).length;
        if (i === 0) told = said;
      } catch (e) {
        // a write that changes nothing tells nothing
        if (!(e instanceof Unchanged)) throw e;
      }
      ts.push(performance.now() - t);
      while (s.behind()) await Bun.sleep(0);
      alls.push(performance.now() - t);
    }
    out.push({ ms: median(ts), all: median(alls), told, reps: ts.length });
  }
  db.close();
  return out;
}

/** Each write, as many times as today's made it, through the design's delta asked one way; then the oracle, once. */
function designed(p: Pattern, people: number, mode: "together" | "each" | "whole", check: boolean, reps: number[]) {
  const db = store(p, people);
  const d = design(db, mode);
  d.join(p.open(people));
  // each write as many times as today's catboat made it, so each that follows meets the same store
  const out = p.writes.map(({ by }, n) => {
    const ts: number[] = [];
    let last = { told: 0, rows: 0, branches: 0 };
    for (let i = 0; i < reps[n]!; i++) {
      const [who, w] = by(db, people, i);
      const t = performance.now();
      d.write(who, w);
      const r = d.changed();
      last = i === 0 ? r : { ...r, told: last.told };
      ts.push(performance.now() - t);
    }
    return { ms: median(ts), ...last, wrong: check ? d.oracle() : null };
  });
  const views = [...d.views.values()];
  db.close();
  return { out, views };
}

console.log(`Run ${new Date().toISOString().slice(0, 10)}, Bun ${Bun.version}, ${process.platform} ${process.arch}.\n`);
for (const p of patterns) {
  if (only && !p.name.includes(only)) continue;
  console.log(`## ${p.name}\n\n${p.is}.\n`);
  let health = false;
  const rows: string[] = [];
  for (const people of sizes) {
    const open = p.open(people).length;
    const was = await today(p, people);
    const reps = was.map((w) => w.reps);
    const together = designed(p, people, "together", true, reps);
    const each = designed(p, people, "each", people <= 100, reps);
    const whole = designed(p, people, "whole", false, reps);
    if (!health) {
      health = true;
      const opened = new Set(p.open(people).map(([, doc]) => `doc_${doc.split("/")[0]}`));
      for (const v of together.views.filter((v) => opened.has(v.name))) {
        const how = v.whole ? `one branch (${v.whole})` : `${v.branches.length} branches`;
        console.log(`- \`${v.name}\`: ${how}.`);
        v.branches.forEach((b, i) =>
          console.log(
            `  - ${i + 1}: reads ${b.tables ? [...b.tables].sort().join(", ") : "a virtual table"}` +
              `${b.clock ? "; reads the clock" : ""}${b.plan ? `; scans ${b.plan.replace(/SCAN /g, "")}` : ""}`,
          ),
        );
      }
      console.log();
    }
    p.writes.forEach((w, i) => {
      const t = together.out[i]!;
      const e = each.out[i]!;
      const h = whole.out[i]!;
      const total = together.views
        .filter((v) => p.open(people).some(([, doc]) => v.name === `doc_${doc.split("/")[0]}`))
        .reduce((n, v) => n + v.branches.length, 0);
      rows.push(
        `| ${w.name} | ${people} | ${open} | ${ms(was[i]!.ms)} | ${ms(was[i]!.all)} | ${ms(t.ms)} (${t.rows}) | ${ms(e.ms)} (${e.rows}) | ` +
          `${ms(h.ms)} (${h.rows}) | ${t.branches} of ${total} | ${was[i]!.told} / ${t.told} | ${t.wrong} / ${e.wrong} |`,
      );
    });
  }
  console.log(
    `| write | people | open | answered ms | all told ms | together ms (rows) | each ms (rows) | whole ms (rows) | branches asked | told, today / design | oracle wrong |`,
  );
  console.log(`|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|`);
  for (const r of rows) console.log(r);
  console.log();
}
