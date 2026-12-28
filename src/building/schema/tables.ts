// Makes the assemblies' tables on SQLite, or brings those of an older store up to this version. Each step is run once in a store,
// and recorded there by its name, so a step's name can't be changed.
import type { Database } from "bun:sqlite";

import { dropViews, has, migrations, withoutViews } from "../../store/sqlite/migrations.ts";
import { type Migrations } from "../../store/store.ts";
import tables from "./assemblies.tables.sql" with { type: "text" };
import { preflightRetainedUpgrade, upgradeRetained } from "./upgrade.ts";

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
