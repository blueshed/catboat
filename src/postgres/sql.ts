// Reads PostgreSQL's SQL as text: where its quoted words and comments end, and whether an assembly's says something that no
// assembly may (`checkAssemblySql`). SQLite's is `src/sqlite/sql.ts`, whose reader of statements this uses too (`PG_SQL`).
import type { SQL, TransactionSQL } from "bun";

import type { Dialect } from "../sqlite/sql.ts";

/** Runs SQL that both databases can read (`Rows`). */
export const rowsPg =
  (tx: TransactionSQL) =>
  async <T>(sql: string, ...values: unknown[]) =>
    (await tx.unsafe(sql, values)) as T[];

export function checkIdent(name: string, label: string) {
  if (!/^[a-z_][a-z0-9_]*$/.test(name)) throw new Error(`${label} must be a lowercase SQL identifier: ${name}`);
  return name;
}
/** A name as SQL says it, in quotes. */
export const quoteName = (name: string) => `"${name.replaceAll('"', '""')}"`;

const LETTER = String.raw`A-Za-z_\u0080-\uffff`;
const IN_NAME = new RegExp(`[${LETTER}0-9$]`);
const WORD = new RegExp(`[${LETTER}][${LETTER}0-9$]*`, "y");
/** What begins and ends a string such as `$$ … $$` or `$body$ … $body$`. */
const DOLLAR_TAG = new RegExp(String.raw`\$(?:[${LETTER}][${LETTER}0-9]*)?\$`, "y");

const matchAt = (pattern: RegExp, sql: string, i: number) => {
  pattern.lastIndex = i;
  return pattern.exec(sql)?.[0];
};

/** Where the string, quoted name or comment that begins at `i` ends; or `i`, if none begins there. One that is never closed is
 * refused. */
export function skipQuotedPg(sql: string, i: number): number {
  const c = sql[i]!;
  if (c === "'" || c === '"') return endOfQuote(sql, i);
  if (sql.startsWith("--", i)) {
    const end = sql.indexOf("\n", i + 2);
    return end < 0 ? sql.length : end + 1;
  }
  if (sql.startsWith("/*", i)) return endOfComment(sql, i);
  // a `$` inside a name begins no string
  if (c !== "$" || (i > 0 && IN_NAME.test(sql[i - 1]!))) return i;
  const tag = matchAt(DOLLAR_TAG, sql, i);
  if (!tag) return i;
  const end = sql.indexOf(tag, i + tag.length);
  if (end < 0) throw new Error("unclosed dollar-quoted string in SQL");
  return end + tag.length;
}

function endOfQuote(sql: string, i: number) {
  const mark = sql[i];
  // in `e'…'` a backslash takes the next character with it
  const hasEscapes = mark === "'" && /e/i.test(sql[i - 1] ?? "") && !IN_NAME.test(sql[i - 2] ?? " ");
  for (let j = i + 1; j < sql.length; j++) {
    if (hasEscapes && sql[j] === "\\") j++;
    else if (sql[j] === mark) {
      if (sql[j + 1] !== mark) return j + 1;
      j++; // two together are one inside the quotes
    }
  }
  throw new Error("unclosed quote in SQL");
}

/** PostgreSQL's comments can have others inside them. */
function endOfComment(sql: string, i: number) {
  let depth = 1;
  for (let j = i + 2; j < sql.length - 1; j++) {
    if (sql.startsWith("/*", j)) {
      depth++;
      j++;
    } else if (sql.startsWith("*/", j)) {
      if (--depth === 0) return j + 2;
      j++;
    }
  }
  throw new Error("unclosed comment in SQL");
}

export const PG_SQL: Dialect = {
  skip: skipQuotedPg,
  bodies: false,
  remade: ["view", "function", "trigger"],
  foldQuoted: false,
};

// ─── What an assembly's SQL may not say ───

/** Some SQL as the checks below read it: in lower case, with one space for each run of them, no comments, and no words of a string,
 * so that a check for `grant` isn't taken in by `'grant'`. */
type Outline = {
  /** The word that begins each statement. */
  starts: string[];
  /** The SQL outside any string or quoted name. */
  outer: string;
  /** The same, with quoted names, `''` for each string, and the bodies of functions. */
  full: string;
  /** The body of each function: what is between `$$` and `$$`. */
  bodies: string[];
};

const tidy = (sql: string) => sql.toLowerCase().replace(/\s+/g, " ");

