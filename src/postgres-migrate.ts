// A SQLite store moved to PostgreSQL: catboat's own tables as they are, ids, sealed links and all; each of the app's made again
// as PostgreSQL says it, its rows put in; the kept files copied, where a store to put them in is said; and the app's live
// code put in a folder, its SQL apart, as SQL is written another way there. What can't be moved is said, or stops it.
import { Database } from "bun:sqlite";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import type { SQL, TransactionSQL } from "bun";

import assembliesTablesSql from "./assemblies.pg.tables.sql" with { type: "text" };
import filesTablesSql from "./files.pg.sql" with { type: "text" };
import type { Store } from "./files.ts";
import membersTablesSql from "./members.pg.tables.sql" with { type: "text" };
import { has } from "./migrations.ts";
import { computeTablesPg, COPIED, workedOut } from "./postgres-compute.ts";
import { checkIdent, qi } from "./postgres-sql.ts";
import { uncommented } from "./sql.ts";
import trailTablesSql from "./trail.pg.sql" with { type: "text" };

type SqliteCol = {
  cid: number;
  name: string;
  type: string;
  notnull: number;
  dflt_value: string | null;
  pk: number;
};

type SqliteFk = {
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

type SqliteIndexCol = { seqno: number; cid: number; name: string | null };

export type SqliteToPostgresOptions = {
  /** Target PostgreSQL schema (default: `"public"`). */
  schema?: string;
  /** Directory to export live `*.js`, `*.css`, `*.md`, `*.needs.json`, `places.json`, `sqlite-sql/*.sql`, `sqlite-sql/tables.sql`, and `MIGRATE.md`. */
  outDir?: string;
  /** Optional source file store (e.g. `folder("/data/files")`) to copy kept files from. */
  filesFrom?: Store;
  /** Optional destination file store (e.g. `Bun.s3` or `folder(...)`) to copy kept files into. */
  filesTo?: Store;
};

export type SqliteToPostgresResult = {
  schema: string;
  members: number;
  links: number;
  accounts: number;
  sessions: number;
  files: number;
  filesCopied: number;
  trail: number;
  cells: number;
  credentials: number;
  tables: { name: string; rows: number }[];
  exported: { code: string[]; sql: string[]; outDir?: string };
  warnings: string[];
};

/** The tables SQLite keeps for one of its full-text search. */
const FTS_SUFFIXES = ["_data", "_idx", "_content", "_docsize", "_config"];

type Row = Record<string, unknown>;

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

/** Extract `constraint "<name>" check (<expr>)` clauses from a SQLite `CREATE TABLE` statement and translate
 * SQLite's `glob '...'` and `trim(...)` to PostgreSQL syntax. */
export function extractNamedChecks(tableSql: string): { name: string; expr: string }[] {
  const checks: { name: string; expr: string }[] = [];
  tableSql = uncommented(tableSql);
  const re = /\bconstraint\s+"([^"]+)"\s+check\s*\(/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(tableSql)) !== null) {
    const name = m[1]!;
    const start = m.index + m[0].length;
    let depth = 1;
    let inSingle = false;
    let i = start;
    while (i < tableSql.length && depth > 0) {
      const ch = tableSql[i]!;
      if (inSingle) {
        if (ch === "'" && tableSql[i + 1] === "'") i++;
        else if (ch === "'") inSingle = false;
      } else if (ch === "'") {
        inSingle = true;
      } else if (ch === "(") {
        depth++;
      } else if (ch === ")") {
        depth--;
      }
      i++;
    }
    const raw = tableSql.slice(start, i - 1).trim();
    // a string that isn't a pattern is matched whole, so what it says of `trim(` or `glob` is left as it is
    const expr = raw.replace(
      /\bglob\s+'((?:''|[^'])*)'|'(?:''|[^'])*'|\btrim\s*\(/gi,
      (found, pattern: string | undefined) => {
        if (pattern !== undefined) return `~ '${globToRegex(pattern.replaceAll("''", "'")).replaceAll("'", "''")}'`;
        return found.startsWith("'") ? found : "btrim(";
      },
    );
    checks.push({ name, expr });
  }
  return checks;
}

