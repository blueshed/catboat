// PostgreSQL's SQL as text: a name quoted, what a string or a comment ends at, and what an assembly's may not say
// (`src/store/sqlite/sql.ts` is SQLite's).
import type { TransactionSQL } from "bun";

import type { Dialect } from "../sqlite/sql.ts";

/** Run SQL that both databases read (`Rows`), on PostgreSQL. */
export const rowsPg =
  (tx: TransactionSQL) =>
  async <T>(sql: string, ...given: unknown[]) =>
    (await tx.unsafe(sql, given)) as T[];

const IDENT = /^[a-z_][a-z0-9_]*$/;

const PG_BARRED = new Set([
  "begin",
  "start",
  "commit",
  "end",
  "rollback",
  "abort",
  "savepoint",
  "release",
  "prepare",
  "copy",
  "listen",
  "notify",
  "unlisten",
  "deallocate",
  "discard",
  "vacuum",
  "cluster",
  "reindex",
  "load",
  "reassign",
  "set",
  "reset",
  "grant",
  "revoke",
  "lock",
  "checkpoint",
  "do",
]);
const PG_BARRED_PAIR = new Set([
  "create role",
  "alter role",
  "drop role",
  "create user",
  "alter user",
  "drop user",
  "alter system",
  "create extension",
  "drop extension",
  "create database",
  "alter database",
  "drop database",
  "create schema",
  "alter schema",
  "drop schema",
  "create tablespace",
  "drop tablespace",
]);

export function checkIdent(name: string, label: string) {
  if (!IDENT.test(name)) throw new Error(`${label} must be a lowercase SQL identifier: ${name}`);
  return name;
}
export const qi = (name: string) => `"${name.replaceAll('"', '""')}"`;

const PG_IDENT_START = /[A-Za-z_\u0080-\uffff]/;
const PG_IDENT_CONT = /[A-Za-z0-9_$\u0080-\uffff]/;
const PG_WORD_RE = /^[A-Za-z_\u0080-\uffff][A-Za-z0-9_$\u0080-\uffff]*/;
const PG_DOLLAR_TAG_RE = /^\$(?:[A-Za-z_\u0080-\uffff][A-Za-z0-9_\u0080-\uffff]*)?\$/;

/** Skip past a single Postgres string, quoted identifier, comment (including nested block comments), or dollar-quoted
 * body (`$$...$$`, `$tag$...$tag$`), returning the next index (or `i` if not at a token start). */
export function pastPg(sql: string, i: number): number {
  const c = sql[i]!;
  if (c === "'" || c === '"') {
    const isEscape =
      c === "'" && i > 0 && (sql[i - 1] === "e" || sql[i - 1] === "E") && (i === 1 || !PG_IDENT_CONT.test(sql[i - 2]!));
    for (let j = i + 1; j < sql.length; j++) {
      if (isEscape && sql[j] === "\\") {
        j++;
        continue;
      }
      if (sql[j] === c) {
        if (sql[j + 1] === c) j++;
        else return j + 1;
      }
    }
    throw new Error("unclosed quote in SQL");
  }
  if (c === "-" && sql[i + 1] === "-") {
    const nl = sql.indexOf("\n", i + 2);
    return nl < 0 ? sql.length : nl + 1;
  }
  if (c === "/" && sql[i + 1] === "*") {
    let depth = 1;
    for (let j = i + 2; j < sql.length - 1; j++) {
      if (sql[j] === "/" && sql[j + 1] === "*") {
        depth++;
        j++;
      } else if (sql[j] === "*" && sql[j + 1] === "/") {
        if (--depth === 0) return j + 2;
        j++;
      }
    }
    throw new Error("unclosed comment in SQL");
  }
  if (c === "$") {
    if (i > 0 && PG_IDENT_CONT.test(sql[i - 1]!)) return i;
    const m = PG_DOLLAR_TAG_RE.exec(sql.slice(i));
    if (m) {
      const tag = m[0];
      const end = sql.indexOf(tag, i + tag.length);
      if (end < 0) throw new Error("unclosed dollar-quoted string in SQL");
      return end + tag.length;
    }
  }
  return i;
}

/** PostgreSQL's SQL, as `src/store/sqlite/sql.ts` reads it: a trigger there calls a function, and has no body. */
export const PG_SQL: Dialect = {
  skip: pastPg,
  bodies: false,
  remade: ["view", "function", "trigger"],
  foldQuoted: false,
};

/** Strip single-quoted and nested dollar-quoted string literals plus SQL comments, keeping identifiers and keywords
 * (used to inspect dollar-quoted function bodies). */
