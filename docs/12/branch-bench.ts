// What one ticked item costs on a list shared with everyone, asked for every viewer at once, joined to a temp table
// `asking (who, doc)`: the item branch of `doc_list` alone, against the whole view. Each row's fields are hashed and
// the hashes added modulo 2^64, as gemini-plan.md says. A store of its own, in memory.
// bun docs/12/branch-bench.ts 1000
import { Database } from "bun:sqlite";

import { catboat } from "../../src/catboat.ts";
import { members } from "../../src/members.ts";

const sql = await Bun.file(new URL("../../examples/lists/lists.sql", import.meta.url)).text();
const people = Number(process.argv[2] ?? 1000);
const items = 10;
const db = new Database(":memory:");
db.run(`pragma foreign_keys = on`);
members(db, sql, { secret: "bench", root: "bench" });
db.transaction(() => {
  db.run(`insert into member (id, name) values (1, 'p1') on conflict do nothing`);
  db.run(`insert into list (id, name, maker) values (1, 'l', 1)`);
  for (let i = 0; i < items; i++) db.run(`insert into item (list, text) values (1, ?)`, [`item ${i}`]);
  for (let p = 2; p <= people; p++) {
    db.run(`insert into member (id, name, inviter) values (?, ?, 1)`, [p, `p${p}`]);
    db.run(`insert into share (list, member) values (1, ?)`, [p]);
  }
  for (let p = 1; p <= people; p++)
    db.run(`insert into member_link (token, who) values (seal(lower(hex(randomblob(16)))), ?) on conflict do nothing`, [
      p,
    ]);
})();
catboat(db, "bench");

// `who` as the view gives it: an integer here. Asked as text, nothing is found (the affinity that broke 122.patch).
db.run(`create temp table asking (who, doc, primary key (who, doc)) without rowid`);
for (const { who } of db.query<{ who: number | string }, []>(`select who from asks`).all())
  db.run(`insert into asking values (?, 'list/1')`, [who]);

const itemBranch = `select a.who, 'list/' || i.list doc, 'an-item' kind, i.id key,
  json_object('text', i.text, 'done', i.done, 'file', i.file) fields
  from asks a join sees s on s.who = a.member join item i on i.list = s.list`;
const branch = db.query<{ fields: string }, []>(
  `select d.* from (${itemBranch}) d join asking q on q.who = d.who and q.doc = d.doc`,
);
const whole = db.query<{ fields: string }, []>(
  `select d.* from doc_list d join asking q on q.who = d.who and q.doc = d.doc`,
);
const id = db.query<{ id: number }, []>(`select min(id) id from item where list = 1`).get()!.id;

let tick = 0;
const hashed = (rows: { fields: string }[]) => {
  let h = 0n;
  for (const r of rows) h = (h + BigInt(Bun.hash(r.fields))) & 0xffffffffffffffffn;
  return rows.length;
};
const time = (name: string, ask: () => number, n: number) => {
  const ts: number[] = [];
  let rows = 0;
  for (let i = 0; i < n; i++) {
    const t = performance.now();
    db.run(`update item set done = ? where id = ?`, [++tick % 2, id]);
    rows = ask();
    ts.push(performance.now() - t);
  }
  ts.sort((a, b) => a - b);
  console.log(`${people} viewers, ${name}: ${ts[n >> 1]!.toFixed(2)} ms, ${rows} rows`);
};
time("the item branch", () => hashed(branch.all()), 5);
time("the whole view", () => hashed(whole.all()), 3);
