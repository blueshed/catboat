// The assemblies' tables on SQLite, made, and brought forward from a store of any version before.
import type { Database } from "bun:sqlite";

import type { Migrations } from "../../features/people/members/members.ts";
import { dropViews, has, migrations, withoutViews } from "../../store/sqlite/migrations.ts";
import tables from "./assemblies.tables.sql" with { type: "text" };
import { preflightRetainedUpgrade, upgradeRetained } from "./upgrade.ts";

/** Make the assemblies' tables, or bring forward those there are. Answers what the members' migrations are to run once: the
 * SQL that was live on a store from before 0.5.0. */
export function assemblyTables(db: Database): Migrations {
  preflightRetainedUpgrade(db);
  const step = migrations(db);
  // a step's name is kept in every store that ran it, so it stays as it was said
  step("catboat's own assembly tables are catboat_*", () => {
    // only on a store whose assemblies had these tables: an app may have an `assembly` table of its own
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
  // a store made before needs were said has a code table whose names can't be one: it is made again, as the tables
  // say it now, and what it held kept
  const remakeCodeTable = (needsUpdate: (def: string) => boolean) => {
    const { sql } = db
      .query<{ sql: string }, []>(`select sql from sqlite_master where name = 'catboat_assembly_code'`)
      .get()!;
    if (!needsUpdate(sql)) return;
    withoutViews(db, () => {
      db.run(`alter table catboat_assembly_code rename to catboat_assembly_code_was`);
      db.run(tables);
      db.run(`insert into catboat_assembly_code (assembly, name, code, since)
        select assembly, name, code, since from catboat_assembly_code_was`);
      db.run(`drop table catboat_assembly_code_was`);
    });
  };
  step("an assembly says what it needs", () => remakeCodeTable((def) => !def.includes(".needs.json")));
  step("an assembly holds its words for agents", () => remakeCodeTable((def) => !def.includes(".md")));
  step("an assembly runs its sql once", () => {
    remakeCodeTable((def) => def.includes(".migration.sql"));
    // Waiting drafts from before 0.5.0 were tried under rebuild-on-start SQL rules: preserve their files for the
    // author, but clear old trial and Preview evidence so they re-try under run-once migration rules.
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
  });

  // A pre-0.5.0 store kept `*.sql` in `catboat_assembly_live` and rebuilt it at every start, in name order. Promote
  // those live SQL files once inside `members()`'s migration transaction so their views and triggers become permanent
  // migrated objects.
  const liveSqlRows = db
    .query<{ code: string }, []>(
      `select c.code from catboat_assembly_live l
       join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
       where l.name glob '*.sql' order by l.name`,
    )
    .all();
  return liveSqlRows.length
    ? {
        "assembly sql runs once": [
          ...liveSqlRows.map(({ code }) => code).filter((c) => c.trim()),
          `delete from catboat_assembly_live where name glob '*.sql';`,
        ].join("\n;\n"),
      }
    : {};
}
