// A SQLite store moved to PostgreSQL: catboat's own tables as they are, ids, sealed links and all; each of the app's made again
// as PostgreSQL says it, its rows put in; the kept files copied, where a store to put them in is said; and the app's live
// code put in a folder, its SQL apart, as SQL is written another way there. What can't be moved is said, or stops it.
// It goes in four steps, each a function here: the store is read, the files are copied, all of it is written in one
// transaction, and what was moved is told. The parts are in `src/app/to-postgres/`.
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
import { copyFiles, exportCode, liveCode } from "./app-code.ts";
import { appTables, holdTable, indexesOf, makeTable } from "./app-tables.ts";
import { moveOwn, NOT_MOVED, OWN } from "./catboat-tables.ts";
import { type Row, rowsOf, syncIdentity } from "./rows.ts";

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

/** Catboat's own tables that the store has, each with its rows. */
function ownTables(db: Database, warnings: string[]) {
  const own = new Map(OWN.filter((name) => has(db, name)).map((name) => [name, rowsOf(db, name)]));
  // a key is a number or words, which JSON tells apart
  for (const row of own.get("catboat_trail") ?? [])
    if (row.key != null) row.key = typeof row.key === "bigint" ? row.key.toString() : JSON.stringify(row.key);
  for (const { name } of db
    .query<{ name: string }, []>(`select name from sqlite_master where type = 'table' and name glob 'catboat_*'`)
    .all())
    if (!own.has(name) && !NOT_MOVED.has(name) && rowsOf(db, name).length)
      warnings.push(`left behind ${rowsOf(db, name).length} row(s) of ${name}, which isn't moved`);
  return own;
}

/** The last number each `autoincrement` table gave: none is given again. */
const numbersGiven = (db: Database) =>
  new Map(
    has(db, "sqlite_sequence")
      ? db
          .query<{ name: string; seq: number }, []>(`select name, seq from sqlite_sequence`)
          .all()
          .map(({ name, seq }) => [name, seq])
      : [],
  );

/** All that is moved, read from the store. */
function readStore(db: Database, outDir: string | undefined, warnings: string[]) {
  if (!has(db, "member")) throw new Error("source SQLite database has no member table");
  const members = rowsOf(db, "member");
  if (!members.some(({ id }) => Number(id) === 1))
    throw new Error("source SQLite database has no member 1, who owns it");

  const own = ownTables(db, warnings);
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
  return { members, own, tables, pointed, indexes, code, version, files, given: numbersGiven(db) };
}
type Read = ReturnType<typeof readStore>;

/** Stops where a schema has members: a store is moved into one that is new. */
async function refuseUsed(sql: SQL, schema: string) {
  const [at] = (await sql`select to_regclass(${`${quoteName(schema)}.member`}) is not null as made`) as {
    made: boolean;
  }[];
  if (!at!.made) return;
  const [has] = (await sql.unsafe(`select count(*)::int as n from ${quoteName(schema)}.member`)) as { n: number }[];
  if (has!.n > 0)
    throw new Error(`target schema "${schema}" already has ${has!.n} member(s); migrate into an empty schema`);
}

/** Write what was read into a schema, all of it or none. */
const writeStore = (db: Database, sql: SQL, schema: string, read: Read, warnings: string[]) =>
  sql.begin(async (tx) => {
    const { members, own, tables, pointed, indexes, version, given } = read;
    await tx.unsafe(`create schema if not exists ${quoteName(schema)}; set local search_path to ${quoteName(schema)}`);
    for (const made of [membersTablesSql, assembliesTablesSql, filesTablesSql, trailTablesSql]) await tx.unsafe(made);
    if (own.has("catboat_cell")) await computeTablesPg(tx);
    await refuseUsed(tx, schema);

    // each member, and then who invited them, who may come after
    const invited = members.filter(({ inviter }) => inviter != null);
    const alone = members.map((m): Row => ({ ...m, inviter: null, agent: m.agent ?? 0, said: m.said ?? "{}" }));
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

/** How many of each were moved. */
function counted(schema: string, { members, own, tables, files }: Read, filesCopied: number) {
  const count = (table: string) => own.get(table)?.length ?? 0;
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

/** What was moved, in words, as `MIGRATE.md` begins. */
const movedSaid = (done: ReturnType<typeof counted>, warnings: string[]) => [
  `# Moved to PostgreSQL (schema \`${done.schema}\`)`,
  "",
  `- Members: ${done.members}, links: ${done.links}, accounts: ${done.accounts}, sessions: ${done.sessions}`,
  `- Files: ${done.files}, copied: ${done.filesCopied}; the trail: ${done.trail}`,
  `- Cells: ${done.cells}, credentials: ${done.credentials}`,
  `- The app's tables: ${done.tables.map(({ name, rows }) => `${name} (${rows})`).join(", ") || "none"}`,
  ...warnings.map((said) => `- **${said}**`),
];

/** The SQL that made the app's tables, as the store has it. */
const tablesSaid = (db: Database) =>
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
    db.run("begin"); // read as it is now, whatever is written in it meanwhile
    const read = readStore(db, outDir, warnings);
    await refuseUsed(sql, schema);
    // the files first: where one can't be copied, the database is as it was, and the move is made again
    const filesCopied = filesFrom && filesTo ? await copyFiles(read.files, filesFrom, filesTo, warnings) : 0;
    await writeStore(db, sql, schema, read, warnings);
    const done = counted(schema, read, filesCopied);
    const exported = outDir
      ? await exportCode(outDir, read.code, tablesSaid(db), movedSaid(done, warnings))
      : { code: [], sql: [] };
    return { ...done, exported, warnings };
  } finally {
    db.close();
  }
}
