// Migrate an existing SQLite Blank store (`blank.sqlite`) to PostgreSQL (`catboat/postgres`):
// copies CatBoat tables (`member`, `catboat_link` preserving IDs and `LINK_KEY`-sealed tokens, `catboat_account`,
// `catboat_auth`, `catboat_session`, `catboat_file`, `catboat_trail`, `catboat_trail_limit`, and each member's cells,
// sources and sealed credentials), translates and populates every app table (columns, primary keys, identity sequences, foreign keys, unique constraints, translated named check
// constraints, and column indexes), optionally copies kept files to a destination store (e.g. `Bun.s3`), and exports
// live `*.js`/`*.css`/`*.needs.json`/`places.json` beside `sqlite-sql/*.sql` + `MIGRATE.md` for dialect translation and `blank:in`.
import { Database } from "bun:sqlite";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import type { SQL, TransactionSQL } from "bun";

import assembliesTablesSql from "./assemblies.pg.tables.sql" with { type: "text" };
import filesTablesSql from "./files.pg.sql" with { type: "text" };
import type { Store } from "./files.ts";
import membersTablesSql from "./members.pg.tables.sql" with { type: "text" };
import { computeTablesPg, COPIED, workedOut } from "./postgres-compute.ts";
import { checkIdent, qi } from "./postgres.ts";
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
  /** Directory to export live `*.js`, `*.css`, `places.json`, `sqlite-sql/*.sql`, `sqlite-sql/tables.sql`, and `MIGRATE.md`. */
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

const FTS_SUFFIXES = ["_data", "_idx", "_content", "_docsize", "_config"];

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
  return v;
}

/** Put a table's rows in Postgres's, and answer which columns had a NUL in their words: Postgres keeps none, so it is
 * taken out. A value that can't be moved stops it, and the table is said. */