/** Count unnamed `check (...)` constraints in a SQLite `CREATE TABLE` DDL (excluding quoted string literals). */
function countUnnamedChecks(tableSql: string, namedCount: number): number {
  const stripped = uncommented(tableSql).replace(/'(?:''|[^'])*'/g, "''");
  const total = (stripped.match(/\bcheck\s*\(/gi) ?? []).length;
  return Math.max(0, total - namedCount);
}

const UTC_DEFAULT = `to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`;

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

type SqliteValue = string | number | bigint | Uint8Array | null;
const FALSE = /^(?:|0|f|false|n|no|off)$/i;

/** One of SQLite's values as a column of Postgres's takes it. What SQLite keeps as JSON of its own (`jsonb()`) is bytes,
 * and only it reads them. */
function coerceValue(db: Database, v: SqliteValue, pgType: string): unknown {
  if (v === null) return null;
  if (pgType === "boolean") return typeof v === "string" ? !FALSE.test(v.trim()) : Boolean(v);
  if (pgType === "bytea") return Buffer.from(v instanceof Uint8Array ? v : new TextEncoder().encode(String(v)));
  if (pgType === "jsonb") {
    if (v instanceof Uint8Array) return db.query<{ json: string }, [Uint8Array]>(`select json(?) as json`).get(v)!.json;
    return typeof v === "string" ? v : String(v);
  }
  if (pgType === "bigint" && typeof v === "number" && !Number.isInteger(v))
    throw new Error(`${v} isn't a whole number, as its column says it is`);
  return pgType === "text" && !(v instanceof Uint8Array) ? String(v) : v;
}

/** The columns of a table, each with its type in PostgreSQL. */
type Cols = [name: string, type: string][];

/** Put a table's rows in PostgreSQL's. It keeps no NUL in words, so one is taken out, and said. A value that can't be moved
 * stops it, and the table is said. */
async function put(db: Database, tx: TransactionSQL, table: string, cols: Cols, rows: Row[], warnings: string[]) {
  const cleaned = new Set<string>();
  const names = cols.map(([name]) => qi(name)).join(", ");
  // a statement takes at most 65,535 values
  const most = Math.max(1, Math.min(200, Math.floor(30_000 / Math.max(1, cols.length))));
  for (let at = 0; at < rows.length; at += most) {
    const values: unknown[] = [];
    const tuples = rows.slice(at, at + most).map((row) => {
      const holders = cols.map(([name, type]) => {
        let value: unknown;
        try {
          value = coerceValue(db, (row[name] ?? null) as SqliteValue, type);
        } catch (e) {
          throw new Error(`${table}.${name} can't be moved: ${(e as Error).message}`, { cause: e });
        }
        if (typeof value === "string" && value.includes("\0")) {
          value = value.replaceAll("\0", "");
          cleaned.add(name);
        }
        return `$${values.push(value)}${type === "jsonb" ? "::text::jsonb" : ""}`;
      });
      return `(${holders.join(", ")})`;
    });
    await tx
      .unsafe(`insert into ${qi(table)} (${names}) overriding system value values ${tuples.join(", ")}`, values)
      .catch((e: Error) => {
        throw new Error(`${table} can't be moved: ${e.message}`, { cause: e });
      });
  }
  for (const name of cleaned)
    warnings.push(`table ${table}.${name}: took a NUL character out of its words, which PostgreSQL doesn't keep`);
}

/** Number a table on from the highest id it has given: the highest it holds, or `given`, what SQLite kept of an
 * `autoincrement` table, whose ids aren't given again. */
