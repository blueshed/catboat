// Makes the assemblies' tables on SQLite, or brings those of an older store up to this version. Each step is run once in a store,
// and recorded there by its name, so a step's name can't be changed.
import type { Database } from "bun:sqlite";

import type { Migrations } from "../core/store.ts";
import { dropViews, has, migrations, record, withoutViews } from "../sqlite/migrations.ts";
import tables from "./assemblies.tables.sql" with { type: "text" };
import { type Carried, carryScript, carrySql, carryStyle, fieldNames, migrationNameOf } from "./carry.ts";

/** Answers what `members` is to run once, as one of the app's migrations (`liveSqlOnce`). */
export function assemblyTables(db: Database): Migrations {
  preflightRetainedUpgrade(db);
  const step = migrations(db);
  step("catboat's own assembly tables are catboat_*", () => {
    // `assembly_live` tells catboat's tables from an app's own `assembly`
    if (!has(db, "assembly_live")) return;
    dropViews(db);
    db.run(`drop index if exists assembly_by; drop index if exists assembly_live_assembly;
      alter table assembly rename to catboat_assembly;
      alter table assembly_code rename to catboat_assembly_code;
      alter table assembly_live rename to catboat_assembly_live;
      ${has(db, "assembly_seen") ? "alter table assembly_seen rename to catboat_assembly_seen;" : ""}`);
  });
  step("catboat's assembly tables", () => {
    db.run(tables);
  });
  step("assemblies use draft, version, tested, and migrations", () => {
    upgradeRetained(db);
  });
  step("an assembly says what it needs", () => renewCodeTable(db, (sql) => !sql.includes(".needs.json")));
  step("an assembly holds its words for agents", () => renewCodeTable(db, (sql) => !sql.includes(".md")));
  step("an assembly runs its sql once", () => {
    renewCodeTable(db, (sql) => sql.includes(".migration.sql"));
    tryWaitingAgain(db);
  });
  return liveSqlOnce(db);
}

/** Make the table of files again as it is now, with its rows, where the SQL that made it is older. The names it lets a file have
 * are in a check, which SQLite can't change in place. */
function renewCodeTable(db: Database, isOlder: (sql: string) => boolean) {
  const { sql } = db
    .query<{ sql: string }, []>(`select sql from sqlite_master where name = 'catboat_assembly_code'`)
    .get()!;
  if (!isOlder(sql)) return;
  withoutViews(db, () => {
    db.run(`alter table catboat_assembly_code rename to catboat_assembly_code_was`);
    db.run(tables);
    db.run(`insert into catboat_assembly_code (assembly, name, code, since)
      select assembly, name, code, since from catboat_assembly_code_was`);
    db.run(`drop table catboat_assembly_code_was`);
  });
}

/** An assembly's SQL ran at every start before 0.5.0, and runs once since. One that waits with SQL in it was tried by the old
 * rule, so it is to be tried, and previewed, again. */
function tryWaitingAgain(db: Database) {
  db.run(
    `delete from catboat_assembly_seen where assembly in (
       select id from catboat_assembly where approved is null
         and exists (select 1 from catboat_assembly_code c where c.assembly = catboat_assembly.id and c.name glob '*.sql')
     )`,
  );
  db.run(
    `update catboat_assembly set tested = null, fails = null where approved is null and coalesce(fails, 0) = 0
       and exists (select 1 from catboat_assembly_code c where c.assembly = catboat_assembly.id and c.name glob '*.sql')`,
  );
}

/** The SQL that is live in a store from before 0.5.0, as a migration: run once more, what it makes is there for good. */
function liveSqlOnce(db: Database): Migrations {
  const live = db
    .query<{ code: string }, []>(
      `select c.code from catboat_assembly_live l
       join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
       where l.name glob '*.sql' order by l.name`,
    )
    .all();
  if (!live.length) return {};
  const sql = live.map(({ code }) => code).filter((code) => code.trim());
  return {
    "assembly sql runs once": [...sql, `delete from catboat_assembly_live where name glob '*.sql';`].join("\n;\n"),
  };
}

// Brings the assemblies of a 0.3.x store to 0.4: its tables, whose names and columns changed, and the files that its assemblies
// hold, which were written for an older catboat. It is apart from what every start runs, so that it can be deleted once no
// 0.3.x store is left.
//
// Each file is rewritten if that is safe (`carry.ts`), and otherwise is kept as it was, with the reason:
//
//   in an assembly that waits   the assembly fails, and says why, until it is written again
//   live                        every live file is moved into one assembly that waits and says why. The app then starts with
//                               all its rows, and a blank page
//   replaced since              nothing, as it is only history

