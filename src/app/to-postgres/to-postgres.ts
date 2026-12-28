// Moves an app from SQLite to PostgreSQL. `sqliteToPostgres` does it in four steps:
//
//   readStore     read everything that is moved, and stop at what can't be
//   copyFiles     copy the kept files, where it is told which file store to put them in
//   writeStore    write it all in one transaction, so that a move which fails leaves nothing behind
//   exportCode    write the app's live code in a folder, with a page on what was moved and what to do next
//
// Members, links and ids stay as they are, so people's links go on working. The app's SQL isn't moved, as PostgreSQL's is
// written differently: it is put in the folder to be written again. What is left behind is a warning in the answer: one list,
// `warnings`, is given to every part of the move, and each adds to it.
import { Database } from "bun:sqlite";

import type { SQL } from "bun";

import assembliesTablesSql from "../../building/postgres/assemblies.pg.tables.sql" with { type: "text" };
import { computeTablesPg } from "../../features/compute/postgres/tables.ts";
import type { Store } from "../../features/files/files.ts";
import filesTablesSql from "../../features/files/postgres/files.pg.sql" with { type: "text" };
import trailTablesSql from "../../features/history/trail/postgres/trail.pg.sql" with { type: "text" };
import membersTablesSql from "../../features/people/members/postgres/members.pg.tables.sql" with { type: "text" };
import { checkIdent, quoteName } from "../../store/postgres/sql.ts";
import { has } from "../../store/sqlite/migrations.ts";
import { copyFiles, exportCode, readLiveCode } from "./app-code.ts";
import { addConstraints, createTable, readAppTables, readIndexes } from "./app-tables.ts";
import { insertCatboatRows, MOVED, NOT_MOVED } from "./catboat-tables.ts";
import { continueNumbering, readRows, type Row } from "./rows.ts";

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

const CODE_NAME = /^[a-z][a-z0-9.-]*\.(?:css|js|sql|md|needs\.json)$/;
const FILE_NAME = /^file:[0-9a-f]{64}\.[a-z0-9]{1,8}$/;

/** The rows of each of catboat's own tables that the store has. */
function readCatboatTables(db: Database, warnings: string[]) {
  const catboat = new Map(MOVED.filter((name) => has(db, name)).map((name) => [name, readRows(db, name)]));
  // the trail's key is JSON in PostgreSQL, which tells the number 1 from the words "1"
  for (const row of catboat.get("catboat_trail") ?? [])
    if (row.key != null) row.key = typeof row.key === "bigint" ? row.key.toString() : JSON.stringify(row.key);
  for (const { name } of db
    .query<{ name: string }, []>(`select name from sqlite_master where type = 'table' and name glob 'catboat_*'`)
    .all())
    if (!catboat.has(name) && !NOT_MOVED.has(name) && readRows(db, name).length)
      warnings.push(`left behind ${readRows(db, name).length} row(s) of ${name}, which isn't moved`);
  return catboat;
}

/** The last id that each `autoincrement` table gave. */
const readLastIds = (db: Database) =>
  new Map(
    has(db, "sqlite_sequence")
      ? db
          .query<{ name: string; seq: number }, []>(`select name, seq from sqlite_sequence`)
          .all()
          .map(({ name, seq }) => [name, seq])
      : [],
  );

/** Read everything that is moved. */
function readStore(db: Database, outDir: string | undefined, warnings: string[]) {
  if (!has(db, "member")) throw new Error("source SQLite database has no member table");
  const members = readRows(db, "member");
  if (!members.some(({ id }) => Number(id) === 1))
    throw new Error("source SQLite database has no member 1, who owns it");

  const catboat = readCatboatTables(db, warnings);
  const { tables, targets } = readAppTables(db, warnings);
  const indexes = new Map(tables.map(({ name }) => [name, readIndexes(db, name, warnings)]));
  const { code, version } = readLiveCode(db, warnings);
  const names = code.map(({ name }) => name);
  if (!outDir && names.length)
    warnings.push(`left behind ${names.join(", ")}: say a folder to have the app's code put there`);

  // each of these is written in a folder by its name, so a name with a path in it is refused
  const files = (catboat.get("catboat_file") ?? []).map(({ name }) => String(name));
  const badName = names.find((name) => !CODE_NAME.test(name)) ?? files.find((name) => !FILE_NAME.test(name));
  if (badName != null)
    throw new Error(`source SQLite database holds a file with a name catboat gives none: ${badName}`);
  return { members, catboat, tables, targets, indexes, code, version, files, lastIds: readLastIds(db) };
}
type StoreContents = ReturnType<typeof readStore>;