async function syncIdentity(tx: TransactionSQL, table: string, col: string, given = 0) {
  await tx.unsafe(
    `select setval(pg_get_serial_sequence($1, $2), n)
     from (select greatest(max(${qi(col)}), $3::bigint) as n from ${qi(table)}) as at where n > 0`,
    [qi(table), col, given],
  );
}

/** A table's rows, its whole numbers as they are: SQLite's may be more than a `number` holds. */
const rowsOf = (db: Database, table: string) =>
  db
    .query<Row, []>(`select * from ${qi(table)}`)
    .safeIntegers(true)
    .all();

/** Catboat's own tables beside `member`, moved as they are, in the order their rows point at each other. A sealed link or
 * credential stays sealed, and opens with the same `LINK_KEY`. */
const OWN = [
  "catboat_link",
  "catboat_account",
  "catboat_auth",
  "catboat_session",
  "catboat_file",
  "catboat_trail",
  "catboat_trail_limit",
  ...Object.keys(COPIED).filter((name) => name !== "member"),
  "catboat_cell_dirty",
];

/** Those that aren't: an assembly's are put in a folder, and the rest are made again as a server runs. */
const NOT_MOVED = new Set([
  "catboat_assembly",
  "catboat_assembly_code",
  "catboat_assembly_live",
  "catboat_assembly_seen",
  "catboat_cell_input",
  "catboat_forward",
  "catboat_present",
  "catboat_sweeping",
]);

function fkAction(action: string): string {
  const up = action.toUpperCase();
  return up === "CASCADE" || up === "SET NULL" || up === "SET DEFAULT" || up === "RESTRICT" ? up : "";
}

const CODE_NAME = /^[a-z][a-z0-9.-]*\.(?:css|js|sql|md|needs\.json)$/;
const FILE_NAME = /^file:[0-9a-f]{64}\.[a-z0-9]{1,8}$/;

/** What a column that points at a table takes its type from: the table's key, and its columns' types in PostgreSQL. */
type Pointed = { pk: string[]; types: Map<string, string> };
/** One of the app's tables, as the store has it. `serial` is a key it numbers itself. */
type AppTable = Pointed & {
  name: string;
  sql: string;
  cols: SqliteCol[];
  fks: SqliteFk[];
  serial?: string;
  rows: Row[];
};

/** The app's tables, and all that one of them may point at, by name. A full-text table isn't moved, nor what SQLite keeps
 * for it: PostgreSQL's is another thing. */
function appTables(db: Database, warnings: string[]) {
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
  const left = new Set(virtual.flatMap((name) => [name, ...FTS_SUFFIXES.map((end) => name + end)]));
  const tables = all
    .filter(({ name }) => !left.has(name))
    .map(({ name, sql }): AppTable => {
      const cols = db.query<SqliteCol, []>(`pragma table_info(${qi(name)})`).all();
      const pk = cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk);
      return {
        name,
        sql,
        cols,
        pk: pk.map((c) => c.name),
        types: new Map(cols.map((c) => [c.name, pgBaseType(c.type)])),
        fks: db.query<SqliteFk, []>(`pragma foreign_key_list(${qi(name)})`).all(),
        serial: pk.length === 1 && /int/i.test(pk[0]!.type) ? pk[0]!.name : undefined,
        rows: rowsOf(db, name),
      };
    });
  const pointed = new Map<string, Pointed>([
    ["member", { pk: ["id"], types: new Map([["id", "integer"]]) }],
    ["catboat_file", { pk: ["name"], types: new Map([["name", "text"]]) }],
    ...tables.map((t) => [t.name, t] as const),
  ]);
  // a column with no type of its own has that of the one it points at
  for (const { cols, fks, types } of tables)
    for (const col of cols) {
      const fk = col.type.trim() ? undefined : fks.find((f) => f.from === col.name);
      const at = fk && pointed.get(fk.table);
      const type = at?.types.get(fk!.to ?? at.pk[0]!);
      if (type) types.set(col.name, type);
    }
  return { tables, pointed };
}

