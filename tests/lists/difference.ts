// How long a write takes, as people and docs grow (todos 12, 14). `bun run bench` (or `bun tests/lists/difference.ts`)
// Each case builds the example's store in memory, opens docs as pages would, and times one
// write through a doc: the write itself and the delta told before it is answered (the writer's own docs, and 32
// others: more are told after), and until every open doc is told (no sockets). Then a tick as a person
// sees it, on lists' page (happy-dom) and its server: clicked, sent by the socket, written, told back and drawn
// (todo 84). Then presence and notifications over local sockets (`bun run bench presence`).
import { Database } from "bun:sqlite";

import { catboat } from "catboat";
import { fileTables, folder } from "catboat/files";
import { members } from "catboat/members";

import { lists } from "../../examples/lists/server.ts";
import { median, only } from "../bench/options.ts";
import { browser, enter, leave, part } from "../dom.ts";

const tables = await Bun.file(new URL("../../examples/lists/lists.tables.sql", import.meta.url)).text();
const sql = await Bun.file(new URL("../../examples/lists/lists.sql", import.meta.url)).text();

type Case = {
  name: string;
  /** People, and items on each list. */
  people: number;
  items: number;
  /** Lists each person has made (1, unless said). */
  lists?: number;
  /** One list each, or one list shared with everyone. */
  shared: boolean;
  /** Who has their list open: everyone, the writer alone, or so many people. */
  open: "all" | "one" | number;
  /** Everyone has the members open too. */
  members?: boolean;
};

async function run(c: Case) {
  const db = new Database(":memory:");
  db.run(`pragma foreign_keys = on`);
  fileTables(db);
  db.run(tables);
  members(db, sql, { secret: "bench", root: "foo" });
  db.transaction(() => {
    const member = db.query(
      `insert into member (id, name, inviter) values (?, ?, ?) on conflict do update set name = excluded.name`,
    );
    const link = db.query(
      `insert into catboat_link (token, member) values (encrypt(lower(hex(randomblob(16)))), ?) on conflict do nothing`,
    );
    const list = db.query(`insert into list (id, name, maker) values (?, ?, ?)`);
    const item = db.query(`insert into item (list, text) values (?, ?)`);
    const share = db.query(`insert into share (list, member) values (1, ?)`);
    for (let p = 1; p <= c.people; p++) {
      member.run(p, `p${p}`, p === 1 ? null : 1);
      link.run(p);
      if (c.shared ? p === 1 : true) {
        // a person's first list has their own id; the rest follow everyone's first
        for (let l = 0; l < (c.lists ?? 1); l++) {
          const id = l ? c.people + (p - 1) * (c.lists ?? 1) + l : p;
          list.run(id, `list ${id}`, p);
          for (let i = 0; i < c.items; i++) item.run(id, `item ${i}`);
        }
      } else share.run(p);
    }
  })();
  const s = catboat(db, "bench");
  const docOf = (p: number) => `list/${c.shared ? 1 : p}`;
  const opened = performance.now();
  for (let p = 1; p <= (c.open === "all" ? c.people : c.open === "one" ? 1 : c.open); p++) {
    s.open(p, docOf(p));
    if (c.members) s.open(p, "members");
  }
  const opening = performance.now() - opened;

  // one item of the writer's list, ticked and unticked
  const id = (db.query(`select min(id) id from item where list = 1`).get() as { id: number }).id;
  const times: number[] = [];
  const alls: number[] = [];
  let told = 0;
  const until = performance.now() + 3000;
  for (let n = 0; n < 15 && (n < 3 || performance.now() < until); n++) {
    const t = performance.now();
    told = s.write(1, { doc: docOf(1), kind: "an-item", key: id, fields: { done: n % 2 ? 0 : 1 } }).length;
    times.push(performance.now() - t);
    while (s.behind()) await Bun.sleep(0);
    alls.push(performance.now() - t);
  }
  times.sort((a, b) => a - b);
  alls.sort((a, b) => a - b);
  // how many docs are open, each kept as a hash for each thing it says
  const { docs } = db.query(`select count(*) docs from catboat_heard`).get() as { docs: number };
  db.close();
  return { ...c, docs, told, ms: times[times.length >> 1]!, all: alls[alls.length >> 1]!, opening };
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

// lifelike: much is kept, little of it is open
cases.push({
  name: "20 lists each, 30 people at one of theirs + members",
  people: 100,
  items: 100,
  lists: 20,
  shared: false,
  open: 30,
  members: true,
});
cases.push({
  name: "20 lists each, 30 people at one of theirs + members",
  people: 1000,
  items: 50,
  lists: 20,
  shared: false,
  open: 30,
  members: true,
});

const selected = cases.filter((c) => !only || c.name.includes(only));
if (selected.length) {
  console.log(`| case | people | items | docs open | told | ms a write | ms all told | ms to open all |`);
  console.log(`|---|---:|---:|---:|---:|---:|---:|---:|`);
}
for (const c of selected) {
  const r = await run(c);
  console.log(
    `| ${r.name} | ${r.people} | ${r.items} | ${r.docs} | ${r.told} | ${r.ms.toFixed(r.ms < 10 ? 2 : 0)} | ${r.all.toFixed(r.all < 10 ? 2 : 0)} | ${r.opening.toFixed(0)} |`,
  );
}

/** A tick on a list of so many items, from the click until the page draws it, on the page and its server. */
async function drawn(sizes: number[]) {
  const dir = `${process.env.TMPDIR ?? "/tmp"}/catboat-bench-${process.pid}`;
  const { db, server } = lists(":memory:", 0, "foo", "bench", folder(dir));
  db.transaction(() => {
    sizes.forEach((items, l) => {
      db.run(`insert into list (id, name, maker) values (?, ?, 1)`, [l + 1, `list ${l + 1}`]);
      for (let i = 0; i < items; i++) db.run(`insert into item (list, text) values (?, ?)`, [l + 1, `item ${i}`]);
    });
  })();
  enter(`http://localhost:${server.port}/`);
  const html = await Bun.file(new URL("../../examples/lists/index.html", import.meta.url)).text();
  document.body.innerHTML = html.slice(html.indexOf("<body>") + 6, html.indexOf("<script"));
  browser.link = "foo";
  await import("../../examples/lists/page.ts");
  // what never comes fails, in words, rather than waiting for ever (review 023)
  const so = async (it: () => unknown) => {
    const until = performance.now() + 10_000;
    while (!it()) {
      if (performance.now() > until) throw new Error(`the page never drew it: ${it.toString()}`);
      await Bun.sleep(0);
    }
  };
  const rows = [];
  for (const [l, items] of sizes.entries()) {
    location.hash = `#/list/${l + 1}`;
    await so(() => document.querySelectorAll("#list > an-item").length === items);
    const tick = part(document.querySelector("#list > an-item"), "toggle");
    const times: number[] = [];
    for (let n = 0; n < 15; n++) {
      const want = n % 2 ? "false" : "true";
      const t = performance.now();
      tick.click();
      await so(() => tick.ariaChecked === want);
      times.push(performance.now() - t);
    }
    rows.push({ items, ms: median(times) });
  }
  await leave();
  await server.stop(true);
  return rows;
}

if (!only || "sent and drawn".includes(only)) {
  console.log(`\n| a tick, sent and drawn (one page open) | items | ms a tick |`);
  console.log(`|---|---:|---:|`);
  for (const r of await drawn([10, 100, 1000])) console.log(`| lists' page | ${r.items} | ${r.ms.toFixed(1)} |`);
}

if (!only || only === "presence") await import("../bench/presence.ts");
