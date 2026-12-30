// Works out, from the SQL of a doc's view alone, what each part of it reads. A view that is a `union all` of several selects is
// split at each one, so that a write asks again only for the parts that read what it changed. A view that can't safely be split is
// one part.
import type { Database } from "bun:sqlite";

import type { DocViewPart } from "../core/store.ts";
import { foldCase, quote, skipQuoted, type Token, tokens } from "./sql.ts";

const COLUMNS = "who, doc, kind, key, fields";

/** A part of a view, and the query that asks for it alone. */
export type Part = DocViewPart & { sql: string };

/** Split a view's query at each `union all` that isn't inside brackets. Where that would change what it says, the answer is the
 * whole query as one part, and why. `skip` finds where quoted words and comments end. */
export function splitUnion(sql: string, skip = skipQuoted): { parts: string[]; why?: string } {
  const { query, words } = topWords(sql, skip);
  const whole = (why: string) => ({ parts: [query], why });
  const parts: string[] = [];
  let from = 0;
  for (const [i, { word, at }] of words.entries()) {
    if (word === "with" && i === 0) return whole("it starts with a `with`");
    if (word === "intersect" || word === "except") return whole(`it says \`${word}\``);
    if (word === "union") {
      const next = words[i + 1];
      if (next?.word !== "all") return whole("it says `union`, not `union all`");
      parts.push(query.slice(from, at));
      from = next.at + "all".length;
    }
    if (/^(?:order|limit|offset|fetch|for)$/.test(word) && parts.length) return whole(`its last part says \`${word}\``);
  }
  return { parts: [...parts, query.slice(from)] };
}

/** A view's query, which is what follows its `as`, and the words in it that aren't inside brackets, each with its place. */
function topWords(sql: string, skip: typeof skipQuoted) {
  const words: { word: string; at: number }[] = [];
  let depth = 0;
  let start: number | undefined;
  for (const { kind, value, from, to } of tokens(sql, skip)) {
    if (kind === "mark" && value === "(") depth++;
    if (kind === "mark" && value === ")") depth--;
    if (kind !== "word" || depth) continue;
    if (start !== undefined) words.push({ word: value, at: from - start });
    else if (value === "as") start = to;
  }
  return { query: sql.slice(start ?? 0), words };
}

/** The query for each part of a view, and whether the view says each thing's place (its sixth column, `sort`). Null, if there is
 * no such view. */
export function partQueries(db: Database, view: string): { queries: string[]; sort: boolean } | null {
  const made = db
    .query<{ sql: string }, [string]>(`select sql from main.sqlite_master where type = 'view' and name = ?`)
    .get(view);
  if (!made) return null;
  const sort = !!db.query(`select 1 from pragma_table_info(?) where name = 'sort'`).get(view);
  const columns = sort ? `${COLUMNS}, sort` : COLUMNS;
  const { parts } = splitUnion(made.sql);
  // a part has its first select's column names only if it is the first, so each is given them
  const named = (part: string) =>
    `select * from (with catboat_part (${columns}) as (${part}) select * from catboat_part)`;
  const queries = parts.length > 1 ? parts.map(named) : [`select ${columns} from main.${quote(view)}`];
  return { queries, sort };
}

/** The tables that a query reads, by itself or through the views it names, and whether any of that reads the clock. The tables
 * are null if one of them has no trigger to note a write to it. `watched` has those that do. */
export function tablesRead(db: Database, sql: string, watched: ReadonlySet<string>) {
  const all = db
    .query<{ name: string; type: string; sql: string }, []>(
      `select name, type, sql from main.sqlite_master where type in ('table', 'view')`,
    )
    .all();
  const unread = new Map(all.map((it) => [foldCase(it.name), it]));
  const tables = new Set<string>();
  const words: Token[] = [];

  function read(query: string) {
    // For each open bracket, whether a table may be named here: it may after `from` or `in`, up to the word that ends that. A
    // table's name anywhere else is a column's, say.
    const mayName = [false];
    for (const token of tokens(query)) {
      words.push(token);
      const word = token.kind === "word" || token.kind === "mark" ? token.value : "";
      if (word === "(") mayName.push(mayName.at(-1)!);
      else if (word === ")") mayName.pop();
      else if (/^(from|in)$/.test(word)) mayName[mayName.length - 1] = true;
      else if (/^(select|where|group|having|order|limit)$/.test(word)) mayName[mayName.length - 1] = false;
      else if (mayName.at(-1)) {
        const name = foldCase(token.value);
        const found = unread.get(name);
        unread.delete(name);
        if (found?.type === "table") tables.add(found.name);
        else if (found) read(found.sql);
      }
    }
  }
  read(sql);
  const isWatched = [...tables].every((name) => watched.has(name));
  return { reads: isWatched ? tables : null, clock: readsClock(words) };
}

/** The functions that read the clock if they are given no time, or a time of `now` or `subsec`. */
const DATE_FUNCTION = /^(current_(date|time|timestamp)|date|time|datetime|julianday|unixepoch|strftime|timediff)$/i;

/** Whether a query reads the clock. `now` counts wherever it is in the query, as a time may be passed on from another part of it. A
 * `now` that is put together as the query runs (`'no' || 'w'`) isn't seen. */
function readsClock(words: Token[]) {
  const saysNow = words.some(({ value }) => /^now$/i.test(value));
  return words.some(({ kind, value }, i) => {
    const next = words[i + 1];
    const isCall = next?.kind === "mark" && next.value === "(";
    if (!isCall) return kind === "word" && /^current_(date|time|timestamp)$/.test(value);
    if (!DATE_FUNCTION.test(value)) return false;
    if (saysNow) return true;
    const [first = [], second = []] = argumentsIn(words.slice(i + 2));
    const isFormat = /^strftime$/i.test(value);
    const isDifference = /^timediff$/i.test(value);
    const times = isFormat ? [second] : isDifference ? [first, second] : [first];
    return times.some((time) => !time.length || time.some((word) => /^subsec(ond)?$/i.test(word.value)));
  });
}

/** What a function is given, each argument as its own words. `words` begin just after the function's bracket opens. */
function argumentsIn(words: Token[]) {
  const all: Token[][] = [[]];
  let depth = 0;
  for (const word of words) {
    const mark = word.kind === "mark" ? word.value : "";
    if (mark === ")" && !depth) break;
    if (mark === "," && !depth) all.push([]);
    else all.at(-1)!.push(word);
    if (mark === "(") depth++;
    if (mark === ")") depth--;
  }
  return all;
}
