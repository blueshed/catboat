// An assembly's SQL on PostgreSQL: how it is run (`migratePg`), and what may be told of a fault in it (`explainPg`). What it may
// not do is checked by `checkAssemblySql` (`src/store/postgres/sql.ts`), and the order things are done in is `approval.ts`'s.
import type { SQL, TransactionSQL } from "bun";

import { settlePg } from "../../features/compute/postgres/copy.ts";
import type { PostgresRemake } from "../../features/people/members/postgres/members.ts";
import { runAsync } from "../../store/in-write.ts";
import { guardAssemblyMigrationPg } from "../../store/postgres/migrations.ts";
import { checkAssemblySql, quoteName, rowsPg } from "../../store/postgres/sql.ts";
import { viewOf } from "../../store/store.ts";
import { No } from "../../store/write.ts";
import { checkGuards, firstRepeated, runMigrations, type SqlFile, whyRemade } from "../approval.ts";

/** Whether some words are written, as a quoted string, in the schema's views and functions or in an assembly's code. A name
 * (`isName`) may be written there with no quotes, too. */
async function isWrittenInSql(on: SQL, schema: string, words: string, isName = false): Promise<boolean> {
  const quoted = [`'${words.replaceAll("'", "''")}'`, ...(isName ? [`"${words.replaceAll('"', '""')}"`] : [])];
  const bare = isName && /^[a-z_][a-z0-9_]*$/.test(words) ? `\\m${words}\\M` : null;
  const rows = (await on.unsafe(
    `select 1 from (
       select code from ${quoteName(schema)}.catboat_assembly_code
       union all
       select pg_get_viewdef(c.oid, true) from pg_class c join pg_namespace n on n.oid = c.relnamespace
       where n.nspname = $1 and c.relkind = 'v'
       union all
       select p.prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname = $1
     ) as written (words)
     where exists (select 1 from jsonb_array_elements_text($2::text::jsonb) as q where position(q in words) > 0)
        or words ~* $3
     limit 1`,
    [schema, JSON.stringify(quoted), bare],
  )) as unknown[];
  return rows.length > 0;
}

/** What PostgreSQL said of a fault, as the writer of an assembly may be told it (`explain`, `src/building/sql.ts`): what it
 * quotes may come from any member's row, and is told only where it is written in SQL. `on` must be able to read `schema`. */
export async function explainPg(on: SQL, schema: string, e: unknown): Promise<string> {
  if (e instanceof FileError) return `${e.file}: ${await explainPg(on, schema, e.why)}`;
  const { errno, message } = e as { errno?: string; message: string };
  if (typeof errno !== "string") return message;
  const isRaised = errno.startsWith("P0");
  if (isRaised)
    return (await isWrittenInSql(on, schema, message)) ? message : "a rule refused it, in words its SQL doesn't say";
  let told = message;
  for (const [all, words, name] of message.matchAll(/(?:'((?:[^']|'')*)'|"([^"]+)")/g)) {
    const isName = name !== undefined;
    const quoted = isName ? name : words!.replaceAll("''", "'");
    if (!(await isWrittenInSql(on, schema, quoted, isName))) told = told.replace(all, isName ? '"…"' : "'…'");
  }
  return told;
}

/** A fault in one of an assembly's own files. */
export class FileError extends Error {
  constructor(
    readonly file: string,
    readonly why: unknown,
  ) {
    super(`${file}: ${(why as Error).message}`);
  }
}

/** The app an assembly is made live on: what makes its docs and rules, what its links are encrypted with, and whether it has
 * compute. */
export type App = { remake: PostgresRemake; secret: string; compute: boolean };

/** Run an assembly's migrations, make the app's docs and rules again, and check what must still hold. The formulas that read a
 * cell they changed are worked out, as they are after any write. It is done in the schema that `tx` is in: the app's, or
 * a copy of it (`copy`). */
export async function migratePg(tx: TransactionSQL, assembly: number, { remake, secret, compute }: App, copy?: string) {
  // every file is checked before any is run
  const files = (await tx`
    select name, code from catboat_assembly_code where assembly = ${assembly} and name like '%.sql' and code <> ''
  `) as SqlFile[];
  const schemas = ((await tx`select nspname as name from pg_namespace`) as { name: string }[]).map(({ name }) => name);
  for (const { name, code } of files)
    try {
      checkAssemblySql(code, schemas);
    } catch (e) {
      throw new FileError(name, e);
    }

  const runFile = ({ name, code }: SqlFile) =>
    tx.unsafe(code).catch((e: unknown) => {
      throw new FileError(name, e);
    });
  await guardAssemblyMigrationPg(
    tx,
    copy ?? remake.schema,
    () => runAsync(runMigrations(rowsPg(tx), assembly, runFile)),
    (name, kind, onView) => new No(whyRemade(name, kind, onView)),
  );
  await remake(tx, copy);
  await runAsync(checkGuards(rowsPg(tx), "1"));
  if (compute) await settlePg(tx, secret);
}

/** Say which thing a doc gives twice, with fields that differ, if any doc does, as a trial on SQLite says it
 * (`whatIsRepeated`, `src/building/sql.ts`). */
export async function whatIsRepeatedPg(tx: TransactionSQL, schema: string): Promise<string | undefined> {
  const suspects = (await tx`
    select distinct who, doc from docs where who not like 'compute/%'
    group by who, doc, kind, key
    having count(distinct coalesce(fields::text, 'null')) > 1 or bool_or(fields::text ~ '"fields": (\\{|null)')
  `) as { who: string; doc: string }[];
  for (const { who, doc } of suspects) {
    const thing = firstRepeated(
      await tx`select kind, key, fields::text as fields from docs where who = ${who} and doc = ${doc}`,
    );
    if (!thing) continue;
    const view = viewOf(doc);
    const [found] = (await tx`
      select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${schema} and c.relname = ${view} and c.relkind = 'v'
    `) as unknown[];
    const kind = (await isWrittenInSql(tx, schema, thing.kind)) ? thing.kind : "a thing";
    return `${kind} is said twice in ${found ? `a doc of ${view}` : "a doc"}, differently`;
  }
}