/** A file that an assembly of 0.3.x holds: a live one, one in an assembly that waits, or one replaced since. */
export type OldFile = { assembly: number; name: string; code: string; state: "live" | "waiting" | "historical" };

const readFiles = (db: Database, assemblyTable: "assembly" | "catboat_assembly") =>
  db
    .query<OldFile, []>(
      `select c.assembly, c.name, c.code,
         case when l.name is not null then 'live' when a.approved is null then 'waiting' else 'historical' end state
       from ${assemblyTable}_code c join ${assemblyTable} a on a.id = c.assembly
       left join ${assemblyTable}_live l on l.assembly = c.assembly and l.name = c.name
       order by c.assembly, c.name`,
    )
    .all();

const describe = ({ assembly, state, name }: OldFile) => `assembly ${assembly} (${state}) ${name}`;

/** Refuse a store that 0.4 can't bring forward, before anything in it is changed: one that 0.3.16 hasn't been started on; or
 * one with a file named `.html` or `.md`, or with two files that would come to have one name. */
export function preflightRetainedUpgrade(db: Database) {
  if (!has(db, "assembly_live")) return;
  if (!has(db, "assembly", "places"))
    throw new Error("This store is from before 0.3.16: start it on 0.3.16 first, then on this version");
  const files = readFiles(db, "assembly");
  const issues = files
    .filter(({ name }) => /\.(html|md)$/.test(name))
    .map(
      (file) =>
        `${describe(file)}: pre-0.2.0 .html/.md leftover is no longer supported in 0.4.0 — remove it before upgrading`,
    );
  const byPlace = Map.groupBy(
    files.filter(({ state }) => state !== "historical"),
    ({ state, assembly }) => (state === "live" ? "live code" : `assembly ${assembly}`),
  );
  for (const [place, together] of byPlace) {
    const names = together.map(({ name }) => name);
    if (names.includes("skill.sql") && names.includes("instructions.sql"))
      issues.push(`${place}: collides on rename skill.sql -> instructions.sql`);
  }
  if (issues.length) throw new Error(`Cannot upgrade retained assembly code:\n- ${issues.join("\n- ")}`);
}

/** Bring the tables and the files to 0.4, as is said at the top. */
export function upgradeRetained(db: Database) {
  if (has(db, "catboat_assembly", "draft")) return;
  const files = readFiles(db, "catboat_assembly");
  const live = files.filter(({ state }) => state === "live");
  const carried = carryAll(db, files, live);

  renameColumns(db);
  const liveIssues = issuesOf(live, carried);
  if (liveIssues.length) setLiveAside(db, live, carried, liveIssues);
  for (const [file, result] of carried) {
    const isSetAside = result.issues.length > 0 || (file.state === "live" && liveIssues.length > 0);
    if (!isSetAside && result.code !== file.code) keepCarried(db, file, result, live);
  }
  const waiting = files.filter(({ state }) => state === "waiting");
  for (const [assembly, itsFiles] of Map.groupBy(waiting, (file) => file.assembly))
    renewDraft(db, assembly, itsFiles, carried);
  renameFiles(db);
}

function carryAll(db: Database, files: OldFile[], live: OldFile[]) {
  const sqlOf = (some: OldFile[]) => some.filter(({ name }) => name.endsWith(".sql")).map(({ code }) => code);
  const carried = new Map<OldFile, Carried>();
  for (const together of Map.groupBy(files, ({ assembly }) => assembly).values()) {
    // the fields a script or a style may name are those in the live SQL, or in its own assembly's
    const fields = fieldNames([...sqlOf(live), ...sqlOf(together)]);
    const names = new Set(together.map(({ name }) => name));
    for (const file of together) carried.set(file, carryFile(db, file, names, fields));
  }
  return carried;
}

function carryFile(db: Database, file: OldFile, beside: Set<string>, fields: Set<string>): Carried {
  const { name, code } = file;
  if (name.endsWith(".migration.sql"))
    return {
      code,
      tables: "",
      issues: ["pre-0.4.0 store already has a .migration.sql file (which becomes run-once in 0.4.0)"],
    };
  if (!code) return { code, tables: "", issues: [] };
  if (name.endsWith(".css")) return { tables: "", ...carryStyle(code, fields) };
  if (name.endsWith(".js")) return { tables: "", ...carryScript(code, fields) };
  return carrySql(db, file, beside);
}