/** Refuse a schema that has members already, as an app is moved into an empty one. */
async function requireEmptySchema(sql: SQL, schema: string) {
  const [table] = (await sql`select to_regclass(${`${quoteName(schema)}.member`}) is not null as made`) as {
    made: boolean;
  }[];
  if (!table!.made) return;
  const [members] = (await sql.unsafe(`select count(*)::int as n from ${quoteName(schema)}.member`)) as { n: number }[];
  if (members!.n > 0)
    throw new Error(`target schema "${schema}" already has ${members!.n} member(s); migrate into an empty schema`);
}

/** Write what was read into the schema, all of it or none. */
const writeStore = (db: Database, sql: SQL, schema: string, read: StoreContents, warnings: string[]) =>
  sql.begin(async (tx) => {
    const { members, catboat, tables, targets, indexes, version, lastIds } = read;
    await tx.unsafe(`create schema if not exists ${quoteName(schema)}; set local search_path to ${quoteName(schema)}`);
    for (const made of [membersTablesSql, assembliesTablesSql, filesTablesSql, trailTablesSql]) await tx.unsafe(made);
    if (catboat.has("catboat_cell")) await computeTablesPg(tx);
    await requireEmptySchema(tx, schema); // again, as members may have been added since it was first asked

    // members go in without who invited them, and then with, as that member's row may come later
    const invited = members.filter(({ inviter }) => inviter != null);
    const alone = members.map((m): Row => ({ ...m, inviter: null, agent: m.agent ?? 0, said: m.said ?? "{}" }));
    await insertCatboatRows(db, tx, schema, new Map([["member", alone], ...catboat]), lastIds, warnings);
    for (const { id, inviter } of invited)
      await tx`update member set inviter = ${Number(inviter)} where id = ${Number(id)}`;
    // browsers keep an app's code for a year by its version number, so the numbers go on from the old app's
    if (version)
      await tx`
        insert into catboat_assembly (says, by, approved, approver, version, against, tested, fails)
        values ('Migrated from SQLite', 1, to_char(now() at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), 1, ${version},
          0, 'Migrated from SQLite.', 0)`;

    for (const table of tables) {
      await createTable(db, tx, table, indexes.get(table.name)!.unique, warnings);
      if (table.serial) await continueNumbering(tx, table.name, table.serial, lastIds.get(table.name));
    }
    for (const table of tables) await addConstraints(tx, table, targets, indexes.get(table.name)!.made, warnings);
  });

/** How many of each thing were moved. */
function countMoved(schema: string, { members, catboat, tables, files }: StoreContents, filesCopied: number) {
  const count = (table: string) => catboat.get(table)?.length ?? 0;
  return {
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
}

/** What was moved, as `MIGRATE.md` begins. */
const summaryLines = (done: ReturnType<typeof countMoved>, warnings: string[]) => [
  `# Moved to PostgreSQL (schema \`${done.schema}\`)`,
  "",
  `- Members: ${done.members}, links: ${done.links}, accounts: ${done.accounts}, sessions: ${done.sessions}`,
  `- Files: ${done.files}, copied: ${done.filesCopied}; the trail: ${done.trail}`,
  `- Cells: ${done.cells}, credentials: ${done.credentials}`,
  `- The app's tables: ${done.tables.map(({ name, rows }) => `${name} (${rows})`).join(", ") || "none"}`,
  ...warnings.map((said) => `- **${said}**`),
];

/** The `create table` of each of the app's tables. */
const tableStatements = (db: Database) =>
  db
    .query<{ sql: string }, []>(
      `select sql from sqlite_master where type = 'table' and name not glob 'sqlite_*' and name not glob 'catboat_*'
       and name <> 'member' order by rowid`,
    )
    .all()
    .map((t) => `${t.sql};`)
    .join("\n\n");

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
    db.run("begin"); // so that all of it is read as it is now, whatever a server writes meanwhile
    const read = readStore(db, outDir, warnings);
    await requireEmptySchema(sql, schema);
    // the files go first: if one can't be copied, nothing is in the database yet and the move can be tried again
    const filesCopied = filesFrom && filesTo ? await copyFiles(read.files, filesFrom, filesTo, warnings) : 0;
    await writeStore(db, sql, schema, read, warnings);
    const done = countMoved(schema, read, filesCopied);
    const exported = outDir
      ? await exportCode(outDir, read.code, tableStatements(db), summaryLines(done, warnings))
      : { code: [], sql: [] };
    return { ...done, exported, warnings };
  } finally {
    db.close();
  }
}
