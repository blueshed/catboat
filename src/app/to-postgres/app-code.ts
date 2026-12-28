// Moves the app's code and its files: the code that is live is read from the store and written in a folder, for a person or an
// agent to send to the new app, and each kept file is copied.
import type { Database } from "bun:sqlite";
import { mkdir } from "node:fs/promises";
import { join } from "node:path";

import type { Store } from "../../features/files/files.ts";
import { has } from "../../store/sqlite/migrations.ts";

/** Copy each kept file that isn't there already, and answer how many were copied. */
export async function copyFiles(names: string[], from: Store, to: Store, warnings: string[]) {
  let copied = 0;
  for (const name of names) {
    const key = name.slice("file:".length);
    if (await to.file(key).exists()) continue;
    const source = from.file(key);
    if (!(await source.exists())) {
      warnings.push(`file ${name} missing from source store`);
      continue;
    }
    await to.file(key).write(await new Response(source.stream()).bytes(), { type: Bun.file(key).type });
    copied++;
  }
  return copied;
}

/** The app's live code, in the order it runs, and its version. A draft that waits for approval isn't moved. In a store that
 * has no live `*.sql` files, what the assemblies' migrations made is in the database alone, so the app's views and triggers are
 * read from there, as `views.sql`. */
export function readLiveCode(db: Database, warnings: string[]) {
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

/** Write the app's code in a folder, laid out as `bun run blank:in` reads it. The SQL goes in a folder of its own, because it
 * must be written again for PostgreSQL. `MIGRATE.md` says what was moved and what to do next. */
export async function exportCode(
  outDir: string,
  code: { name: string; code: string }[],
  tables: string,
  moved: string[],
) {
  await mkdir(outDir, { recursive: true });
  const isSql = ({ name }: { name: string }) => name.endsWith(".sql");
  for (const file of code) await Bun.write(join(outDir, isSql(file) ? "sqlite-sql" : "", file.name), file.code);
  const names = code.map(({ name }) => name);
  const sql = names.filter((name) => isSql({ name }));
  const pageCode = names.filter((name) => !isSql({ name }));
  if (pageCode.length) await Bun.write(join(outDir, "places.json"), `${JSON.stringify(pageCode, null, 2)}\n`);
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
      `- JS, CSS, words and needs: ${pageCode.join(", ") || "none"}`,
      `- SQL to be written again, in \`sqlite-sql/\`: ${sql.join(", ") || "none"}`,
      "",
      "## Next steps",
      "",
      ...steps.map((step, i) => `${i + 1}. ${step}`),
      "",
    ].join("\n"),
  );
  return { code: pageCode, sql, outDir };
}
