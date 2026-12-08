// How long a write takes, as people and documents grow (todo 1). `bun bench/difference.ts`
// Each case builds the example's store in memory, opens documents as pages would, and times one
// write through a document: the write itself, and the difference told after it (no sockets).
import { Database } from "bun:sqlite";
import { simple } from "../src/simple.ts";

const sql = await Bun.file(new URL("../example/lists.sql", import.meta.url)).text();

type Case = {
  name: string;
  /** People, and items on each list. */
  people: number;
  items: number;
  /** One list each, or one list shared with everyone. */
  shared: boolean;
  /** Who has their list open: everyone, or the writer alone. */
  open: "all" | "one";
  /** Everyone has the members open too. */
  members?: boolean;
};

function run(c: Case) {
  const db = new Database(":memory:");
  db.run(sql);
  db.transaction(() => {
    const member = db.query(`insert into member (id, name, inviter) values (?, ?, ?)`);
    const list = db.query(`insert into list (id, name, maker) values (?, ?, ?)`);
    const item = db.query(`insert into item (list, text) values (?, ?)`);
    const share = db.query(`insert into share (list, member) values (1, ?)`);
    for (let p = 1; p <= c.people; p++) {
      member.run(p, `p${p}`, p === 1 ? null : 1);
      db.run(`insert into link (who) values (?)`, [p]);
      if (c.shared ? p === 1 : true) {
        list.run(p, `list ${p}`, p);
        for (let i = 0; i < c.items; i++) item.run(p, `item ${i}`);
      } else share.run(p);
    }
  })();
  const s = simple(db);
  const docOf = (p: number) => `list/${c.shared ? 1 : p}`;
  const opened = performance.now();
  for (let p = 1; p <= (c.open === "all" ? c.people : 1); p++) {
    s.open(p, docOf(p));
    if (c.members) s.open(p, "members");
  }
  const opening = performance.now() - opened;

  // one item of the writer's list, ticked and unticked
  const id = (db.query(`select min(id) id from item where list = 1`).get() as { id: number }).id;
  const times: number[] = [];
  let told = 0;
  const until = performance.now() + 3000;
  for (let n = 0; n < 15 && (n < 3 || performance.now() < until); n++) {
    const t = performance.now();
    told = s.write(1, { doc: docOf(1), kind: "an-item", id, body: { done: n % 2 ? 0 : 1 } }).length;
    times.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  const rows = (db.query(`select count(*) n from heard`).get() as { n: number }).n;
  db.close();
  return { ...c, rows, told, ms: times[times.length >> 1]!, opening };
}

const cases: Case[] = [];
for (const people of [1, 10, 100, 1000])
  for (const items of [10, 100, 1000]) {
    if (people * items > 100_000) continue;
    cases.push({ name: "a list each, all open", people, items, shared: false, open: "all" });
    cases.push({ name: "a list each, mine open", people, items, shared: false, open: "one" });
    cases.push({ name: "one list shared, all open", people, items, shared: true, open: "all" });
  }
for (const people of [10, 100, 300])
  cases.push({ name: "a list each + members, all open", people, items: 10, shared: false, open: "all", members: true });

const only = process.argv[2];
console.log(`| case | people | items | rows open | told | ms a write | ms to open all |`);
console.log(`|---|---:|---:|---:|---:|---:|---:|`);
for (const c of cases) {
  if (only && !c.name.includes(only)) continue;
  const r = run(c);
  console.log(
    `| ${r.name} | ${r.people} | ${r.items} | ${r.rows} | ${r.told} | ${r.ms.toFixed(r.ms < 10 ? 2 : 0)} | ${r.opening.toFixed(0)} |`,
  );
}
