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
      if (c === "'" || c === "$")
        yield { kind: "string", value: sql.slice(i + 1, to - 1).replaceAll("''", "'"), from: i, to };
      else if (c !== "-" && c !== "/") yield { kind: "name", value: unquote(sql.slice(i, to)), from: i, to };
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

/** A top-level statement: its first up to eight tokens (words lowercased, quoted names as they are, a string as `""`);
 * the word it begins with, and each statement in a trigger's body; and its text. */
type Statement = { head: string[]; begins: string[]; text: string };

/** Which database's SQL is read: where a quoted word or a comment in it ends (`skip`); whether a trigger has a body of
 * statements (`bodies`); what a start makes again of it (`remade`); and the schema those are in, where it has a name
 * (`home`). */
export type Dialect = { skip: typeof past; bodies: boolean; remade: string[]; home?: string };
const SQLITE: Dialect = { skip: past, bodies: true, remade: ["view", "trigger"], home: "main" };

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
      if (trigger !== "body" && head.length < 8)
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

/** What a `create` or a `drop` that begins so (`head`) names, past `or replace` and `if exists`: its kind, and its name, in
 * the schema it is said to be in. */
function named(head: string[]): { kind: string; name: string; schema?: string } {
  const [kind = "", ...rest] = head.slice(head[1] === "or" ? 3 : 1);
  const said = rest[0] === "if" ? rest.slice(rest.indexOf("exists") + 1) : rest;
  const [first = "", dot, second = ""] = said.map((word) => folded(unquote(word)));
  return dot === "." ? { kind, schema: first, name: second } : { kind, name: first };
}

/** The views and triggers some SQL leaves made, by their names in lower case: each it makes, but one it then drops. */
export function leaves(sql: string[], dialect = SQLITE) {
  const left = new Set<string>();
  for (const { head } of sql.flatMap((text) => statements(text, dialect))) {
    const { kind, name } = named(head);
    if (kind !== "view" && kind !== "trigger") continue;
    if (head[0] === "create") left.add(name);
    if (head[0] === "drop") left.delete(name);
  }
  return left;
}

/** SQL without the views and triggers it makes by these names. */
export const without = (sql: string, names: Set<string>) =>
  statements(sql)
    .filter(({ head }) => !names.has(named(head).name))
    .map(({ text }) => text)
    .join("\n");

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
