// Moves the app's own tables. Each is read from SQLite, made again in PostgreSQL with its rows, and then given its constraints:
// foreign keys, checks and indexes. Those come after every table has its rows, since tables may point at each other in a ring.
import type { Database } from "bun:sqlite";

import type { TransactionSQL } from "bun";

import { quoteName } from "../postgres/sql.ts";
import { uncommented } from "../sqlite/sql.ts";
import { insertRows, readRows, type Row } from "./rows.ts";

type SqliteColumn = {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
};

type SqliteForeignKey = {
  id: number;
  seq: number;
  table: string;
  from: string;
  to: string | null;
  on_update: string;
  on_delete: string;
};

type SqliteIndex = {
  seq: number;
  name: string;
  unique: number;
  origin: string;
  partial: number;
};

type SqliteIndexColumn = { seqno: number; cid: number; name: string | null };

/** SQLite keeps a full-text table's words in tables of its own, whose names end in these. */
const FTS_SUFFIXES = ["_data", "_idx", "_content", "_docsize", "_config"];

/** What PostgreSQL is to do when the row pointed at goes or changes. SQLite's `no action` is the default, so it isn't written. */
function foreignKeyAction(action: string): string {
  const up = action.toUpperCase();
  return up === "CASCADE" || up === "SET NULL" || up === "SET DEFAULT" || up === "RESTRICT" ? up : "";
}

/** A table that a foreign key may point at: its primary key, and each column's type in PostgreSQL. */
type Target = { pk: string[]; types: Map<string, string> };
/** One of the app's tables, read from SQLite. `serial` is its key's column, where the database gives each row its number. */
type AppTable = Target & {
  name: string;
  sql: string;
  cols: SqliteColumn[];
  fks: SqliteForeignKey[];
  serial?: string;
  rows: Row[];
};

/** The app's tables, and by name every table that one of them may point at. A full-text table isn't moved, as PostgreSQL's
 * full-text search is made another way. */
export function readAppTables(db: Database, warnings: string[]) {
  const all = db
    .query<{ name: string; sql: string }, []>(
      `select name, sql from sqlite_master
       where type = 'table' and name not glob 'sqlite_*' and name not glob 'catboat_*' and name <> 'member'
       order by rowid`,
    )
    .all();
  const virtual = all.filter(({ sql }) => /^\s*create\s+virtual\s+table\b/i.test(sql)).map(({ name }) => name);
  for (const name of virtual)
    warnings.push(`skipped virtual table ${name} (recreate with PostgreSQL full-text search)`);
  const notMoved = new Set(virtual.flatMap((name) => [name, ...FTS_SUFFIXES.map((end) => name + end)]));
  const tables = all
    .filter(({ name }) => !notMoved.has(name))
    .map(({ name, sql }): AppTable => {
      const cols = db.query<SqliteColumn, []>(`pragma table_info(${quoteName(name)})`).all();
      const pk = cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk);
      return {
        name,
        sql,
        cols,
        pk: pk.map((c) => c.name),
        types: new Map(cols.map((c) => [c.name, pgBaseType(c.type)])),
        fks: db.query<SqliteForeignKey, []>(`pragma foreign_key_list(${quoteName(name)})`).all(),
        serial: pk.length === 1 && /int/i.test(pk[0]!.type) ? pk[0]!.name : undefined,
        rows: readRows(db, name),
      };
    });
  const targets = new Map<string, Target>([
    ["member", { pk: ["id"], types: new Map([["id", "integer"]]) }],
    ["catboat_file", { pk: ["name"], types: new Map([["name", "text"]]) }],
    ...tables.map((t) => [t.name, t] as const),
  ]);
  // SQLite lets a column have no type. One that points at another takes that one's type, as PostgreSQL asks
  for (const { cols, fks, types } of tables)
    for (const col of cols) {
      const fk = col.type.trim() ? undefined : fks.find((f) => f.from === col.name);
      const at = fk && targets.get(fk.table);
      const type = at?.types.get(fk!.to ?? at.pk[0]!);
      if (type) types.set(col.name, type);
    }
  return { tables, targets };
}

/** A table's indexes: `unique` has the columns of each `unique (…)` in the table, and `made` those of each `create index`. */
export function readIndexes(db: Database, table: string, warnings: string[]) {
  const unique: string[][] = [];
  const made: { name: string; unique: boolean; cols: string[] }[] = [];
  for (const index of db.query<SqliteIndex, []>(`pragma index_list(${quoteName(table)})`).all()) {
    if (index.origin === "pk") continue;
    const cols = db.query<SqliteIndexColumn, []>(`pragma index_info(${quoteName(index.name)})`).all();
    if (index.partial || cols.some((c) => !c.name)) {
      warnings.push(`table ${table}: skipped partial or expression index ${index.name}`);
      continue;
    }
    const names = cols.map((c) => c.name!);
    if (index.origin === "u") unique.push(names);
    else made.push({ name: index.name, unique: index.unique === 1, cols: names });
  }
  return { unique, made };
}

