// Brings the assemblies of a 0.3.x store to 0.4: its tables, whose names and columns changed, and the files that its assemblies
// hold, which were written for an older catboat. It is apart from what every start runs, so that it can be deleted once no
// 0.3.x store is left.
//
// Each file is rewritten if that is safe (`carry-sql.ts`, `carry-page-code.ts`), and otherwise is kept as it was, with the reason:
//
//   in an assembly that waits   the assembly fails, and says why, until it is written again
//   live                        every live file is moved into one assembly that waits and says why. The app then starts with
//                               all its rows, and a blank page
//   replaced since              nothing, as it is only history
import type { Database } from "bun:sqlite";

import { dropViews, has, record } from "../../store/sqlite/migrations.ts";
import { carryScript, carryStyle } from "./carry-page-code.ts";
import { type Carried, carrySql, fieldNames, migrationNameOf } from "./carry-sql.ts";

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