function outline(sql: string): Outline {
  const starts: string[] = [];
  const bodies: string[] = [];
  let outer = "";
  let full = "";
  let isStart = true;
  for (let i = 0, end: number; i < sql.length; i = end) {
    const c = sql[i]!;
    end = skipQuotedPg(sql, i);
    if (end > i) {
      outer += " ";
      if (c === '"') full += sql.slice(i, end);
      else if (c === "'") full += "''";
      else if (c === "$") {
        const tag = matchAt(DOLLAR_TAG, sql, i)!;
        const body = withoutStrings(sql.slice(i + tag.length, end - tag.length));
        bodies.push(body);
        full += ` ${body} `;
      } else full += " ";
      continue;
    }
    const word = matchAt(WORD, sql, i);
    const text = word ?? c;
    end = i + text.length;
    outer += text;
    full += text;
    if (word && isStart) starts.push(word.toLowerCase());
    if (c === ";") isStart = true;
    else if (!/\s/.test(c)) isStart = false;
  }
  return { starts, outer: tidy(outer), full: tidy(full), bodies };
}

/** A function's body with `''` for each string, and no comments. */
function withoutStrings(sql: string): string {
  let out = "";
  for (let i = 0, end: number; i < sql.length; i = end) {
    const c = sql[i]!;
    end = skipQuotedPg(sql, i);
    if (end === i) out += sql.slice(i, ++end);
    else if (c === '"') out += sql.slice(i, end);
    else out += c === "'" || c === "$" ? "''" : " ";
  }
  return tidy(out);
}

const words = (list: string) => list.trim().split(/\s+/);

/** What no statement may begin with: it would end the transaction, change a setting, or act on the whole server. */
const BARRED = new Set(
  words(`begin start commit end rollback abort savepoint release prepare copy listen notify unlisten deallocate discard
    vacuum cluster reindex load reassign set reset grant revoke lock checkpoint do`),
);
/** The same inside a function, where each may also come after one of these words. */
const BARRED_IN_BODY = new RegExp(
  String.raw`(?:^|;|\b(?:begin|then|else|loop))\s*(${words(`grant revoke lock copy set reset listen notify unlisten prepare
    deallocate discard vacuum cluster reindex load reassign checkpoint do`).join("|")})\b`,
);
/** What nothing may create, alter or drop: it is the server's, or the database's. */
const BARRED_THINGS = [
  ...["role", "user", "database", "schema"].flatMap((thing) => ["create", "alter", "drop"].map((v) => `${v} ${thing}`)),
  ...["create extension", "drop extension", "create tablespace", "drop tablespace", "alter system"],
];

const BARRED_ANYWHERE: [RegExp, string][] = [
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

/** A function that makes, alters or drops something that isn't temporary. */
const BODY_CHANGES_SHAPE =
  /\b(create)\s+(?!(?:local\s+|global\s+)?temp)|(?:^|;|\b(?:begin|then|else|loop))\s*(alter|drop)\b/;

/** Something temporary that isn't dropped with its transaction. It would stay on the connection, for whoever's write is next on
 * it. */
const STAYS = /\bcreate\s+(?:local\s+|global\s+)?temp(?:orary)?\s+(?!table\b[^;]*\bon\s+commit\s+drop\b)/;
/** The same, made by a query: `select … into temp seen from …`. In `plpgsql`, `into temp` alone is a variable of that name, and
 * `insert into temp` a table. Neither has another name after it. */
const STAYS_BY_QUERY =
  /(?<!\b(?:insert|merge)\s+)\binto\s+(?:local\s+|global\s+)?temp(?:orary)?\s+(?!(?:from|where|group|having|order|limit|offset|fetch|union|intersect|except|window|for|using)\b)["a-z_\u0080-\uffff]/;

/** A trigger written as SQLite's are, with statements in it and no function. */
const SQLITE_TRIGGER =
  /\bcreate\s+(?:temp(?:orary)?\s+)?trigger\b(?![^;]*\bexecute\s+(?:function|procedure)\b)[^;]*\bbegin\b/;

/** A setting that a function has while it runs: `create function … set statement_timeout = 0`. */
const FUNCTION_SETS = /\b(?:create\s+(?:or\s+replace\s+)?|alter\s+)(?:function|procedure|routine)\b[^;]*?\bset\b/;

/** A name, in quotes or not, and whether a dot follows it. */
const NAME = /(?:"((?:[^"]|"")+)"|([a-z_\u0080-\uffff][\w$\u0080-\uffff]*))(\s*\.)?/g;
/** Schemas that are never an assembly's, in any database. */
const OTHER_SCHEMA = /^(?:public|information_schema|pg_.*|trial_.*)$/;
/** All that an assembly may name of PostgreSQL's own `pg_…`. The rest read the server, or act on it. */
const PG_ALLOWED = new Set(["pg_typeof", "pg_trigger_depth", "pg_get_serial_sequence"]);

const runsAlone = (said: string) =>
  `an assembly doesn't say \`${said}\`: its SQL is run on this store alone, all of it or none`;

/** Check that an assembly's SQL changes only its own store, and answer it. It is refused if it would end the transaction, change a
 * setting or a role, act on the server, make SQL as it runs, or name another schema (`schemas` are the others in the database).
 *
 * This gives an agent a reason it can read. It isn't what keeps the store safe, as a name put together while the SQL runs isn't seen
 * here (`('oth' || 'er.t')::regclass`). The rights of the role that a trial runs as do that, and a person's approval. */
