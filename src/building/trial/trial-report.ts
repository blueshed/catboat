// What a trial says of an assembly, in words, on either database: for the person who approves it, and for whoever wrote it.
import { columns } from "../../store/sqlite/sql.ts";

/** `words` is what the trial says, and is kept in the assembly's row with `fails`. Where only files were checked, and they are sound, it
 * is what wasn't tried of them, for PostgreSQL's trial to put in its own. */
export type Outcome = { words: string; fails: 0 | 1 };

/** How every failure begins. */
export const FAILS = "It fails on a copy of the store: ";
export const failed = (why: string): Outcome => ({ words: FAILS + why, fails: 1 });

/** What a store has that a trial compares, before the assembly and after it: how many rows each table has, the SQL of each
 * doc's view, and the keys of the `instructions` doc. */
export type Contents = { rows: Map<string, number>; views: Map<string, string>; instructions: string[] };

/** The docs' views that an assembly made or changed. */
export const changedViews = (before: Contents, after: Contents) =>
  new Set([...after.views.keys()].filter((name) => after.views.get(name) !== before.views.get(name)));

/** What an assembly that ran did, in two lines. The first is for the person who approves it: what became of the rows and the
 * instructions. The second is for whoever wrote it: what wasn't tried (`untried`), and how the docs it changes are read
 * (`reading`). */
export function passed(before: Contents, after: Contents, untried: string, reading: string): Outcome {
  const had = [...before.rows];
  const change = ([table, count]: [string, number]) => `${table} ${count} → ${after.rows.get(table) ?? "gone"}`;
  const lost = had.filter(([table, count]) => (after.rows.get(table) ?? 0) < count).map(change);
  const grown = had.filter(([table, count]) => after.rows.get(table)! > count).map(change);
  const made = [...after.rows.keys()].filter((table) => !before.rows.has(table));
  const unsaid = unsaidInstructions(before, after);
  const forApprover = [
    "It runs on a copy of the store, and a start after it.",
    lost.length ? `Rows are lost: ${lost.join(", ")}.` : "No table has fewer rows.",
    made.length ? `New tables: ${made.join(", ")}.` : "",
    grown.length ? `Rows added: ${grown.join(", ")}.` : "",
    unsaid.length ? `instructions no longer says: ${unsaid.join(", ")}.` : "",
  ];
  const forWriter = [
    "This tried neither its page nor what each member may write: Preview is where both are.",
    untried,
    reading,
  ];
  return { words: [forApprover, forWriter].map((line) => line.filter(Boolean).join(" ")).join("\n"), fails: 0 };
}

/** The keys that `instructions` no longer has. Only one written in the view's SQL is named, as one worked out from a row may
 * hold what the row does. The others are counted. */
function unsaidInstructions(before: Contents, after: Contents) {
  const gone = before.instructions.filter((key) => !after.instructions.includes(key));
  const written = keysWrittenIn(before.views.get("doc_instructions"));
  const named = gone.filter((key) => written.has(key));
  return named.length < gone.length ? [...named, `${gone.length - named.length} other`] : named;
}

/** A string or a number alone in a column, but for a type after it, as PostgreSQL writes one, and the column's name. */
const LITERAL =
  /^(?:'((?:[^']|'')*)'|(\d+(?:\.\d+)?))(?:::[a-z_][\w ]*?)?(?:\s+(?:as\s+)?(?:[a-z_]\w*|"[^"]*"|`[^`]*`|\[[^\]]*\]))?$/i;
/** Where `key` is among a doc's columns: who, doc, kind, key. */
const KEY_COLUMN = 3;

function keysWrittenIn(viewSql = "") {
  const keys = new Set<string>();
  for (const key of columns(viewSql, KEY_COLUMN)) {
    const [, words, number] = LITERAL.exec(viewSql.slice(key[0]?.from, key.at(-1)?.to)) ?? [];
    if (words !== undefined) keys.add(words.replaceAll("''", "'"));
    if (number !== undefined) keys.add(number);
  }
  return keys;
}