function stripPgLiteralsAndComments(sql: string): string {
  let out = "";
  for (let i = 0; i < sql.length;) {
    const c = sql[i]!;
    if (c === "'") {
      const end = pastPg(sql, i);
      out += "''";
      i = end;
    } else if (c === "$") {
      const end = pastPg(sql, i);
      if (end > i) {
        out += "''";
        i = end;
      } else {
        out += c;
        i++;
      }
    } else if (c === '"') {
      // a quoted name is kept whole: what looks like a comment in it isn't one
      const end = pastPg(sql, i);
      out += sql.slice(i, end);
      i = end;
    } else if ((c === "-" && sql[i + 1] === "-") || (c === "/" && sql[i + 1] === "*")) {
      const end = pastPg(sql, i);
      out += " ";
      i = end;
    } else {
      out += c;
      i++;
    }
  }
  return out.toLowerCase().replace(/\s+/g, " ");
}

/** First keyword of each top-level Postgres statement (skipping strings, comments, and `$$...$$` function bodies),
 * outer SQL, full SQL (including dollar-quoted function bodies with literals/comments blanked), and each stripped body. */
function pgOuter(sql: string): { starts: string[]; outer: string; full: string; bodies: string[] } {
  const starts: string[] = [];
  const bodies: string[] = [];
  let outer = "";
  let full = "";
  let atStart = true;
  for (let i = 0; i < sql.length;) {
    const end = pastPg(sql, i);
    if (end > i) {
      outer += " ";
      if (sql[i] === '"') {
        // Keep double-quoted identifiers in `full` so schema qualifiers like `"public".member` are caught by `ownPg`.
        full += sql.slice(i, end);
      } else if (sql[i] === "'") {
        // Keep empty quotes so `U&'...'`, `AS '...'`, and `language '...'` remain visible without leaking literal contents.
        full += "''";
      } else if (sql[i] === "$") {
        const tag = PG_DOLLAR_TAG_RE.exec(sql.slice(i))![0];
        const body = stripPgLiteralsAndComments(sql.slice(i + tag.length, end - tag.length));
        bodies.push(body);
        full += ` ${body} `;
      } else {
        full += " ";
      }
      i = end;
      continue;
    }
    const c = sql[i]!;
    outer += c;
    full += c;
    if (c === ";") {
      atStart = true;
      i++;
    } else if (/\s/.test(c)) {
      i++;
    } else if (PG_IDENT_START.test(c)) {
      const word = PG_WORD_RE.exec(sql.slice(i))![0];
      if (atStart) {
        starts.push(word.toLowerCase());
        atStart = false;
      }
      outer += word.slice(1);
      full += word.slice(1);
      i += word.length;
    } else {
      atStart = false;
      i++;
    }
  }
  return {
    starts,
    outer: outer.toLowerCase().replace(/\s+/g, " "),
    full: full.toLowerCase().replace(/\s+/g, " "),
    bodies,
  };
}