const issuesOf = (files: OldFile[], carried: Map<OldFile, Carried>) =>
  files.flatMap((file) => carried.get(file)!.issues.map((issue) => `${describe(file)}: ${issue}`));

const setAsideWords = (issues: string[]) =>
  `Set aside from 0.3.x upgrade (fix these files for 0.4 before approving):\n- ${issues.join("\n- ")}`;

function renameColumns(db: Database) {
  dropViews(db);
  db.run(`
    alter table catboat_assembly rename column version to draft;
    alter table catboat_assembly rename column turn to version;
    alter table catboat_assembly rename column tried to tested;
    update catboat_assembly set fails = 0 where tested is not null and fails is null;
  `);
  if (!has(db, "catboat_assembly_seen", "draft"))
    db.run(`
      alter table catboat_assembly_seen rename column version to draft;
      alter table catboat_assembly_seen rename column turn to version;
    `);
}

/** Move the live files into a new assembly, which waits and says what is wrong. */
function setLiveAside(db: Database, live: OldFile[], carried: Map<OldFile, Carried>, liveIssues: string[]) {
  const { lastInsertRowid: assembly } = db.run(
    `insert into catboat_assembly (says, by, tested, fails, against)
     select ?1, (select min(id) from member), ?1, 1, (select coalesce(max(version), 0) from catboat_assembly)`,
    [setAsideWords(liveIssues)],
  );
  for (const file of live) {
    // a step has been run already, and would be run again when this is approved
    if (file.name.endsWith(".step.sql")) continue;
    const { code, issues } = carried.get(file)!;
    db.run(`insert into catboat_assembly_code (assembly, name, code) values (?, ?, ?)`, [
      assembly,
      file.name,
      issues.length ? file.code : code,
    ]);
  }
  db.run(`delete from catboat_assembly_live`);
}

/** Put a file's new code in its place, and the tables taken out of it, if there were any, in a migration beside it. */
function keepCarried(db: Database, { assembly, name, state }: OldFile, { code, tables }: Carried, live: OldFile[]) {
  // an empty file takes away the live one by its name. With no live one, a file left empty has no use
  if (code || live.some((file) => file.name === name))
    db.run(`update catboat_assembly_code set code = ? where assembly = ? and name = ?`, [code, assembly, name]);
  else db.run(`delete from catboat_assembly_code where assembly = ? and name = ?`, [assembly, name]);
  if (!tables) return;
  if (state === "waiting")
    db.run(`insert into catboat_assembly_code (assembly, name, code) values (?, ?, ?)`, [
      assembly,
      migrationNameOf(name),
      tables,
    ]);
  // these tables are in the store already. The record says that this file made them, though it no longer shows it
  else record(db, `assembly ${assembly}: ${name} (tables)`);
}

/** Make an assembly that waits a new draft, if any file of it was changed or couldn't be, for it to be looked at and tried
 * again. */
function renewDraft(db: Database, assembly: number, files: OldFile[], carried: Map<OldFile, Carried>) {
  const issues = issuesOf(files, carried);
  const isChanged = files.some(
    (file) => carried.get(file)!.code !== file.code || /^skill\.sql$|\.step\.sql$/.test(file.name),
  );
  if (!issues.length && !isChanged) return;
  db.run(`delete from catboat_assembly_seen where assembly = ?`, [assembly]);
  db.run(`update catboat_assembly set draft = draft + 1, tested = null, fails = null where id = ?`, [assembly]);
  if (issues.length)
    db.run(
      `update catboat_assembly set says = coalesce(nullif(says, '') || char(10, 10), '') || ?1, tested = ?1, fails = 1
       where id = ?2`,
      [setAsideWords(issues), assembly],
    );
}

/** `*.step.sql` became `*.migration.sql`, and `skill.sql` became `instructions.sql`. An old assembly may hold a file by each
 * name, and then keeps both as they are. */
function renameFiles(db: Database) {
  db.run(`
    update or ignore catboat_assembly_code set name = substr(name, 1, length(name) - 9) || '.migration.sql'
      where name glob '*.step.sql';
    update or ignore catboat_assembly_code set name = 'instructions.sql' where name = 'skill.sql';
    update catboat_assembly_live set name = 'instructions.sql' where name = 'skill.sql';
    update catboat_forward set name = substr(name, 1, length(name) - 9) || '.migration.sql' where name glob 'assembly *: *.step.sql';
    update catboat_assembly set places =
      replace(replace(places, '.step.sql"', '.migration.sql"'), '"skill.sql"', '"instructions.sql"');
  `);
}
