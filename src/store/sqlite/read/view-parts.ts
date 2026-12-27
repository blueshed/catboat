// What a doc's view reads, from its SQL alone: its parts, one for each query of its `union all` where it is cut there safely,
// else the view whole; the tables each part reads; and whether it reads the clock.
import type { Database } from "bun:sqlite";

import { folded, past, quote, type Token, tokens } from "../sql.ts";

const COLUMNS = "who, doc, kind, key, fields";

/** A part of a doc's view: its query, giving who, doc, kind, key and fields (and sort, where the view says each
 * thing's place); the tables it reads (null: it may read what no trigger notes); and whether it reads the clock. */
export type Part = { sql: string; reads: Set<string> | null; clock: boolean; sort: boolean };

/** A view's query after its `as`, cut at each top-level `union all`: one piece, and why, where that isn't safe (a
 * `with` before it, a plain `union`, `intersect` or `except`, or an `order by` or `limit` after its last part). `skip`
 * finds its quoted words and comments. */
export function cut(sql: string, skip = past): { parts: string[]; why?: string } {
  const words: { word: string; at: number }[] = [];
  let depth = 0;
  let body = -1;
  for (const { kind, value, from, to } of tokens(sql, skip)) {
    if (kind === "mark") depth += value === "(" ? 1 : value === ")" ? -1 : 0;
    if (kind !== "word" || depth) continue;
    if (body >= 0) words.push({ word: value, at: from });
    else if (value === "as") body = to;
  }
  const text = sql.slice(body);
  const cuts: [number, number][] = [];
  for (let w = 0; w < words.length; w++) {
    const { word, at } = words[w]!;
    if (word === "with" && w === 0) return { parts: [text], why: "it starts with a `with`" };
    if (word === "intersect" || word === "except") return { parts: [text], why: `it says \`${word}\`` };
    if (word === "union") {
      const all = words[w + 1];
      if (all?.word !== "all") return { parts: [text], why: "it says `union`, not `union all`" };
      cuts.push([at - body, all.at + 3 - body]);
    }
    if (/^(?:order|limit|offset|fetch|for)$/.test(word) && cuts.length)
      return { parts: [text], why: `its last part says \`${word}\`` };
  }
  const parts: string[] = [];
  let from = 0;
  for (const [at, end] of cuts) {
    parts.push(text.slice(from, at));
    from = end;
  }
  parts.push(text.slice(from));
  return { parts };
}
/** A doc view's per-part queries (cut at top-level `union all`) and whether it exposes a sixth `sort` column.
 * Returns `null` if no view of that name exists.  */
export function partQueries(db: Database, view: string): { queries: string[]; sort: boolean } | null {
  const made = db
    .query<{ sql: string }, [string]>(`select sql from main.sqlite_master where type = 'view' and name = ?`)
    .get(view);
  if (!made) return null;
  // a view may say each thing's place, its sixth column
  const sort = !!db.query(`select 1 from pragma_table_info(?) where name = 'sort'`).get(view);
  const columns = sort ? `${COLUMNS}, sort` : COLUMNS;
  const said = cut(made.sql).parts;
  const queries =
    said.length > 1
      ? said.map((p) => `select * from (with catboat_part (${columns}) as (${p}) select * from catboat_part)`)
      : [`select ${columns} from main.${quote(view)}`];
  return { queries, sort };
}

/** The tables one query reads: each its SQL names where a table may stand, and each that a view named there reads. Null,
 * one of them is a table no trigger notes (`noted` has those that are). And whether it, or a view it reads, reads the clock. */
export function readsOf(db: Database, sql: string, noted: ReadonlySet<string>) {
  const store = new Map(
    db
      .query<{ name: string; type: string; sql: string }, []>(
        `select name, type, sql from main.sqlite_master where type in ('table', 'view')`,
      )
      .all()
      .map((it) => [folded(it.name), it]),
  );
  const found = new Set<string>();
  const words: Token[] = [];
  const walk = (text: string) => {
    // whether a table may stand here: from a `from` or an `in` to the word that ends it, in each bracket open
    let may = [false];
    for (const token of tokens(text)) {
      words.push(token);
      const { kind, value } = token;
      const said = kind === "word" || kind === "mark" ? value : "";
      if (said === "(") may.push(may.at(-1)!);
      else if (said === ")") may.pop();
      else if (/^(from|in)$/.test(said)) may = may.with(-1, true);
      else if (/^(select|where|group|having|order|limit)$/.test(said)) may = may.with(-1, false);
      else if (may.at(-1)) {
        const it = store.get(folded(value));
        // each is looked up once
        store.delete(folded(value));
        if (it?.type === "table") found.add(it.name);
        else if (it) walk(it.sql);
      }
    }
  };
  walk(sql);
  return { reads: [...found].every((name) => noted.has(name)) ? found : null, clock: clocked(words) };
}

/** The functions that read the clock where they are given no time, or a time that is `now` or `subsec`. */
const DATES = /^(current_(date|time|timestamp)|date|time|datetime|julianday|unixepoch|strftime|timediff)$/i;

/** Whether a query (its `words`) reads the clock: by `current_time`, `current_date` or `current_timestamp`, or by one of
 * `DATES`. `now` is looked for anywhere in the query, as a time may come from a part of it. One put together as it runs
 * (`'no' || 'w'`) isn't seen. */
function clocked(words: Token[]) {
  const now = words.some(({ value }) => /^now$/i.test(value));
  return words.some(({ kind, value }, i) => {
    const next = words[i + 1];
    if (next?.kind !== "mark" || next.value !== "(")
      return kind === "word" && /^current_(date|time|timestamp)$/.test(value);
    if (!DATES.test(value)) return false;
    const [first = [], second = []] = given(words.slice(i + 2));
    // `strftime` is given a format, then a time; `timediff`, two times; any other, a time
    const times = /^strftime$/i.test(value) ? [second] : /^timediff$/i.test(value) ? [first, second] : [first];
    return now || times.some((time) => !time.length || time.some((said) => /^subsec(ond)?$/i.test(said.value)));
  });
}

/** What a function is given, from the words after its bracket opens: each thing's own words, to where the bracket closes. */
function given(words: Token[]) {
  const things: Token[][] = [[]];
  let depth = 0;
  for (const word of words) {
    const mark = word.kind === "mark" ? word.value : "";
    if (mark === ")" && !depth) break;
    if (mark === "," && !depth) things.push([]);
    else things.at(-1)!.push(word);
    depth += mark === "(" ? 1 : mark === ")" ? -1 : 0;
  }
  return things;
}
