// Reads SQL as text, as far as catboat needs to: its words, its statements, which views it makes, and what it does that a start
// wouldn't do again. PostgreSQL's SQL is read by the same code, with a `Dialect` of its own (`src/store/postgres/sql.ts`).

/** A name as SQL says it, in quotes. */
export const quote = (name: string) => `"${name.replaceAll('"', '""')}"`;

/** A name without its quotes: `"x"`, `` `x` `` or `[x]`. One with none is as it is. */
export function unquote(name: string) {
  const mark = name[0];
  if (mark === "[") return name.slice(1, -1);
  if (mark === '"' || mark === "`") return name.slice(1, -1).replaceAll(mark + mark, mark);
  return name;
}

/** A name as SQLite compares it: A to Z are the same as a to z, but `Ä` is not `ä`. */
export const foldCase = (name: string) => name.replace(/[A-Z]+/g, (letters) => letters.toLowerCase());

/** Where the quoted words, or the comment, that begin at `i` end; or `i`, if neither begins there. One that is never closed is
 * refused, as SQLite would read on through whatever is run after it. */
export function skipQuoted(sql: string, i: number) {
  const c = sql[i]!;
  if (c === "[") {
    const end = sql.indexOf("]", i + 1);
    if (end < 0) throw new Error("an identifier `[` is never closed by `]`");
    return end + 1;
  }
  if (c === "'" || c === '"' || c === "`") {
    let from = i + 1;
    for (;;) {
      const end = sql.indexOf(c, from);
      if (end < 0) throw new Error(`a quoted token \`${c}\` is never closed`);
      // two together are one inside the quotes
      if (sql[end + 1] !== c) return end + 1;
      from = end + 2;
    }
  }
  if (sql.startsWith("--", i)) {
    const end = sql.indexOf("\n", i + 2);
    return end < 0 ? sql.length : end + 1;
  }
  if (sql.startsWith("/*", i)) {
    const end = sql.indexOf("*/", i + 2);
    if (end < 0) throw new Error("a comment `/*` is never closed by `*/`");
    return end + 2;
  }
  return i;
}

/** SQL with its comments taken out. If one, or a quote, is never closed, the SQL is given back as it was. */
export function uncommented(sql: string) {
  let out = "";
  try {
    for (let i = 0; i < sql.length;) {
      const end = skipQuoted(sql, i);
      const isComment = sql.startsWith("--", i) || sql.startsWith("/*", i);
      if (end === i) out += sql[i++];
      else {
        out += isComment ? " " : sql.slice(i, end);
        i = end;
      }
    }
  } catch {
    return sql;
  }
  return out;
}

// ─── Words ───

/** One piece of SQL, and where it is: a word (in lower case), a name that was in quotes, the text of a string, a number, or any
 * other mark. */
export type Token = { kind: "word" | "name" | "string" | "number" | "mark"; value: string; from: number; to: number };

const WORD_OR_NUMBER = /([A-Za-z_\u0080-\uffff][\w$\u0080-\uffff]*)|\d+(?:\.\d+)?/y;
/** To SQLite these alone are spaces. Any other that Unicode has, such as `U+00A0`, is a letter in a name. */
const SPACE = /[ \t\n\v\f\r\ufeff]/;

/** The pieces that SQL is made of, without its spaces and comments. */
export function* tokens(sql: string, skip = skipQuoted): Generator<Token> {
  for (let i = 0, to: number; i < sql.length; i = to) {
    const c = sql[i]!;
    to = skip(sql, i);
    if (to > i) {
      const isComment = c === "-" || c === "/";
      if (c === "'") yield { kind: "string", value: sql.slice(i + 1, to - 1).replaceAll("''", "'"), from: i, to };
      else if (c === "$") {
        // PostgreSQL's `$tag$ … $tag$`
        const tag = sql.indexOf("$", i + 1) + 1 - i;
        yield { kind: "string", value: sql.slice(i + tag, to - tag), from: i, to };
      } else if (!isComment) yield { kind: "name", value: unquote(sql.slice(i, to)), from: i, to };
      continue;
    }
    to = i + 1;
    if (SPACE.test(c)) continue;
    WORD_OR_NUMBER.lastIndex = i;
    const [found, word] = WORD_OR_NUMBER.exec(sql) ?? [c];
    to = i + found.length;
    if (word) yield { kind: "word", value: foldCase(word), from: i, to };
    else yield { kind: /\d/.test(c) ? "number" : "mark", value: found, from: i, to };
  }
}

