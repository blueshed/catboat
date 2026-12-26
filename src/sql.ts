// SQL read as SQLite reads it, as far as catboat needs: past its quoted words and its comments, how each statement
// begins, and top-level statement boundaries (skipping trigger bodies).

/** Decode a quoted SQLite identifier (`"x"`, `` `x` ``, `[x]`) to its unquoted text, or return an unquoted word as is. */
export function unquote(token: string) {
  const c = token[0];
  if (c === "[") return token.slice(1, -1);
  if (c === '"' || c === "`") return token.slice(1, -1).replaceAll(c + c, c);
  return token;
}

/** A name in quotes, as SQL says one of any letters. */
export const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** A name as SQLite tells it from another: its letters A to Z in lower case, and any other (`Ä`) as it is. */
export const folded = (name: string) => name.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());

/** SQL with its comments taken out, and its quoted words kept as they are: so a `'--'` in a string hides nothing after
 * it. One whose quote or comment is never closed is given as it is. */
export function uncommented(sql: string) {
  let out = "";
  try {
    for (let i = 0; i < sql.length;) {
      const to = past(sql, i);
      if (to === i) out += sql[i++];
      else [out, i] = [out + (sql.startsWith("--", i) || sql.startsWith("/*", i) ? " " : sql.slice(i, to)), to];
    }
  } catch {
    return sql;
  }
  return out;
}

/** Where a quoted word or a comment that begins at `i` ends; `i` itself, where neither does. One never closed
 * is refused, as it would take in whatever is run after it. */
export function past(sql: string, i: number) {
  const c = sql[i]!;
  if (c === "[") {
    const at = sql.indexOf("]", i + 1);
    if (at < 0) throw new Error("an identifier `[` is never closed by `]`");
    return at + 1;
  }
  if (c === "'" || c === '"' || c === "`") {
    let pos = i + 1;
    for (;;) {
      const at = sql.indexOf(c, pos);
      if (at < 0) throw new Error(`a quoted token \`${c}\` is never closed`);
      // a quote said twice is one quote inside, and the words go on
      if (sql[at + 1] === c) pos = at + 2;
      else return at + 1;
    }
  }
  if (sql.startsWith("--", i)) {
    const at = sql.indexOf("\n", i + 2);
    return at < 0 ? sql.length : at + 1;
  }
  // the star that opens a comment doesn't close it
  if (sql.startsWith("/*", i)) {
    const at = sql.indexOf("*/", i + 2);
    if (at < 0) throw new Error("a comment `/*` is never closed by `*/`");
    return at + 2;
  }
  return i;
}

/** A piece of SQL: a word (lowercased), a name in quotes (without them), what a string says, a number, or any other
 * mark; and where it stands. */
export type Token = { kind: "word" | "name" | "string" | "number" | "mark"; value: string; from: number; to: number };