const columnList = (cols: string[]) => cols.map(quoteName).join(", ");

/** Make a table and put its rows in. Its foreign keys come later, by `addConstraints`. */
export async function createTable(
  db: Database,
  tx: TransactionSQL,
  table: AppTable,
  unique: string[][],
  warnings: string[],
) {
  const { name, cols, pk, types, serial, rows } = table;
  const definitions = cols.map((col) => {
    const type = types.get(col.name)!;
    const { sql, warning } = translateDefault(col.dflt_value, type);
    if (warning) warnings.push(`table ${name}.${col.name}: ${warning}`);
    const numbered = serial === col.name ? " generated by default as identity" : col.notnull ? " not null" : "";
    return `${quoteName(col.name)} ${type}${numbered}${sql ? ` default ${sql}` : ""}`;
  });
  if (pk.length) definitions.push(`primary key (${columnList(pk)})`);
  for (const set of unique) definitions.push(`unique (${columnList(set)})`);
  await tx.unsafe(`create table ${quoteName(name)} (${definitions.join(", ")})`);
  await insertRows(db, tx, name, [...types], rows, warnings);
}

/** Give a table its foreign keys, checks and indexes, once every table has its rows. */
export async function addConstraints(
  tx: TransactionSQL,
  table: AppTable,
  targets: Map<string, Target>,
  indexes: ReturnType<typeof readIndexes>["made"],
  warnings: string[],
) {
  await addForeignKeys(tx, table, targets, warnings);
  await addChecks(tx, table, warnings);
  for (const { name, unique, cols } of indexes)
    await tx.unsafe(
      `create ${unique ? "unique " : ""}index if not exists ${quoteName(name)} on ${quoteName(table.name)} (${columnList(cols)})`,
    );
}

async function addForeignKeys(
  tx: TransactionSQL,
  { name, fks }: AppTable,
  targets: Map<string, Target>,
  warnings: string[],
) {
  // a foreign key of two columns is two rows of `foreign_key_list`, with the one id
  for (const parts of Map.groupBy(fks, (fk) => fk.id).values()) {
    parts.sort((a, b) => a.seq - b.seq);
    const { table, on_delete, on_update } = parts[0]!;
    const target = targets.get(table);
    if (!target) {
      warnings.push(`table ${name}: skipped foreign key to unmigrated table ${table}`);
      continue;
    }
    const from = parts.map((part) => part.from);
    // one that names no column points at the primary key
    const to = parts.map((part, i) => part.to ?? target.pk[i]!);
    const [onDelete, onUpdate] = [foreignKeyAction(on_delete), foreignKeyAction(on_update)];
    // PostgreSQL gives it a name, which fits in the 63 bytes that a name may have and is no other's
    await tx.unsafe(
      `alter table ${quoteName(name)} add foreign key (${columnList(from)}) references ${quoteName(table)} (${columnList(to)})` +
        `${onDelete && ` on delete ${onDelete}`}${onUpdate && ` on update ${onUpdate}`}`,
    );
  }
}

/** Add each check that has a name. One that PostgreSQL refuses is left out with a warning, and the move goes on. */
async function addChecks(tx: TransactionSQL, { name, sql }: AppTable, warnings: string[]) {
  const checks = extractNamedChecks(sql);
  const unnamed = countUnnamedChecks(sql, checks.length);
  if (unnamed)
    warnings.push(`table ${name}: skipped ${unnamed} unnamed check constraint(s) (see sqlite-sql/tables.sql)`);
  for (const check of checks)
    await tx
      .savepoint((sp) =>
        sp.unsafe(`alter table ${quoteName(name)} add constraint ${quoteName(check.name)} check (${check.expr})`),
      )
      .catch((e: Error) => warnings.push(`table ${name}: skipped check "${check.name}" (${e.message})`));
}

// Turns SQLite's words for a table into PostgreSQL's: a column's type, its default, and its checks.