const isWord = (token: Token | undefined, word: string) => token?.kind === "word" && token.value === word;
const isMark = (token: Token | undefined, mark: string) => token?.kind === "mark" && token.value === mark;

const AFTER_COLUMNS = new Set("from where group having union except intersect order limit".split(" "));

/** What each select of a view says in one of its columns, by its place (`at`, from 0). Those inside brackets are left out. */
export function* columns(sql: string, at: number): Generator<Token[]> {
  let depth = 0;
  /** The place of the column being read, or undefined where none is. */
  let column: number | undefined;
  let found: Token[] = [];
  for (const token of tokens(sql)) {
    if (isMark(token, "(")) depth++;
    if (isMark(token, ")")) depth--;
    const isTop = depth === 0;
    if (isTop && isWord(token, "select")) {
      column = 0;
      found = [];
    } else if (column === undefined) continue;
    else if (isTop && (isMark(token, ";") || (token.kind === "word" && AFTER_COLUMNS.has(token.value)))) {
      yield found;
      column = undefined;
    } else if (isTop && isMark(token, ",")) column++;
    else if (column === at) found.push(token);
  }
  if (column !== undefined) yield found;
}

// ─── Statements ───

type Statement = {
  text: string;
  /** Its first ten words or marks. A quoted name keeps its quotes, and a string is "". */
  head: string[];
  /** The word it begins with, and those that begin each statement in it, if it is a trigger. */
  begins: string[];
};

/** How one database's SQL is read. */
export type Dialect = {
  /** Finds where a quoted word or a comment ends. */
  skip: typeof skipQuoted;
  /** Whether a trigger has a body of statements, as SQLite's does. PostgreSQL's calls a function. */
  bodies: boolean;
  /** The kinds of thing that a start makes again. */
  remade: string[];
  /** The name of the schema those are in, if it has one. */
  home?: string;
  /** Whether a name in quotes ignores case too. */
  foldQuoted?: boolean;
};
const SQLITE: Dialect = { skip: skipQuoted, bodies: true, remade: ["view", "trigger"], home: "main", foldQuoted: true };

const HEAD_LENGTH = 10;

/** Split SQL into its statements. A trigger is one, with all that is in it. */
export function statements(sql: string, { skip, bodies } = SQLITE): Statement[] {
  const all: Statement[] = [];
  let head: string[] = [];
  let begins: string[] = [];
  let start = 0;
  let isFirstWord = true;
  let trigger: "none" | "head" | "body" = "none";

  const finish = (end: number) => {
    if (head.length) all.push({ head, begins, text: sql.slice(start, end).trim() });
    head = [];
    begins = [];
    start = end;
  };
  for (const token of tokens(sql, skip)) {
    if (isMark(token, ";")) {
      if (trigger !== "body") {
        trigger = "none";
        finish(token.to);
      }
      isFirstWord = true;
      continue;
    }
    // the `end` of a trigger begins no statement
    if (trigger === "body" && isFirstWord && isWord(token, "end")) trigger = "none";
    else {
      if (isFirstWord && token.kind === "word" && token.value) begins.push(token.value);
      if (trigger !== "body" && head.length < HEAD_LENGTH) head.push(inHead(sql, token));
      if (trigger === "head" && isWord(token, "begin")) trigger = "body";
      else if (bodies && trigger === "none" && /^create( temp| temporary)? trigger$/.test(head.join(" ")))
        trigger = "head";
    }
    isFirstWord = false;
  }
  finish(sql.length);
  return all;
}