export function checkAssemblySql(code: string, schemas: string[] = []) {
  const { starts, outer, full, bodies } = outline(code);
  const refuse = (why: string): never => {
    throw new Error(why);
  };

  if (SQLITE_TRIGGER.test(outer))
    refuse(
      'this is SQLite\'s SQL, and this store is PostgreSQL: a trigger here runs a function (`create trigger … execute function …`). `read_instructions` with {"name": "postgres"} says how each is written',
    );
  for (const start of starts) if (BARRED.has(start)) refuse(runsAlone(start));
  for (const said of BARRED_THINGS)
    if (new RegExp(`\\b${said.replace(" ", "\\s+")}\\b`).test(full)) refuse(runsAlone(said));
  for (const body of bodies) {
    const found = BODY_CHANGES_SHAPE.exec(body);
    if (found)
      refuse(
        `an assembly's functions don't say \`${found[1] ?? found[2]}\`: its files make the store's shape. A table a function makes for itself is \`create temp table … on commit drop\``,
      );
  }
  for (const [pattern, why] of BARRED_ANYWHERE) if (pattern.test(full)) refuse(why);
  if (STAYS.test(full) || STAYS_BY_QUERY.test(full))
    refuse(
      "an assembly makes nothing temporary but `create temp table … on commit drop`: another would stay, for the next write",
    );
  if ([outer, ...bodies].some((text) => FUNCTION_SETS.test(text)))
    refuse("an assembly's functions don't change a setting: they run with the server's own");
  for (const body of bodies) {
    const found = BARRED_IN_BODY.exec(body);
    if (found) refuse(runsAlone(found[1]!));
  }

  const others = new Set(schemas.map(tidy));
  for (const [, quoted, bare, dot] of full.matchAll(NAME)) {
    const name = quoted?.replaceAll('""', '"') ?? bare!;
    if (dot && (OTHER_SCHEMA.test(name) || others.has(name)))
      refuse(
        `an assembly doesn't name another schema, and \`${name}\` is one in this database: its SQL runs in its own alone`,
      );
    if (name.startsWith("pg_") && !PG_ALLOWED.has(name))
      refuse(`an assembly doesn't name \`${name}\`: it is the server's, not this store's`);
  }
  return code;
}

// Transactions on PostgreSQL. An app has a schema of its own, and every transaction is set up to work in it.
//
// A transaction also has settings of catboat's own, by which the server and the store's triggers tell each other things. Each lasts
// until the transaction ends:
//
//   catboat.in_write       this is a write of this server's, which tells the other servers itself, so the triggers needn't
//   catboat.touched        the tables written so far, noted by the triggers
//   catboat.fresh_tokens   new links, already encrypted, for the triggers that give a member theirs
//   catboat.sealed         whether links are encrypted, so that a write which has run out of those fails, and keeps none as it is
//   catboat.computed       the cells' values are being put in as already worked out, so none is to be worked out again
//   catboat.ddl            an assembly was approved, so any doc may have changed

/** The SQL that each transaction begins with. `timeoutMs` limits each statement, on the copy where an assembly is tried.
 *
 * PostgreSQL's compiler (`jit`) is off. In a new schema it can't tell that the tables are small, so for a query of every doc it
 * spends a second compiling what would take a millisecond to answer. */
export const settings = (schema: string, timeoutMs?: number) =>
  [
    `set local search_path to ${quoteName(schema)}`,
    "set local jit = off",
    ...(timeoutMs == null ? [] : [`set local statement_timeout = ${Math.max(100, Math.floor(timeoutMs))}`]),
  ].join("; ");

/** Answers a function that reads the schema, in a transaction that can't write. */
export const reading =
  (sql: SQL, schema: string, timeoutMs?: number) =>
  <T>(work: (tx: TransactionSQL) => Promise<T>): Promise<T> =>
    sql.begin("read only", async (tx) => {
      await tx.unsafe(settings(schema, timeoutMs));
      return work(tx);
    });

/** Wait until no other server is writing to this schema, and let none until this transaction is over. */
export async function lockSchema(tx: TransactionSQL, schema: string) {
  await tx`select pg_advisory_xact_lock(hashtext(${`catboat:${schema}`}))`;
}

/** An app's schema, as each part of its store is given it. */
export type Schema = {
  sql: SQL;
  schema: string;
  /** The SQL that each transaction begins with (`settings`). */
  setup: string;
  /** Read, in `tx` if a transaction is open already, or else in one of its own. */
  runRead: <T>(work: (tx: TransactionSQL) => Promise<T>, tx?: unknown) => Promise<T>;
};

export function createSchema(sql: SQL, schema: string, timeoutMs?: number): Schema {
  const readAlone = reading(sql, schema, timeoutMs);
  return {
    sql,
    schema,
    setup: settings(schema, timeoutMs),
    runRead: (work, tx) => (tx ? work(tx as TransactionSQL) : readAlone(work)),
  };
}