/** Convert a SQLite `GLOB` pattern into an anchored PostgreSQL regular expression. */
export function globToRegex(pattern: string): string {
  let out = "^";
  let inClass = false;
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (inClass) {
      if (ch === "]") inClass = false;
      out += ch === "\\" ? "\\\\" : ch;
    } else if (ch === "[") {
      inClass = true;
      out += "[";
    } else if (ch === "*") {
      out += ".*";
    } else if (ch === "?") {
      out += ".";
    } else if ("\\.^$+(){}|".includes(ch)) {
      out += `\\${ch}`;
    } else {
      out += ch;
    }
  }
  return `${out}$`;
}

/** Each `constraint "<name>" check (<expr>)` in a SQLite `create table`, with `glob '…'` and `trim(…)` written as PostgreSQL
 * writes them. */
export function extractNamedChecks(tableSql: string): { name: string; expr: string }[] {
  const checks: { name: string; expr: string }[] = [];
  const sql = uncommented(tableSql);
  const re = /\bconstraint\s+"([^"]+)"\s+check\s*\(/gi;
  let found: RegExpExecArray | null;
  while ((found = re.exec(sql)) !== null) {
    const start = found.index + found[0].length;
    checks.push({ name: found[1]!, expr: translateCheck(sql.slice(start, closingParen(sql, start)).trim()) });
  }
  return checks;
}

/** Where the parenthesis opened just before `start` closes. One inside a quoted string isn't counted. */
function closingParen(sql: string, start: number) {
  let depth = 1;
  let isQuoted = false;
  let i = start;
  for (; i < sql.length; i++) {
    const ch = sql[i]!;
    // a quote in a string is written twice, so it closes the string and opens it again
    if (ch === "'") isQuoted = !isQuoted;
    else if (!isQuoted && ch === "(") depth++;
    else if (!isQuoted && ch === ")" && --depth === 0) break;
  }
  return i;
}

/** A check's `glob '…'` becomes a match by a regular expression, and `trim(` becomes `btrim(`. Any other quoted string is
 * matched whole, so that those words inside one are left as they are. */
const translateCheck = (expr: string) =>
  expr.replace(/\bglob\s+'((?:''|[^'])*)'|'(?:''|[^'])*'|\btrim\s*\(/gi, (found, pattern: string | undefined) => {
    if (pattern !== undefined) return `~ '${globToRegex(pattern.replaceAll("''", "'")).replaceAll("'", "''")}'`;
    return found.startsWith("'") ? found : "btrim(";
  });

/** How many checks in a SQLite `create table` have no name. The word in a quoted string isn't one. */
function countUnnamedChecks(tableSql: string, namedCount: number): number {
  const stripped = uncommented(tableSql).replace(/'(?:''|[^'])*'/g, "''");
  const total = (stripped.match(/\bcheck\s*\(/gi) ?? []).length;
  return Math.max(0, total - namedCount);
}

const UTC_DEFAULT = `to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

/** A column's default in PostgreSQL. SQLite's ways to say now become the same words of the time, in UTC. One that isn't a plain
 * number, word or time is left out with a warning. */
function translateDefault(raw: string | null, pgType: string): { sql?: string; warning?: string } {
  if (raw == null) return {};
  const trimmed = raw.trim();
  if (
    /^\(?\s*strftime\s*\(\s*'%Y-%m-%dT%H:%M:%SZ'\s*,\s*'now'\s*\)\s*\)?$/i.test(trimmed) ||
    /^\(?\s*datetime\s*\(\s*'now'\s*\)\s*\)?$/i.test(trimmed) ||
    /^current_timestamp$/i.test(trimmed)
  )
    return { sql: UTC_DEFAULT };
  if (pgType === "boolean" && (trimmed === "0" || trimmed === "1")) return { sql: trimmed === "1" ? "true" : "false" };
  if (/^-?\d+(?:\.\d+)?$/.test(trimmed) || /^(?:true|false|null)$/i.test(trimmed)) return { sql: trimmed };
  if (/^'(?:''|[^'])*'$/.test(trimmed)) return { sql: pgType === "jsonb" ? `${trimmed}::jsonb` : trimmed };
  return { warning: `skipped default (${trimmed})` };
}

/** The PostgreSQL type for the type that a SQLite column declares, which SQLite itself reads by what is in its name. */
function pgBaseType(declared: string): string {
  const up = declared.trim().toUpperCase();
  if (!up) return "text";
  // SQLite's integer holds 64 bits, and a time in ms needs more than 32
  if (up.includes("INT")) return "bigint";
  if (up.includes("REAL") || up.includes("FLOA") || up.includes("DOUB")) return "double precision";
  if (up.includes("NUM") || up.includes("DEC")) return "numeric";
  if (up.includes("BOOL")) return "boolean";
  if (up.includes("BLOB")) return "bytea";
  if (up.includes("JSON")) return "jsonb";
  return "text";
}