const inHead = (sql: string, { kind, value, from, to }: Token) =>
  kind === "name" ? sql.slice(from, to) : kind === "string" ? "" : value;

/** A name from a statement's head, as its database compares it. */
function nameIn(word: string, foldQuoted = true) {
  const isQuoted = word[0] === '"' || word[0] === "`" || word[0] === "[";
  return !isQuoted || foldQuoted ? foldCase(unquote(word)) : unquote(word);
}

/** What a `create`, `drop` or `alter` is about: its kind, its name, and its schema if it says one. */
function subjectOf(head: string[], foldQuoted = true): { kind: string; name: string; schema?: string } {
  let rest = head.slice(head[1] === "or" ? 3 : 1); // `create or replace …`
  if (["constraint", "recursive"].includes(rest[0]!)) rest = rest.slice(1); // PostgreSQL's, of a trigger and of a view
  const [kind = "", ...after] = rest;
  const names = after[0] === "if" ? after.slice(after.indexOf("exists") + 1) : after; // `if not exists …`
  const [first = "", dot, second = ""] = names.map((word) => nameIn(word, foldQuoted));
  return dot === "." ? { kind, schema: first, name: second } : { kind, name: first };
}

/** The views that this SQL makes and hasn't dropped or renamed by its end. */
export function viewsLeft(sql: string[], dialect = SQLITE) {
  const views = new Set<string>();
  for (const { head, text } of sql.flatMap((part) => statements(part, dialect))) {
    const { kind, name } = subjectOf(head, dialect.foldQuoted);
    if (kind !== "view") continue;
    if (head[0] === "create") views.add(name);
    if (head[0] === "drop") for (const dropped of viewsDropped(text, dialect)) views.delete(dropped);
    const rename = head.indexOf("rename");
    if (head[0] === "alter" && rename > 0 && head[rename + 1] === "to" && head[rename + 2]) {
      views.delete(name);
      views.add(nameIn(head[rename + 2]!, dialect.foldQuoted));
    }
  }
  return views;
}

/** The views that a `drop view` names, which on PostgreSQL may be several: `drop view if exists a, main.b cascade`. */
function viewsDropped(statement: string, { skip, foldQuoted = true }: Dialect) {
  const all = [...tokens(statement, skip)];
  let i = all.findIndex((token) => isWord(token, "view")) + 1;
  if (isWord(all[i], "if")) i += 2;
  const names: string[] = [];
  for (; i < all.length && !isWord(all[i], "cascade") && !isWord(all[i], "restrict"); i++) {
    if (isMark(all[i], ",") || isMark(all[i], ";")) continue;
    if (isMark(all[i + 1], ".") && all[i + 2]) i += 2; // past its schema
    const { kind, value } = all[i]!;
    names.push(kind === "name" && !foldQuoted ? value : foldCase(value));
  }
  return names;
}

/** If a statement does something that a start wouldn't do again, what that is, in a few words (`create table`). A start makes
 * views and triggers again, but only the store's own: a temporary one, say, is in another schema. */
export function notRemade(head: string[], { remade, home }: Dialect = SQLITE) {
  const [verb, next = ""] = head;
  if (verb !== "create" && verb !== "drop" && verb !== "alter") return verb || "that statement";
  const { kind, schema } = subjectOf(head);
  if (verb === "alter" || !remade.includes(kind)) {
    const isLonger = ["temp", "temporary", "unique", "virtual", "or"].includes(next);
    return head
      .slice(0, isLonger ? 3 : 2)
      .filter(Boolean)
      .join(" ");
  }
  return !schema || schema === home ? undefined : `${verb} ${kind} ${schema}.…`;
}