/** The indexes someone made on a table, and the sets of columns it says are unique. */
function indexesOf(db: Database, table: string, warnings: string[]) {
  const unique: string[][] = [];
  const made: { name: string; unique: boolean; cols: string[] }[] = [];
  for (const index of db.query<SqliteIndex, []>(`pragma index_list(${qi(table)})`).all()) {
    if (index.origin === "pk") continue;
    const cols = db.query<SqliteIndexCol, []>(`pragma index_info(${qi(index.name)})`).all();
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

const listed = (cols: string[]) => cols.map(qi).join(", ");

/** Make one of the app's tables with its rows, before what it points at is there to be asked. */
async function makeTable(db: Database, tx: TransactionSQL, table: AppTable, unique: string[][], warnings: string[]) {
  const { name, cols, pk, types, serial, rows } = table;
  const defs = cols.map((col) => {
    const type = types.get(col.name)!;
    const { sql, warning } = translateDefault(col.dflt_value, type);
    if (warning) warnings.push(`table ${name}.${col.name}: ${warning}`);
    const numbered = serial === col.name ? " generated by default as identity" : col.notnull ? " not null" : "";
    return `${qi(col.name)} ${type}${numbered}${sql ? ` default ${sql}` : ""}`;
  });
  if (pk.length) defs.push(`primary key (${listed(pk)})`);
  for (const set of unique) defs.push(`unique (${listed(set)})`);
  await tx.unsafe(`create table ${qi(name)} (${defs.join(", ")})`);
  await put(db, tx, name, [...types], rows, warnings);
}

/** What a table asks of its rows, once every table has its own: what it points at, its named checks, and its indexes. */
async function holdTable(
  tx: TransactionSQL,
  { name, sql, fks }: AppTable,
  pointed: Map<string, Pointed>,
  indexes: ReturnType<typeof indexesOf>["made"],
  warnings: string[],
) {
  for (const parts of Map.groupBy(fks, (fk) => fk.id).values()) {
    parts.sort((a, b) => a.seq - b.seq);
    const { table, on_delete, on_update } = parts[0]!;
    const at = pointed.get(table);
    if (!at) {
      warnings.push(`table ${name}: skipped foreign key to unmigrated table ${table}`);
      continue;
    }
    const to = parts.map((p, i) => p.to ?? at.pk[i]!);
    const [gone, changed] = [fkAction(on_delete), fkAction(on_update)];
    // named by Postgres, which keeps a name to the 63 bytes it has and gives none twice
    await tx.unsafe(
      `alter table ${qi(name)} add foreign key (${listed(parts.map((p) => p.from))}) references ${qi(table)} (${listed(to)})` +
        `${gone && ` on delete ${gone}`}${changed && ` on update ${changed}`}`,
    );
  }
  const checks = extractNamedChecks(sql);
  const unnamed = countUnnamedChecks(sql, checks.length);
  if (unnamed)
    warnings.push(`table ${name}: skipped ${unnamed} unnamed check constraint(s) (see sqlite-sql/tables.sql)`);
  for (const check of checks)
    await tx
      .savepoint((sp) => sp.unsafe(`alter table ${qi(name)} add constraint ${qi(check.name)} check (${check.expr})`))
      .catch((e: Error) => warnings.push(`table ${name}: skipped check "${check.name}" (${e.message})`));
  for (const { name: index, unique, cols } of indexes)
    await tx.unsafe(
      `create ${unique ? "unique " : ""}index if not exists ${qi(index)} on ${qi(name)} (${listed(cols)})`,
    );
}

/** Put catboat's own tables' rows in, each column that is in both: a store from an older version may have fewer, or more. */
async function moveOwn(
  db: Database,
  tx: TransactionSQL,
  schema: string,
  own: Map<string, Row[]>,
  given: Map<string, number>,
  warnings: string[],
) {
  const columns = (await tx`
    select c.relname as tbl, a.attname as col, format_type(a.atttypid, a.atttypmod) as type, a.attidentity <> '' as numbered
    from pg_attribute a join pg_class c on c.oid = a.attrelid
    where c.relnamespace = ${schema}::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
  `) as { tbl: string; col: string; type: string; numbered: boolean }[];
  // what the cells work out is moved too, so nothing is marked to be worked out again
  await workedOut(tx, true);
  for (const [table, rows] of own) {
    const mine = columns.filter(({ tbl, col }) => tbl === table && rows[0] && col in rows[0]);
    await put(
      db,
      tx,
      table,
      mine.map(({ col, type }) => [col, type]),
      rows,
      warnings,
    );
    for (const { col } of mine.filter((c) => c.numbered)) await syncIdentity(tx, table, col, given.get(table));
  }
  await workedOut(tx, false);
}

/** Stops where a schema has members: a store is moved into one that is new. */
async function refuseUsed(sql: SQL, schema: string) {
  const [at] = (await sql`select to_regclass(${`${qi(schema)}.member`}) is not null as made`) as { made: boolean }[];
  if (!at!.made) return;
  const [has] = (await sql.unsafe(`select count(*)::int as n from ${qi(schema)}.member`)) as { n: number }[];
  if (has!.n > 0)
    throw new Error(`target schema "${schema}" already has ${has!.n} member(s); migrate into an empty schema`);
}

/** Copy the kept files the other store hasn't, and answer how many. */
async function copyFiles(names: string[], from: Store, to: Store, warnings: string[]) {
  let copied = 0;
  for (const name of names) {
    const key = name.slice("file:".length);
    if (await to.file(key).exists()) continue;
    const kept = from.file(key);
    if (!(await kept.exists())) {
      warnings.push(`file ${name} missing from source store`);
      continue;
    }
    await to.file(key).write(await new Response(kept.stream()).bytes(), { type: Bun.file(key).type });
    copied++;
  }
  return copied;
}

/** The app's live code, in the order it runs, and the version it is. A draft that waits isn't moved. Migrated views and
 * triggers (which live in `sqlite_master`, not `catboat_assembly_live`) are exported as `views.sql` when no legacy live
 * `*.sql` rows exist in `catboat_assembly_live`. */
function liveCode(db: Database, warnings: string[]) {
  const code = has(db, "catboat_assembly_live")
    ? db
        .query<{ name: string; code: string }, []>(
          `select l.name, c.code from catboat_assembly_live l
           join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
           order by l.since, l.name`,
        )
        .all()
    : [];
  if (!has(db, "catboat_assembly", "version")) return { code, version: 0 };
  const { version, waiting } = db
    .query<{ version: number; waiting: number }, []>(
      `select coalesce(max(iif(approved is null, 0, version)), 0) version, count(*) - count(approved) waiting
       from catboat_assembly`,
    )
    .get()!;
  if (version > 0 && !code.some(({ name }) => name.endsWith(".sql")) && has(db, "catboat_forward", "made")) {
    const migratedSql = db
      .query<{ sql: string }, []>(
        `select sql from sqlite_master
         where type in ('view', 'trigger')
           and name not glob 'sqlite_*' and name not glob 'catboat_*'
           and (type || ' ' || name) not in (
             select value from catboat_forward, json_each(made) where name = 'what a start makes'
           )
         order by type desc, rowid`,
      )
      .all()
      .map(({ sql }) => `${sql};`)
      .join("\n\n");
    if (migratedSql) code.push({ name: "views.sql", code: `${migratedSql}\n` });
  }
  if (waiting) warnings.push(`skipped ${waiting} unapproved waiting draft assembly/assemblies`);
  return { code, version };
}

/** Put the app's code in a folder, as `bun run blank:in` takes it, with its SQL beside it to be written again, and what to
 * do next. */
async function exportCode(outDir: string, code: { name: string; code: string }[], tables: string, moved: string[]) {
  await mkdir(outDir, { recursive: true });
  const isSql = ({ name }: { name: string }) => name.endsWith(".sql");
  for (const file of code) await Bun.write(join(outDir, isSql(file) ? "sqlite-sql" : "", file.name), file.code);
  const names = code.map(({ name }) => name);
  const sql = names.filter((name) => isSql({ name }));
  const rest = names.filter((name) => !isSql({ name }));
  if (rest.length) await Bun.write(join(outDir, "places.json"), `${JSON.stringify(rest, null, 2)}\n`);
  if (tables) await Bun.write(join(outDir, "sqlite-sql", "tables.sql"), `${tables}\n`);
  const start =
    "Unset `BLANK`, and start Blank with `DATABASE_URL`, and `ROOT_TOKEN`, `WRITER_TOKEN` and `LINK_KEY` as they were.";
  const write =
    "Write each file of `sqlite-sql/`, but `tables.sql`, in PostgreSQL's SQL, into this folder (the `catboat` skill's `postgres` reference says how).";
  const send = `\`bun run blank:in <writer-door> ${outDir} "On PostgreSQL"\`, then Preview it, and Approve.`;
  const steps = [start, ...(sql.length ? [write] : []), ...(names.length ? [send] : [])];
  await Bun.write(
    join(outDir, "MIGRATE.md"),
    [
      ...moved,
      `- JS, CSS, words and needs: ${rest.join(", ") || "none"}`,
      `- SQL to be written again, in \`sqlite-sql/\`: ${sql.join(", ") || "none"}`,
      "",
      "## Next steps",
      "",
      ...steps.map((step, i) => `${i + 1}. ${step}`),
      "",
    ].join("\n"),
  );
  return { code: rest, sql, outDir };
}

/** Move a SQLite store into an empty schema of a PostgreSQL database, in one transaction. The store is only read. */
export async function sqliteToPostgres(
  sqlitePath: string,
  sql: SQL,
  { schema = "public", outDir, filesFrom, filesTo }: SqliteToPostgresOptions = {},
): Promise<SqliteToPostgresResult> {
  checkIdent(schema, "schema");
  const warnings: string[] = [];
  const db = new Database(sqlitePath, { readonly: true });
  try {
    db.run("begin"); // read as it is now, whatever is written in it meanwhile
    if (!has(db, "member")) throw new Error("source SQLite database has no member table");
    const members = rowsOf(db, "member");
    if (!members.some(({ id }) => Number(id) === 1))
      throw new Error("source SQLite database has no member 1, who owns it");

    const own = new Map(OWN.filter((name) => has(db, name)).map((name) => [name, rowsOf(db, name)]));
    const count = (table: string) => own.get(table)?.length ?? 0;
    // a key is a number or words, which JSON tells apart
    for (const row of own.get("catboat_trail") ?? [])
      if (row.key != null) row.key = typeof row.key === "bigint" ? row.key.toString() : JSON.stringify(row.key);
    for (const { name } of db
      .query<{ name: string }, []>(`select name from sqlite_master where type = 'table' and name glob 'catboat_*'`)
      .all())
      if (!own.has(name) && !NOT_MOVED.has(name) && rowsOf(db, name).length)
        warnings.push(`left behind ${rowsOf(db, name).length} row(s) of ${name}, which isn't moved`);
    const { tables, pointed } = appTables(db, warnings);
    const indexes = new Map(tables.map(({ name }) => [name, indexesOf(db, name, warnings)]));
    const { code, version } = liveCode(db, warnings);
    const names = code.map(({ name }) => name);
    if (!outDir && names.length)
      warnings.push(`left behind ${names.join(", ")}: say a folder to have the app's code put there`);

    // each is written in a folder by its name
    const files = (own.get("catboat_file") ?? []).map(({ name }) => String(name));
    const strange = names.find((name) => !CODE_NAME.test(name)) ?? files.find((name) => !FILE_NAME.test(name));
    if (strange != null)
      throw new Error(`source SQLite database holds a file with a name catboat gives none: ${strange}`);
    await refuseUsed(sql, schema);
    // the files first: where one can't be copied, the database is as it was, and the move is made again
    const filesCopied = filesFrom && filesTo ? await copyFiles(files, filesFrom, filesTo, warnings) : 0;

    // the last number each `autoincrement` table gave: none is given again
    const given = new Map(
      has(db, "sqlite_sequence")
        ? db
            .query<{ name: string; seq: number }, []>(`select name, seq from sqlite_sequence`)
            .all()
            .map(({ name, seq }) => [name, seq])
        : [],
    );
    await sql.begin(async (tx) => {
      await tx.unsafe(`create schema if not exists ${qi(schema)}; set local search_path to ${qi(schema)}`);
      for (const made of [membersTablesSql, assembliesTablesSql, filesTablesSql, trailTablesSql]) await tx.unsafe(made);
      if (own.has("catboat_cell")) await computeTablesPg(tx);
      await refuseUsed(tx, schema);

      // each member, and then who invited them, who may come after
      const invited = members.filter(({ inviter }) => inviter != null);
      const alone = members.map((m) => ({ ...m, inviter: null, agent: m.agent ?? 0, said: m.said ?? "{}" }));
      await moveOwn(db, tx, schema, new Map([["member", alone], ...own]), given, warnings);
      for (const { id, inviter } of invited)
        await tx`update member set inviter = ${Number(inviter)} where id = ${Number(id)}`;
      // a page keeps an app's code for a year by the app's version, so the next is one no page has had
      if (version)
        await tx`
          insert into catboat_assembly (says, by, approved, approver, version, against, tested, fails)
          values ('Migrated from SQLite', 1, to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 1, ${version},
            0, 'Migrated from SQLite.', 0)`;

      for (const table of tables) {
        await makeTable(db, tx, table, indexes.get(table.name)!.unique, warnings);
        if (table.serial) await syncIdentity(tx, table.name, table.serial, given.get(table.name));
      }
      for (const table of tables) await holdTable(tx, table, pointed, indexes.get(table.name)!.made, warnings);
    });

    const done = {
      schema,
      members: members.length,
      links: count("catboat_link"),
      accounts: count("catboat_account"),
      sessions: count("catboat_session"),
      files: files.length,
      filesCopied,
      trail: count("catboat_trail"),
      cells: count("catboat_cell"),
      credentials: count("catboat_compute_credential"),
      tables: tables.map(({ name, rows }) => ({ name, rows: rows.length })),
    };
    const moved = [
      `# Moved to PostgreSQL (schema \`${schema}\`)`,
      "",
      `- Members: ${done.members}, links: ${done.links}, accounts: ${done.accounts}, sessions: ${done.sessions}`,
      `- Files: ${done.files}, copied: ${filesCopied}; the trail: ${done.trail}`,
      `- Cells: ${done.cells}, credentials: ${done.credentials}`,
      `- The app's tables: ${done.tables.map(({ name, rows }) => `${name} (${rows})`).join(", ") || "none"}`,
      ...warnings.map((said) => `- **${said}**`),
    ];
    const ddl = db
      .query<{ sql: string }, []>(
        `select sql from sqlite_master where type = 'table' and name not glob 'sqlite_*' and name not glob 'catboat_*'
         and name <> 'member' order by rowid`,
      )
      .all()
      .map((t) => `${t.sql};`)
      .join("\n\n");
    const exported = outDir ? await exportCode(outDir, code, ddl, moved) : { code: [], sql: [] };
    return { ...done, exported, warnings };
  } finally {
    db.close();
  }
}
