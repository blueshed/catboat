// The app's own tables: read from the SQLite store, and made again in PostgreSQL with their rows, what they point at, their
// checks and their indexes.
import type { Database } from "bun:sqlite";

import type { TransactionSQL } from "bun";

import { quoteName } from "../../store/postgres/sql.ts";
import { countUnnamedChecks, extractNamedChecks, pgBaseType, translateDefault } from "./column-types.ts";
import { put, type Row, rowsOf } from "./rows.ts";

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

/** The tables SQLite keeps for one of its full-text search. */
const FTS_SUFFIXES = ["_data", "_idx", "_content", "_docsize", "_config"];

function fkAction(action: string): string {
  const up = action.toUpperCase();
  return up === "CASCADE" || up === "SET NULL" || up === "SET DEFAULT" || up === "RESTRICT" ? up : "";
}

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
export function appTables(db: Database, warnings: string[]) {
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
      const cols = db.query<SqliteCol, []>(`pragma table_info(${quoteName(name)})`).all();
      const pk = cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk);
      return {
        name,
        sql,
        cols,
        pk: pk.map((c) => c.name),
        types: new Map(cols.map((c) => [c.name, pgBaseType(c.type)])),
        fks: db.query<SqliteFk, []>(`pragma foreign_key_list(${quoteName(name)})`).all(),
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
export function indexesOf(db: Database, table: string, warnings: string[]) {
  const unique: string[][] = [];
  const made: { name: string; unique: boolean; cols: string[] }[] = [];
  for (const index of db.query<SqliteIndex, []>(`pragma index_list(${quoteName(table)})`).all()) {
    if (index.origin === "pk") continue;
    const cols = db.query<SqliteIndexCol, []>(`pragma index_info(${quoteName(index.name)})`).all();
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

const listed = (cols: string[]) => cols.map(quoteName).join(", ");

/** Make one of the app's tables with its rows, before what it points at is there to be asked. */
export async function makeTable(
  db: Database,
  tx: TransactionSQL,
  table: AppTable,
  unique: string[][],
  warnings: string[],
) {
  const { name, cols, pk, types, serial, rows } = table;
  const defs = cols.map((col) => {
    const type = types.get(col.name)!;
    const { sql, warning } = translateDefault(col.dflt_value, type);
    if (warning) warnings.push(`table ${name}.${col.name}: ${warning}`);
    const numbered = serial === col.name ? " generated by default as identity" : col.notnull ? " not null" : "";
    return `${quoteName(col.name)} ${type}${numbered}${sql ? ` default ${sql}` : ""}`;
  });
  if (pk.length) defs.push(`primary key (${listed(pk)})`);
  for (const set of unique) defs.push(`unique (${listed(set)})`);
  await tx.unsafe(`create table ${quoteName(name)} (${defs.join(", ")})`);
  await put(db, tx, name, [...types], rows, warnings);
}

/** What a table asks of its rows, once every table has its own: what it points at, its named checks, and its indexes. */
export async function holdTable(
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
      `alter table ${quoteName(name)} add foreign key (${listed(parts.map((p) => p.from))}) references ${quoteName(table)} (${listed(to)})` +
        `${gone && ` on delete ${gone}`}${changed && ` on update ${changed}`}`,
    );
  }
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
  for (const { name: index, unique, cols } of indexes)
    await tx.unsafe(
      `create ${unique ? "unique " : ""}index if not exists ${quoteName(index)} on ${quoteName(name)} (${listed(cols)})`,
    );
}
