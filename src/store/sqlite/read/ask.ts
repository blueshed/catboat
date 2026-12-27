// The query on SQLite (docs/spec.md, runtime 2): the parts of a doc's view, asked for each open doc alone or for many at
// once.
import type { Database } from "bun:sqlite";

import { docKey } from "../../../runtime/tell/open-doc.ts";
import { both, type Who } from "../../store.ts";
import type { Part } from "./view-parts.ts";

/** How many open docs of one view are asked one by one. Each then names its who and doc, which SQLite can search by. */
const FEW = 3;
/** Two ways to ask for many docs at once: the view joined to those wanted, or the same with who narrowed first, which
 * may use an index. Which is quicker depends on the view (`bun tests/bench/run.ts`, 1,000 people: a chat room, 67 ms
 * joined and 303 by who; 30 lists of 1,000 each, 80 joined and 22 by who). A who is wanted as a number and as words
 * (`both`), and matches only its own type: else a view whose who is a number would find each row twice. */
const WANTED = `a.who = d.who and typeof(a.who) = typeof(d.who) and a.doc = d.doc`;
const TOGETHER = {
  joined: `join catboat_asking a on ${WANTED} group by d.who, d.doc`,
  "by who": `join catboat_asking a on ${WANTED} where d.who in (select who from catboat_asking) group by d.who, d.doc`,
};
type Way = "alone" | keyof typeof TOGETHER;
/** What asking has cost a doc each way, in ms, the latest counting most; by the parts asked. Each way together is tried
 * once, then the quickest is taken: one list shared by a thousand people is far quicker together (19 ms, and 42 s
 * alone), and a hundred lists of a thousand things each are quicker alone. Kept by a view's parts as they are, so a view
 * made again is measured again. */
const costs = new WeakMap<object, Map<string, Partial<Record<Way, number>>>>();

/** Some parts of a view for some open docs (`StoreHooks.ask`): each doc alone, or all of them at once. */
export function askParts(
  db: Database,
  view: string,
  parts: Part[],
  which: number[],
  docs: { who: Who; doc: string }[],
) {
  const found = new Map<string, Map<number, string>>();
  if (!which.length) return found;
  type Row = { part: number; who: Who; doc: string; things: string };
  // each question names its view first, for whoever reads what SQLite is asked
  const question = (rows: string) =>
    which
      .map((i, n) => {
        const { sql, sort } = parts[i]!;
        return `${n ? "" : `/* ${view} */ `}select ${i} part, d.who, d.doc,
          json_group_array(json_array(d.kind, d.key, json_quote('' || json(d.fields))${sort ? ", d.sort" : ""})) things
          from (${sql}) d ${rows}`;
      })
      .join(" union all ");
  const byParts = costs.get(parts) ?? costs.set(parts, new Map()).get(parts)!;
  const cost = byParts.get(which.join()) ?? byParts.set(which.join(), {}).get(which.join())!;
  const ways = Object.keys(TOGETHER) as (keyof typeof TOGETHER)[];
  const way: Way =
    docs.length < FEW
      ? "alone"
      : (ways.find((w) => cost[w] == null) ??
        (Object.keys(cost) as Way[]).reduce((a, b) => (cost[b]! < cost[a]! ? b : a)));
  const began = performance.now();
  if (way === "alone") {
    const alone = db.query<Row, [Who, string, string]>(question(`where d.who in (?1, ?2) and d.doc = ?3`));
    for (const { who, doc } of docs)
      found.set(docKey(who, doc), new Map(alone.all(...both(who), doc).map((r) => [r.part, r.things])));
  } else {
    db.run(`create temp table if not exists catboat_asking (who, doc, primary key (who, doc)) without rowid`);
    db.run(`delete from catboat_asking`);
    const want = db.query(`insert or ignore into catboat_asking values (?, ?)`);
    for (const { who, doc } of docs) for (const w of both(who)) want.run(w, doc);
    for (const r of db.query<Row, []>(question(TOGETHER[way])).all()) {
      const key = docKey(r.who, r.doc);
      (found.get(key) ?? found.set(key, new Map()).get(key)!).set(r.part, r.things);
    }
  }
  const ms = (performance.now() - began) / docs.length;
  cost[way] = cost[way] == null ? ms : (cost[way] * 2 + ms) / 3;
  return found;
}