const PG_BARRED_BODY: [RegExp, string][] = [
  [/\bas\s*(?:e\s*)?''/, "an assembly writes function bodies in `$$...$$`, not single quotes"],
  [/\bsecurity\s+definer\b/, "an assembly doesn't say `security definer`: its SQL runs with its caller's rights alone"],
  [/\bset_config"?\s*\(/, "an assembly doesn't call `set_config`: its SQL is run on this store alone"],
  [/\b(?:reset\s+role|set\s+(?:local\s+)?role|set\s+session\s+authorization)\b/, "an assembly doesn't change roles"],
  [/\bset\s+(?:local\s+)?"?search_path\b/, "an assembly doesn't change `search_path`"],
  [/\bset\s+schema\b/, "an assembly doesn't move objects between schemas"],
  [/(?:^|[^\w$])u&\s*["']/, "an assembly doesn't use unicode-escaped SQL identifiers or strings"],
  [/\bexecute\b(?!\s+(?:function|procedure)\b)/, "an assembly doesn't run dynamic `execute`"],
  [/\blanguage\s+(?!(?:sql|plpgsql)\b)(?:[a-z_"]|'')/, "an assembly writes functions in `sql` or `plpgsql` alone"],
  [
    /\b(?:dblink[a-z0-9_]*|lo_[a-z0-9_]+|loread|lowrite|(?:query|table|schema|database|cursor)_to_xml[a-z0-9_]*|ts_stat|ts_rewrite)\b/,
    "an assembly doesn't call what reads files, another database, or SQL written in a string",
  ],
  [
    /(?:^|;)\s*(?:notify|listen|unlisten)\b|\b(?:begin|then|else|loop)\s+(?:notify|listen|unlisten)\b/,
    "an assembly doesn't send or listen to Postgres notifications",
  ],
];

/** A name, and whether a dot follows it. */
const PG_NAME = /(?:"((?:[^"]|"")+)"|([a-z_\u0080-\uffff][\w$\u0080-\uffff]*))(\s*\.)?/g;

/** The schemas of every database that are never an assembly's. */
const PG_SCHEMAS = /^(?:public|information_schema|pg_.*|trial_.*)$/;

/** What an assembly may name of Postgres's own `pg_…`: the rest reads the server, or acts on it. */
const PG_MAY_NAME = new Set(["pg_typeof", "pg_trigger_depth", "pg_get_serial_sequence"]);

/** A function's body that changes the store's shape, not what it holds. */
const PG_BODY_SHAPE =
  /\b(create)\s+(?!(?:local\s+|global\s+)?temp)|(?:^|;|\b(?:begin|then|else|loop))\s*(alter|drop)\b/;

/** A temporary thing that outlives its transaction: the connection keeps it, for whoever's write comes next on it. */
const PG_STAYS = /\bcreate\s+(?:local\s+|global\s+)?temp(?:orary)?\s+(?!table\b[^;]*\bon\s+commit\s+drop\b)/;

/** The same, made by a query: `select … into temp seen from …`. In `plpgsql` a value may go into a variable named
 * `temp`, and a row into a table of that name: neither has another name after it. */
const PG_INTO_TEMP =
  /(?<!\b(?:insert|merge)\s+)\binto\s+(?:local\s+|global\s+)?temp(?:orary)?\s+(?!(?:from|where|group|having|order|limit|offset|fetch|union|intersect|except|window|for|using)\b)["a-z_\u0080-\uffff]/;

/** A trigger as SQLite has it, its writes in it, and no function it runs. */
const SQLITE_TRIGGER =
  /\bcreate\s+(?:temp(?:orary)?\s+)?trigger\b(?![^;]*\bexecute\s+(?:function|procedure)\b)[^;]*\bbegin\b/;

/** A setting a function is given for as long as it runs: `create function … set statement_timeout = 0`. */
const PG_FUNCTION_SETS = /\b(?:create\s+(?:or\s+replace\s+)?|alter\s+)(?:function|procedure|routine)\b[^;]*?\bset\b/;

const PG_BODY_UTILITY =
  /(?:^|;|\b(?:begin|then|else|loop))\s*(grant|revoke|lock|copy|set|reset|listen|notify|unlisten|prepare|deallocate|discard|vacuum|cluster|reindex|load|reassign|checkpoint|do)\b/;

/** An assembly's SQL, refused where its text says it would do more than change its own store: end the transaction, change
 * a setting or a role, act on the server, make SQL as it runs, or name one of `schemas`, the database's others. It is a
 * second look: a name made of text as it runs (`('oth' || 'er.t')::regclass`) isn't seen here, and the trial role's
 * rights and a person's approval are what hold. */
export function ownPg(code: string, schemas: string[] = []) {
  const { starts, outer, full, bodies } = pgOuter(code);
  if (SQLITE_TRIGGER.test(outer))
    throw new Error(
      'this is SQLite\'s SQL, and this store is PostgreSQL: a trigger here runs a function (`create trigger … execute function …`). `read_instructions` with {"name": "postgres"} says how each is written',
    );
  for (const w of starts) {
    if (PG_BARRED.has(w))
      throw new Error(`an assembly doesn't say \`${w}\`: its SQL is run on this store alone, all of it or none`);
  }
  for (const pairWord of PG_BARRED_PAIR) {
    if (new RegExp(`\\b${pairWord.replace(" ", "\\s+")}\\b`).test(full))
      throw new Error(`an assembly doesn't say \`${pairWord}\`: its SQL is run on this store alone, all of it or none`);
  }
  for (const body of bodies) {
    const shape = PG_BODY_SHAPE.exec(body);
    if (shape)
      throw new Error(
        `an assembly's functions don't say \`${shape[1] ?? shape[2]}\`: its files make the store's shape. A table a function makes for itself is \`create temp table … on commit drop\``,
      );
  }
  for (const [re, msg] of PG_BARRED_BODY) {
    if (re.test(full)) throw new Error(msg);
  }
  if (PG_STAYS.test(full) || PG_INTO_TEMP.test(full))
    throw new Error(
      "an assembly makes nothing temporary but `create temp table … on commit drop`: another would stay, for the next write",
    );
  if ([outer, ...bodies].some((text) => PG_FUNCTION_SETS.test(text)))
    throw new Error("an assembly's functions don't change a setting: they run with the server's own");
  for (const body of bodies) {
    const util = PG_BODY_UTILITY.exec(body);
    if (util)
      throw new Error(`an assembly doesn't say \`${util[1]}\`: its SQL is run on this store alone, all of it or none`);
  }
  // spaces as `full` has them
  const others = new Set(schemas.map((name) => name.toLowerCase().replace(/\s+/g, " ")));
  for (const [, quoted, bare, dot] of full.matchAll(PG_NAME)) {
    const name = quoted?.replaceAll('""', '"') ?? bare!;
    if (dot && (PG_SCHEMAS.test(name) || others.has(name)))
      throw new Error(
        `an assembly doesn't name another schema, and \`${name}\` is one in this database: its SQL runs in its own alone`,
      );
    if (name.startsWith("pg_") && !PG_MAY_NAME.has(name))
      throw new Error(`an assembly doesn't name \`${name}\`: it is the server's, not this store's`);
  }
  return code;
}