async function insertBatch(
  db: Database,
  tx: TransactionSQL,
  table: string,
  cols: string[],
  pgTypes: string[],
  rows: Record<string, unknown>[],
  overridingSystem = false,
): Promise<string[]> {
  const cleaned = new Set<string>();
  const colList = cols.map(qi).join(", ");
  const over = overridingSystem ? " overriding system value" : "";
  const batchSize = Math.max(1, Math.min(200, Math.floor(30_000 / Math.max(1, cols.length))));
  for (let offset = 0; offset < rows.length; offset += batchSize) {
    const slice = rows.slice(offset, offset + batchSize);
    const params: unknown[] = [];
    const tuples: string[] = [];
    let p = 1;
    for (const row of slice) {
      const holders: string[] = [];
      for (let c = 0; c < cols.length; c++) {
        const pgType = pgTypes[c]!;
        let value: unknown;
        try {
          value = coerceValue(db, (row[cols[c]!] ?? null) as SqliteValue, pgType);
        } catch (e) {
          throw new Error(`${table}.${cols[c]!} can't be moved: ${(e as Error).message}`, { cause: e });
        }
        if (typeof value === "string" && value.includes("\0")) {
          value = value.replaceAll("\0", "");
          cleaned.add(cols[c]!);
        }
        params.push(value);
        holders.push(pgType === "jsonb" ? `$${p++}::text::jsonb` : `$${p++}`);
      }
      tuples.push(`(${holders.join(", ")})`);
    }
    await tx
      .unsafe(`insert into ${qi(table)} (${colList})${over} values ${tuples.join(", ")}`, params)
      .catch((e: Error) => {
        throw new Error(`${table} can't be moved: ${e.message}`, { cause: e });
      });
  }
  return [...cleaned];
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

const hasTable = (db: Database, name: string) =>
  db.query<{ name: string }, [string]>(`select name from sqlite_master where type = 'table' and name = ?`).get(name) !=
  null;

/** What compute keeps, moved as it is: a credential stays sealed, and opens with the same `LINK_KEY`. */
const ofCompute = () => [...Object.keys(COPIED).filter((name) => name !== "member"), "catboat_cell_dirty"];

/** Catboat's own tables whose rows are moved, or are said another way (assemblies are exported), or start again empty. */
const MOVED = new Set([
  "catboat_account",
  "catboat_assembly",
  "catboat_assembly_code",
  "catboat_assembly_live",
  "catboat_assembly_seen",
  "catboat_auth",
  "catboat_cell_input",
  "catboat_file",
  "catboat_forward",
  "catboat_link",
  "catboat_present",
  "catboat_session",
  "catboat_sweeping",
  "catboat_trail",
  "catboat_trail_limit",
]);

function fkAction(action: string): string {
  const up = action.toUpperCase();
  return up === "CASCADE" || up === "SET NULL" || up === "SET DEFAULT" || up === "RESTRICT" ? up : "";
}

const CODE_NAME = /^[a-z][a-z0-9.-]*\.(?:css|js|sql|needs\.json)$/;
const FILE_NAME = /^file:[0-9a-f]{64}\.[a-z0-9]{1,8}$/;

/** Migrate a SQLite Blank store into a PostgreSQL schema (`catboat/postgres`), copying CatBoat identity/auth/file/trail
 * tables (preserving exact IDs, sealed tokens, and sequences) and what compute keeps, translating and populating all app tables, optionally
 * copying kept files to another store (`Bun.s3` / folder), and exporting live code + SQLite SQL to `outDir`. */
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
    if (!hasTable(db, "member")) throw new Error("source SQLite database has no member table");
    if (!db.query(`select 1 from member where id = 1`).get())
      throw new Error("source SQLite database has no member 1, who owns it");
    const given = new Map(
      hasTable(db, "sqlite_sequence")
        ? db
            .query<{ name: string; seq: number }, []>(`select name, seq from sqlite_sequence`)
            .all()
            .map((r) => [r.name, r.seq])
        : [],
    );

    // 1. Read CatBoat core tables from SQLite.
    const members = db
      .query<{ id: number; name: string; inviter: number | null; agent: number; said: string }, []>(
        `select id, name, inviter, coalesce(agent, 0) agent, coalesce(said, '{}') said from member order by id`,
      )
      .all();
    const links = hasTable(db, "catboat_link")
      ? db
          .query<{ id: number; token: string; member: number | null; label: string | null; until: string | null }, []>(
            `select id, token, member, label, until from catboat_link order by id`,
          )
          .all()
      : [];
    const accounts = hasTable(db, "catboat_account")
      ? db
          .query<{ issuer: string; subject: string; member: number }, []>(
            `select issuer, subject, member from catboat_account`,
          )
          .all()
      : [];
    const authModes = hasTable(db, "catboat_auth")
      ? db.query<Record<string, unknown>, []>(`select * from catboat_auth`).all()
      : [];
    const sessions = hasTable(db, "catboat_session")
      ? db
          .query<{ token: string; member: number; made: number; used: number; sid: string }, []>(
            `select token, member, made, coalesce(used, 0) used, coalesce(sid, '') sid from catboat_session`,
          )
          .all()
      : [];
    const files = hasTable(db, "catboat_file")
      ? db
          .query<{ name: string; who: string | number; size: number; at: number; unheld: number | null }, []>(
            `select name, who, size, at, unheld from catboat_file order by name`,
          )
          .all()
      : [];
    const trail = hasTable(db, "catboat_trail")
      ? db
          .query<
            {
              id: number;
              at: string;
              who: string;
              by: number | null;
              by_name: string | null;
              via: string | null;
              op: string;
              doc: string;
              kind: string;
              key: unknown;
              fields: string | null;
            },
            []
          >(`select id, at, who, by, by_name, via, op, doc, kind, key, fields from catboat_trail order by id`)
          .all()
      : [];
    const compute = ofCompute()
      .filter((name) => hasTable(db, name))
      .map((name) => ({
        name,
        cols: db
          .query<SqliteCol, []>(`pragma table_info(${name})`)
          .all()
          .map((c) => c.name),
        rows: db.query<Record<string, unknown>, []>(`select * from ${name}`).all(),
      }));
    const kept = (table: string) => compute.find(({ name }) => name === table)?.rows.length ?? 0;
    const trailLimits = hasTable(db, "catboat_trail_limit")
      ? db.query<{ id: number; n: number }, []>(`select id, n from catboat_trail_limit`).all()
      : [];

    // 2. Discover user app tables (excluding sqlite_*, catboat_*, member, and virtual tables + their FTS shadow tables).
    const masterTables = db
      .query<{ name: string; sql: string | null }, []>(
        `select name, sql from sqlite_master
         where type = 'table' and name not glob 'sqlite_*' and name not glob 'catboat_*' and name <> 'member'
         order by rowid`,
      )
      .all();

    for (const { name } of db
      .query<{ name: string }, []>(
        `select name from sqlite_master where type = 'table' and name glob 'catboat_*' order by name`,
      )
      .all()) {
      if (MOVED.has(name) || compute.some((c) => c.name === name)) continue;
      const { n } = db.query<{ n: number }, []>(`select count(*) n from ${qi(name)}`).get()!;
      if (n) warnings.push(`left behind ${n} row(s) of ${name}, which isn't moved`);
    }

    const virtualNames = new Set<string>();
    const shadowNames = new Set<string>();
    for (const t of masterTables) {
      if (t.sql && /^\s*create\s+virtual\s+table\b/i.test(t.sql)) {
        virtualNames.add(t.name);
        for (const suf of FTS_SUFFIXES) shadowNames.add(`${t.name}${suf}`);
        warnings.push(`skipped virtual table ${t.name} (recreate with PostgreSQL full-text search)`);
      }
    }

    type AppTable = {
      name: string;
      sql: string;
      cols: SqliteCol[];
      fks: SqliteFk[];
      uniqueSets: string[][];
      indexes: { name: string; unique: boolean; cols: string[] }[];
      checks: { name: string; expr: string }[];
      rows: Record<string, unknown>[];
      pkCols: string[];
      singleIntPk?: string;
      pgTypes: string[];
    };

    const rawAppTables = masterTables.filter((t) => !virtualNames.has(t.name) && !shadowNames.has(t.name));
    const colInfoByTable = new Map<string, SqliteCol[]>();
    const pkColsByTable = new Map<string, string[]>([
      ["member", ["id"]],
      ["catboat_file", ["name"]],
    ]);
    const colTypeByTable = new Map<string, Map<string, string>>([
      ["member", new Map([["id", "integer"]])],
      ["catboat_file", new Map([["name", "text"]])],
    ]);

    for (const t of rawAppTables) {
      const cols = db.query<SqliteCol, []>(`pragma table_info(${qi(t.name)})`).all();
      colInfoByTable.set(t.name, cols);
      pkColsByTable.set(
        t.name,
        cols
          .filter((c) => c.pk > 0)
          .sort((a, b) => a.pk - b.pk)
          .map((c) => c.name),
      );
    }

    const rawMeta = rawAppTables.map((t) => {
      const cols = colInfoByTable.get(t.name)!;
      const pkCols = pkColsByTable.get(t.name)!;
      const fks = db.query<SqliteFk, []>(`pragma foreign_key_list(${qi(t.name)})`).all();
      // a whole number of SQLite's may be more than a `number` holds
      const rows = db
        .query<Record<string, unknown>, []>(`select * from ${qi(t.name)}`)
        .safeIntegers(true)
        .all();
      const singleIntPk =
        pkCols.length === 1 &&
        cols
          .find((c) => c.name === pkCols[0])!
          .type.toUpperCase()
          .includes("INT")
          ? pkCols[0]!
          : undefined;
      const typeMap = new Map<string, string>();
      for (const col of cols) {
        typeMap.set(col.name, pgBaseType(col.type));
      }
      colTypeByTable.set(t.name, typeMap);
      return { t, cols, pkCols, fks, rows, singleIntPk, typeMap };
    });

    const appTables: AppTable[] = [];
    for (const { t, cols, pkCols, fks, rows, singleIntPk, typeMap } of rawMeta) {
      // Second pass: untyped FK columns inherit their target column's resolved Postgres type regardless of table order.
      const pgTypes = cols.map((col) => {
        if (!col.type.trim()) {
          const fk = fks.find((f) => f.from === col.name);
          const fkTargetCol = fk ? (fk.to ?? pkColsByTable.get(fk.table)?.[0]) : undefined;
          const fkTargetType = fk && fkTargetCol ? colTypeByTable.get(fk.table)?.get(fkTargetCol) : undefined;
          if (fkTargetType) {
            typeMap.set(col.name, fkTargetType);
            return fkTargetType;
          }
        }
        return typeMap.get(col.name)!;
      });

      const idxList = db.query<SqliteIndex, []>(`pragma index_list(${qi(t.name)})`).all();
      const uniqueSets: string[][] = [];
      const indexes: { name: string; unique: boolean; cols: string[] }[] = [];
      for (const idx of idxList) {
        if (idx.origin === "pk") continue;
        const idxCols = db.query<SqliteIndexCol, []>(`pragma index_info(${qi(idx.name)})`).all();
        if (idx.partial || idxCols.some((c) => c.cid < 0 || !c.name)) {
          warnings.push(`table ${t.name}: skipped partial or expression index ${idx.name}`);
          continue;
        }
        const names = idxCols.map((c) => c.name!);
        if (idx.origin === "u") uniqueSets.push(names);
        else indexes.push({ name: idx.name, unique: idx.unique === 1, cols: names });
      }

      const checks = extractNamedChecks(t.sql ?? "");
      const unnamedChecks = countUnnamedChecks(t.sql ?? "", checks.length);
      if (unnamedChecks > 0)
        warnings.push(
          `table ${t.name}: skipped ${unnamedChecks} unnamed check constraint(s) (see sqlite-sql/tables.sql)`,
        );

      appTables.push({
        name: t.name,
        sql: t.sql ?? "",
        cols,
        fks,
        uniqueSets,
        indexes,
        checks,
        rows,
        pkCols,
        singleIntPk,
        pgTypes,
      });
    }

    // 3. Read live Blank code, max approved version (to prevent immutable `/code/v/:version/*` browser cache collisions),
    // and count any unapproved drafts before mutating Postgres.
    const liveCode: { name: string; code: string }[] = hasTable(db, "catboat_assembly_live")
      ? db
          .query<{ name: string; code: string }, []>(
            `select l.name, c.code from catboat_assembly_live l
             join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
             order by l.since, l.name`,
          )
          .all()
      : [];
    // each is written in a folder by its name
    const strange = [
      ...liveCode.filter(({ name }) => !CODE_NAME.test(name)),
      ...files.filter(({ name }) => !FILE_NAME.test(name)),
    ];
    if (strange.length)
      throw new Error(`source SQLite database holds a file with a name catboat gives none: ${strange[0]!.name}`);
    if (!outDir && liveCode.length)
      warnings.push(
        `left behind ${liveCode.map((c) => c.name).join(", ")}: say a folder to have the app's code put there`,
      );
    const liveOrder = liveCode.map((c) => c.name);
    const originalTableDdl = masterTables.map((t) => `${t.sql};`).join("\n\n");
    const hasAssembliesTable = hasTable(db, "catboat_assembly");
    const hasVersionCol =
      hasAssembliesTable &&
      db
        .query<{ name: string }, []>(`pragma table_info(catboat_assembly)`)
        .all()
        .some((c) => c.name === "version");
    const maxApprovedVersion = hasVersionCol
      ? (db
          .query<{ v: number }, []>(
            `select coalesce(max(version), 0) v from catboat_assembly where approved is not null`,
          )
          .get()?.v ?? 0)
      : 0;
    const waitingDrafts = hasVersionCol
      ? (db.query<{ n: number }, []>(`select count(*) n from catboat_assembly where approved is null`).get()?.n ?? 0)
      : 0;
    if (waitingDrafts > 0) warnings.push(`skipped ${waitingDrafts} unapproved waiting draft assembly/assemblies`);

    const qSchema = qi(schema);
    const refuseUsed = async (on: SQL) => {
      const [at] = (await on`select to_regclass(${`${qSchema}.member`}) is not null as made`) as { made: boolean }[];
      if (!at!.made) return;
      const [existing] = (await on.unsafe(`select count(*)::int as n from ${qSchema}.member`)) as { n: number }[];
      if (existing!.n > 0)
        throw new Error(`target schema "${schema}" already has ${existing!.n} member(s); migrate into an empty schema`);
    };
    await refuseUsed(sql);

    // 4. Copy kept files BEFORE committing to Postgres so a failed S3/R2 upload leaves Postgres empty and safely retryable.
    let filesCopied = 0;
    if (filesFrom && filesTo) {
      for (const f of files) {
        const key = f.name.slice(5);
        const dest = filesTo.file(key);
        if (await dest.exists()) continue;
        const src = filesFrom.file(key);
        if (!(await src.exists())) {
          warnings.push(`file ${f.name} missing from source store`);
          continue;
        }
        await dest.write(await new Response(src.stream()).bytes(), { type: Bun.file(key).type });
        filesCopied++;
      }
    }

    // 5. Write everything to PostgreSQL atomically in one transaction.
    await sql.begin(async (tx) => {
      const put = async (
        table: string,
        cols: string[],
        pgTypes: string[],
        rows: Record<string, unknown>[],
        overridingSystem = false,
      ) => {
        for (const col of await insertBatch(db, tx, table, cols, pgTypes, rows, overridingSystem))
          warnings.push(`table ${table}.${col}: took a NUL character out of its words, which PostgreSQL doesn't keep`);
      };
      await tx.unsafe(`create schema if not exists ${qSchema}`);
      await tx.unsafe(`set local search_path to ${qSchema}`);
      await tx.unsafe(membersTablesSql);
      await tx.unsafe(assembliesTablesSql);
      await tx.unsafe(filesTablesSql);
      await tx.unsafe(trailTablesSql);

      await refuseUsed(tx);

      // Copy members (insert with inviter = null first to allow any inviter ordering, then restore inviters).
      await put(
        "member",
        ["id", "name", "inviter", "agent", "said"],
        ["integer", "text", "integer", "integer", "jsonb"],
        members.map((m) => ({ id: m.id, name: m.name, inviter: null, agent: m.agent, said: m.said })),
      );
      for (const m of members) {
        if (m.inviter != null) await tx`update member set inviter = ${m.inviter} where id = ${m.id}`;
      }
      await syncIdentity(tx, "member", "id", given.get("member"));

      await put(
        "catboat_link",
        ["id", "token", "member", "label", "until"],
        ["integer", "text", "integer", "text", "text"],
        links,
        true,
      );
      await syncIdentity(tx, "catboat_link", "id", given.get("catboat_link"));

      await put("catboat_account", ["issuer", "subject", "member"], ["text", "text", "integer"], accounts);
      // how long someone stays signed in, where the store is new enough to say it
      const authCols = ["mode", "at", "max_age", "idle"].filter((c) => authModes.every((m) => c in m));
      await put(
        "catboat_auth",
        authCols,
        authCols.map((c) => (c === "mode" ? "text" : "bigint")),
        authModes,
      );
      await put(
        "catboat_session",
        ["token", "member", "made", "used", "sid"],
        ["text", "integer", "bigint", "bigint", "text"],
        sessions,
      );
      await put(
        "catboat_file",
        ["name", "who", "size", "at", "unheld"],
        ["text", "text", "bigint", "bigint", "bigint"],
        files.map((f) => ({ ...f, who: String(f.who) })),
      );
      await put(
        "catboat_trail",
        ["id", "at", "who", "by", "by_name", "via", "op", "doc", "kind", "key", "fields"],
        ["integer", "text", "text", "integer", "text", "text", "text", "text", "text", "jsonb", "text"],
        trail.map((r) => ({ ...r, key: r.key == null ? null : JSON.stringify(r.key) })),
      );
      await syncIdentity(tx, "catboat_trail", "id", given.get("catboat_trail"));
      await put("catboat_trail_limit", ["id", "n"], ["integer", "integer"], trailLimits);

      if (compute.length) {
        await computeTablesPg(tx);
        const typed = (await tx`
          select c.relname || '.' || a.attname as col, format_type(a.atttypid, a.atttypmod) as type
          from pg_attribute a join pg_class c on c.oid = a.attrelid
          where c.relnamespace = ${schema}::regnamespace and c.relkind = 'r' and a.attnum > 0 and not a.attisdropped
        `) as { col: string; type: string }[];
        const types = new Map(typed.map(({ col, type }) => [col, type]));
        await workedOut(tx, true);
        for (const { name, cols, rows } of compute) {
          // a store from before a post's day was its credential's has a column more
          const now = cols.filter((c) => types.has(`${name}.${c}`));
          await put(
            name,
            now,
            now.map((c) => types.get(`${name}.${c}`)!),
            rows,
          );
        }
        await workedOut(tx, false);
      }

      // Preserve monotonic app version past SQLite's highest approved version so 1-year `immutable` `/code/v/:version/*`
      // browser caches never serve stale SQLite-era bundles on reused version numbers.
      if (maxApprovedVersion > 0) {
        const nowIso = new Date().toISOString().replace(/\.\d{3}Z$/, "Z");
        await tx`
          insert into catboat_assembly (says, by, approved, approver, version, against, tested, fails)
          values ('Migrated from SQLite', 1, ${nowIso}, 1, ${maxApprovedVersion}, 0, 'Migrated from SQLite.', 0)
        `;
      }

      // Create app tables (without FKs or checks yet), insert rows, and sync identity sequences.
      const migratedNames = new Set(["member", "catboat_file", ...appTables.map((t) => t.name)]);
      for (const t of appTables) {
        const defs: string[] = [];
        for (let i = 0; i < t.cols.length; i++) {
          const col = t.cols[i]!;
          const pgType = t.pgTypes[i]!;
          let def = `${qi(col.name)} ${pgType}`;
          if (t.singleIntPk === col.name) def += " generated by default as identity";
          if (col.notnull && t.singleIntPk !== col.name) def += " not null";
          const dflt = translateDefault(col.dflt_value, pgType);
          if (dflt.sql) def += ` default ${dflt.sql}`;
          if (dflt.warning) warnings.push(`table ${t.name}.${col.name}: ${dflt.warning}`);
          defs.push(def);
        }
        if (t.pkCols.length) defs.push(`primary key (${t.pkCols.map(qi).join(", ")})`);
        for (const u of t.uniqueSets) defs.push(`unique (${u.map(qi).join(", ")})`);
        await tx.unsafe(`create table ${qi(t.name)} (${defs.join(", ")})`);
        await put(
          t.name,
          t.cols.map((c) => c.name),
          t.pgTypes,
          t.rows,
        );
        if (t.singleIntPk) await syncIdentity(tx, t.name, t.singleIntPk, given.get(t.name));
      }

      // Add foreign keys, named check constraints (in savepoints), and explicit column indexes.
      for (const t of appTables) {
        const grouped = new Map<number, SqliteFk[]>();
        for (const fk of t.fks) {
          const list = grouped.get(fk.id) ?? [];
          list.push(fk);
          grouped.set(fk.id, list);
        }
        for (const parts of grouped.values()) {
          parts.sort((a, b) => a.seq - b.seq);
          const target = parts[0]!.table;
          if (!migratedNames.has(target)) {
            warnings.push(`table ${t.name}: skipped foreign key to unmigrated table ${target}`);
            continue;
          }
          const fromCols = parts.map((p) => qi(p.from)).join(", ");
          const targetPks = pkColsByTable.get(target)!;
          const toCols = parts.map((p, i) => qi(p.to ?? targetPks[i]!)).join(", ");
          const onDel = fkAction(parts[0]!.on_delete);
          const onUpd = fkAction(parts[0]!.on_update);
          // named by Postgres, which keeps a name to the 63 bytes it has and gives none twice
          await tx.unsafe(
            `alter table ${qi(t.name)} add foreign key (${fromCols}) references ${qi(target)} (${toCols})${onDel ? ` on delete ${onDel}` : ""}${onUpd ? ` on update ${onUpd}` : ""}`,
          );
        }

        for (const chk of t.checks) {
          try {
            await tx.savepoint(async (sp) => {
              await sp.unsafe(`alter table ${qi(t.name)} add constraint ${qi(chk.name)} check (${chk.expr})`);
            });
          } catch (e) {
            warnings.push(
              `table ${t.name}: skipped check "${chk.name}" (${e instanceof Error ? e.message : String(e)})`,
            );
          }
        }

        for (const idx of t.indexes) {
          await tx.unsafe(
            `create ${idx.unique ? "unique " : ""}index if not exists ${qi(idx.name)} on ${qi(t.name)} (${idx.cols.map(qi).join(", ")})`,
          );
        }
      }
    });

    // 6. Export live JS/CSS + places.json ready for `blank:in`, plus `sqlite-sql/` and `MIGRATE.md`.
    const exportedCode: string[] = [];
    const exportedSql: string[] = [];
    if (outDir) {
      await mkdir(outDir, { recursive: true });
      for (const item of liveCode) {
        if (item.name.endsWith(".sql")) exportedSql.push(item.name);
        else {
          await Bun.write(join(outDir, item.name), item.code);
          exportedCode.push(item.name);
        }
      }
      if (liveOrder.length) await Bun.write(join(outDir, "places.json"), `${JSON.stringify(liveOrder, null, 2)}\n`);
      if (exportedSql.length || originalTableDdl) {
        const sqlDir = join(outDir, "sqlite-sql");
        await mkdir(sqlDir, { recursive: true });
        for (const item of liveCode) {
          if (item.name.endsWith(".sql")) await Bun.write(join(sqlDir, item.name), item.code);
        }
        if (originalTableDdl) await Bun.write(join(sqlDir, "tables.sql"), `${originalTableDdl}\n`);
      }
      const nextStep = exportedSql.length
        ? `1. Unset \`BLANK\` (keeping \`ROOT_TOKEN\`, \`WRITER_TOKEN\`, \`LINK_KEY\`, \`POSTGRES_URL\`/\`DATABASE_URL\`, \`POSTGRES_TRIAL_URL\` for a restricted non-superuser trial role, and \`S3_*\`) so Blank boots on PostgreSQL.\n2. Translate each file in \`sqlite-sql/*.sql\` to PostgreSQL syntax into this folder (\`*.sql\`) using \`.claude/skills/catboat/reference/postgres.md\` (or Blank MCP's \`postgres\` reference).\n3. Push as one assembly: \`bun run blank:in <writer-door> ${outDir} "PostgreSQL views and triggers"\`, verify in Preview against your migrated data, and click Approve.\n`
        : exportedCode.length
          ? `1. Unset \`BLANK\` so Blank boots on PostgreSQL.\n2. Push the exported UI files directly: \`bun run blank:in <writer-door> ${outDir} "Migrated to PostgreSQL"\`, verify in Preview, and click Approve.\n`
          : `Unset \`BLANK\` (keeping \`ROOT_TOKEN\`, \`WRITER_TOKEN\`, \`LINK_KEY\`, and \`POSTGRES_URL\`/\`DATABASE_URL\`) and start Blank on PostgreSQL.\n`;
      const summary = [
        `# Migration to PostgreSQL (schema \`${schema}\`)`,
        "",
        `- Members: ${members.length}, Links: ${links.length}, Accounts: ${accounts.length}, Sessions: ${sessions.length}`,
        `- Files metadata: ${files.length}${filesFrom && filesTo ? ` (${filesCopied} copied to target store)` : ""}, Audit trail: ${trail.length}`,
        `- Cells: ${kept("catboat_cell")}, Credentials: ${kept("catboat_compute_credential")}`,
        `- App tables: ${appTables.length ? appTables.map((t) => `${t.name} (${t.rows.length})`).join(", ") : "none"}`,
        `- Exported JS, CSS and needs: ${exportedCode.length ? exportedCode.join(", ") : "none"}`,
        `- SQLite SQL awaiting translation in \`sqlite-sql/\`: ${exportedSql.length ? exportedSql.join(", ") : "none"}`,
        ...(warnings.length ? ["", "## Warnings", ...warnings.map((w) => `- ${w}`)] : []),
        "",
        "## Next steps",
        "",
        nextStep,
      ].join("\n");
      await Bun.write(join(outDir, "MIGRATE.md"), summary);
    }

    return {
      schema,
      members: members.length,
      links: links.length,
      accounts: accounts.length,
      sessions: sessions.length,
      files: files.length,
      filesCopied,
      trail: trail.length,
      cells: kept("catboat_cell"),
      credentials: kept("catboat_compute_credential"),
      tables: appTables.map((t) => ({ name: t.name, rows: t.rows.length })),
      exported: { code: exportedCode, sql: exportedSql, ...(outDir ? { outDir } : {}) },
      warnings,
    };
  } finally {
    db.close();
  }
}
