// Asks a doc's view for what it says. (`docs/spec.md`, runtime 2.) After a write, many people's docs may have to be asked again of
// one view. They can be asked one at a time or all together, and which is quicker depends on the view, sometimes by a thousand
// times. So each way is timed, and the quickest is used.
import type { Database } from "bun:sqlite";

import { both, docKey, type Texts, viewOf, type Who } from "../core/store.ts";
import type { Part } from "./view-parts.ts";

type AskedDoc = { who: Who; doc: string };

/** With fewer docs than this, they are asked one at a time and no way is timed. */
const FEW = 3;

/** The two ways to ask for all the docs together: join the view to a table of those wanted, or do the same but find the people
 * first, which lets SQLite use an index. For 1,000 people in one chat room, 67 ms joined and 303 by who; for 30 lists of 1,000
 * things, 80 ms joined and 22 by who (`bun tests/bench/run.ts`).
 *
 * A who is in that table both as a number and as text (`both`), and must match a row of its own type, or a view whose who is a
 * number would find each row twice. */
const WANTED = `a.who = d.who and typeof(a.who) = typeof(d.who) and a.doc = d.doc`;
const TOGETHER = {
  joined: `join catboat_asking a on ${WANTED} group by d.who, d.doc`,
  "by who": `join catboat_asking a on ${WANTED} where d.who in (select who from catboat_asking) group by d.who, d.doc`,
};
const WAYS_TOGETHER = Object.keys(TOGETHER) as (keyof typeof TOGETHER)[];
type Way = "alone" | keyof typeof TOGETHER;

/** How long each way has taken for each doc, in ms, for each set of parts asked. The key is a view's own list of parts, so a view
 * that is made again is timed again. */
type Costs = Partial<Record<Way, number>>;
const costsOf = new WeakMap<Part[], Map<string, Costs>>();

/** Ask some parts of a view (`which`) for some docs. */
export function askParts(db: Database, view: string, parts: Part[], which: number[], docs: AskedDoc[]): Texts {
  if (!which.length) return new Map();
  const costs = costsFor(parts, which);
  const way = docs.length < FEW ? "alone" : quickest(costs);
  const question = (rows: string) => questionFor(view, parts, which, rows);

  const began = performance.now();
  const texts = way === "alone" ? askAlone(db, question, docs) : askTogether(db, question(TOGETHER[way]), docs);
  const ms = (performance.now() - began) / docs.length;
  const before = costs[way];
  costs[way] = before === undefined ? ms : (before * 2 + ms) / 3;
  return texts;
}

function costsFor(parts: Part[], which: number[]): Costs {
  const byParts = costsOf.get(parts) ?? new Map<string, Costs>();
  costsOf.set(parts, byParts);
  const costs = byParts.get(which.join()) ?? {};
  byParts.set(which.join(), costs);
  return costs;
}

/** Each way of asking together is tried once, and after that the quickest of all. */
function quickest(costs: Costs): Way {
  const untried = WAYS_TOGETHER.find((way) => costs[way] === undefined);
  return untried ?? (Object.keys(costs) as Way[]).reduce((a, b) => (costs[b]! < costs[a]! ? b : a));
}

type Row = { part: number; who: Who; doc: string; things: string };

/** The SQL that asks these parts, each doc's things as one JSON text. It begins with the view's name, so that a log of what SQLite
 * is asked can be read. */
function questionFor(view: string, parts: Part[], which: number[], rows: string) {
  const ofPart = (i: number) => {
    const { sql, sort } = parts[i]!;
    const thing = `json_array(d.kind, d.key, json_quote('' || json(d.fields))${sort ? ", d.sort" : ""})`;
    return `select ${i} part, d.who, d.doc, json_group_array(${thing}) things from (${sql}) d ${rows}`;
  };
  return `/* ${view} */ ${which.map(ofPart).join(" union all ")}`;
}

function askAlone(db: Database, question: (rows: string) => string, docs: AskedDoc[]): Texts {
  const ask = db.query<Row, [Who, string, string]>(question(`where d.who in (?1, ?2) and d.doc = ?3`));
  return new Map(
    docs.map(({ who, doc }) => {
      const rows = ask.all(...both(who), doc);
      return [docKey(who, doc), new Map(rows.map((row) => [row.part, row.things]))];
    }),
  );
}

function askTogether(db: Database, question: string, docs: AskedDoc[]): Texts {
  db.run(`create temp table if not exists catboat_asking (who, doc, primary key (who, doc)) without rowid`);
  db.run(`delete from catboat_asking`);
  const want = db.query(`insert or ignore into catboat_asking values (?, ?)`);
  for (const { who, doc } of docs) for (const w of both(who)) want.run(w, doc);
  const texts: Texts = new Map();
  for (const { who, doc, part, things } of db.query<Row, []>(question).all()) {
    const key = docKey(who, doc);
    texts.set(key, (texts.get(key) ?? new Map<number, string>()).set(part, things));
  }
  return texts;
}

// Finds the view that a doc is read and written through.

export const DOC_VIEW = /^doc_[a-z][a-z0-9_]*$/;

/** The name of a doc's view, or null if the store has no such view. */
export function viewIn(db: Database, doc: string) {
  const view = viewOf(doc);
  if (!DOC_VIEW.test(view)) return null;
  return db.query(`select 1 from sqlite_master where type = 'view' and name = ?`).get(view) ? view : null;
}

/** Whether the store has a table or a view of this name, even one that can't be read. */
export const isThere = (db: Database, name: string) =>
  db.query(`select 1 from sqlite_master where type in ('table', 'view') and name = ?`).get(name) != null;