/** A word as SQLite reads one (it may hold a dollar sign, not begin with it), or a number. */
const WORD = /([A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*)|\d+(?:\.\d+)?/y;

/** A space, to SQLite: any other that Unicode has (`U+00A0`) is a letter of a name. */
const SPACE = /[ \t\n\v\f\r\ufeff]/;

/** What SQL is made of, its spaces and comments apart. */
export function* tokens(sql: string, skip = past): Generator<Token> {
  for (let i = 0, to: number; i < sql.length; i = to) {
    const c = sql[i]!;
    to = skip(sql, i);
    if (to > i) {
      if (c === "'") yield { kind: "string", value: sql.slice(i + 1, to - 1).replaceAll("''", "'"), from: i, to };
      else if (c === "$") {
        const tag = sql.indexOf("$", i + 1) + 1 - i;
        yield { kind: "string", value: sql.slice(i + tag, to - tag), from: i, to };
      } else if (c !== "-" && c !== "/") yield { kind: "name", value: unquote(sql.slice(i, to)), from: i, to };
      continue;
    }
    to = i + 1;
    if (SPACE.test(c)) continue;
    WORD.lastIndex = i;
    const [text, word] = WORD.exec(sql) ?? [c];
    to = i + text.length;
    yield word
      ? { kind: "word", value: folded(word), from: i, to }
      : { kind: /\d/.test(c) ? "number" : "mark", value: text, from: i, to };
  }
}

const SELECT_END = new Set(["from", "where", "group", "having", "union", "except", "intersect", "order", "limit"]);

/** What each outermost `select` of a view says in its column `at` (the first is 0), as the tokens it is written in. */
export function* columns(sql: string, at: number): Generator<Token[]> {
  let depth = 0;
  // which column is being read; none, outside a select's columns
  let column: number | undefined;
  let said: Token[] = [];
  for (const t of tokens(sql)) {
    const mark = t.kind === "mark" ? t.value : "";
    if (mark === "(") depth++;
    else if (mark === ")") depth--;
    const word = depth === 0 && t.kind === "word" ? t.value : "";
    if (word === "select") [column, said] = [0, []];
    else if (column === undefined) continue;
    else if (depth === 0 && (mark === ";" || SELECT_END.has(word))) {
      yield said;
      column = undefined;
    } else if (depth === 0 && mark === ",") column++;
    else if (column === at) said.push(t);
  }
  if (column !== undefined) yield said;
}

/** A top-level statement: its first up to ten tokens (words lowercased, quoted names as they are, a string as `""`);
 * the word it begins with, and each statement in a trigger's body; and its text. */
type Statement = { head: string[]; begins: string[]; text: string };

/** Which database's SQL is read: where a quoted word or a comment in it ends (`skip`); whether a trigger has a body of
 * statements (`bodies`); what a start makes again of it (`remade`); the schema those are in, where it has a name
 * (`home`); and whether quoted identifiers fold case (`foldQuoted`: SQLite does, PostgreSQL doesn't). */
export type Dialect = { skip: typeof past; bodies: boolean; remade: string[]; home?: string; foldQuoted?: boolean };
const SQLITE: Dialect = { skip: past, bodies: true, remade: ["view", "trigger"], home: "main", foldQuoted: true };

/** Split SQL into its statements, a trigger with its body as one (the `end` that closes it begins none). A quote,
 * bracket or `/*` comment left open is refused: SQLite reads it to the end, with whatever is put after it. */
export function statements(sql: string, { skip, bodies } = SQLITE): Statement[] {
  const out: Statement[] = [];
  let head: string[] = [];
  let begins: string[] = [];
  let start = 0;
  let fresh = true;
  let trigger: "none" | "head" | "body" = "none";
  const flush = (end: number) => {
    if (head.length) out.push({ head, begins, text: sql.slice(start, end).trim() });
    head = [];
    begins = [];
    start = end;
  };
  for (const { kind, value, from, to } of tokens(sql, skip)) {
    if (kind === "mark" && value === ";") {
      if (trigger !== "body") {
        trigger = "none";
        flush(to);
      }
      fresh = true;
      continue;
    }
    const word = kind === "word" ? value : "";
    if (trigger === "body" && fresh && word === "end") trigger = "none";
    else {
      if (fresh && word) begins.push(word);
      if (trigger !== "body" && head.length < 10)
        head.push(kind === "name" ? sql.slice(from, to) : kind === "string" ? "" : value);
      if (trigger === "head" && word === "begin") trigger = "body";
      else if (bodies && trigger === "none" && /^create( temp| temporary)? trigger$/.test(head.join(" ")))
        trigger = "head";
    }
    fresh = false;
  }
  flush(sql.length);
  return out;
}

/** Normalize an identifier token as its dialect does: unquoted words are folded, quoted names only where `foldQuoted`. */
const ident = (word: string, foldQuoted = true) => {
  const quoted = word[0] === '"' || word[0] === "`" || word[0] === "[";
  const raw = unquote(word);
  return !quoted || foldQuoted ? folded(raw) : raw;
};

/** What a `create`, a `drop` or an `alter` that begins so (`head`) names, past `or replace` and `if exists`: its kind, and
 * its name, in the schema it is said to be in. PostgreSQL's constraint trigger and recursive view are a trigger and a view. */
function named(head: string[], foldQuoted = true): { kind: string; name: string; schema?: string } {
  const at = head[1] === "or" ? 3 : 1;
  const [kind = "", ...rest] = head.slice(["constraint", "recursive"].includes(head[at]!) ? at + 1 : at);
  const said = rest[0] === "if" ? rest.slice(rest.indexOf("exists") + 1) : rest;
  const [first = "", dot, second = ""] = said.map((word) => ident(word, foldQuoted));
  return dot === "." ? { kind, schema: first, name: second } : { kind, name: first };
}

/** The views that some SQL leaves made, as its dialect names them: each it makes or renames to, but one it drops or renames
 * away. Handles multi-view `drop view a, b` and `alter view a rename to b`. */
export function viewsLeft(sql: string[], dialect = SQLITE) {
  const foldQuoted = dialect.foldQuoted ?? true;
  const left = new Set<string>();
  for (const { head, text } of sql.flatMap((part) => statements(part, dialect))) {
    const { kind, name } = named(head, foldQuoted);
    if (kind !== "view") continue;
    if (head[0] === "create") left.add(name);
    else if (head[0] === "drop") {
      // walk the full statement past `drop view [if exists]` so comma-separated views are all dropped
      const all = [...tokens(text, dialect.skip)];
      let i = all.findIndex((t) => t.kind === "word" && t.value === "view") + 1;
      if (all[i]?.kind === "word" && all[i]!.value === "if") i += 2;
      while (i < all.length) {
        const cur = all[i]!;
        if (cur.kind === "word" && (cur.value === "cascade" || cur.value === "restrict")) break;
        if (cur.kind === "mark" && (cur.value === "," || cur.value === ";")) {
          i++;
          continue;
        }
        const raw = (t: Token) => (t.kind === "name" && !foldQuoted ? t.value : folded(t.value));
        if (all[i + 1]?.kind === "mark" && all[i + 1]!.value === "." && all[i + 2]) {
          left.delete(raw(all[i + 2]!));
          i += 3;
        } else {
          left.delete(raw(cur));
          i++;
        }
      }
    } else if (head[0] === "alter") {
      const to = head.indexOf("rename");
      if (to > 0 && head[to + 1] === "to" && head[to + 2]) {
        left.delete(name);
        left.add(ident(head[to + 2]!, foldQuoted));
      }
    }
  }
  return left;
}

/** What a statement that begins so (`head`) does that a start doesn't do again, in a few words; or nothing, where it makes
 * or drops what a start does. One in another schema isn't that: a temporary view isn't dropped before it is made again. */
export function unmade(head: string[], { remade, home }: Dialect = SQLITE) {
  const [verb, next = ""] = head;
  if (verb !== "create" && verb !== "drop" && verb !== "alter") return verb || "that statement";
  const { kind, schema } = named(head);
  if (verb === "alter" || !remade.includes(kind))
    return head
      .slice(0, ["temp", "temporary", "unique", "virtual", "or"].includes(next) ? 3 : 2)
      .filter(Boolean)
      .join(" ");
  return !schema || schema === home ? undefined : `${verb} ${kind} ${schema}.…`;
}

/** SQL run at every start, as it is given: refused where it does anything but make and drop views and triggers (on
 * PostgreSQL, functions too), which would be done again each time. What is wrong within them is the database's to say. */
export function remade(sql: string, label?: string, dialect = SQLITE) {
  for (const { head } of statements(sql, dialect)) {
    const what = unmade(head, dialect);
    if (what === undefined) continue;
    const kinds = new Intl.ListFormat("en-GB").format(dialect.remade.map((kind) => `${kind}s`));
    throw new Error(
      `${label ? `${label}: ` : ""}only ${kinds} run at every start, not \`${what}\`: put tables, indexes and seeds in a run-once migration`,
    );
  }
  return sql;
}
