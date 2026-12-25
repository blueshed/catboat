// An assembly's SQL on PostgreSQL: how it is read and run, and what is said where it fails. The order it goes in, and what
// must hold after, are `src/assembly-sql.ts`'s, on either database.
import type { SQL, TransactionSQL } from "bun";

import { checkGuards, liveSql, madeAtStarts, runSteps, twice } from "./assembly-sql.ts";
import { No } from "./catboat.ts";
import { settlePg } from "./postgres-compute.ts";
import { viewsPg } from "./postgres-made.ts";
import type { PostgresRemake } from "./postgres-members.ts";
import { ownPg, PG_SQL, qi, rowsPg } from "./postgres-sql.ts";
import { remade, viewsLeft } from "./sql.ts";
import { soon } from "./step.ts";
import { viewOf } from "./store.ts";

/** SQL run at every start, as `remade` holds it on SQLite. */
export const remadePg = (sql: string, label?: string) => remade(sql, label, PG_SQL);

/** Whether `words` are written in the schema's views and functions, or in an assembly's code, quoted as SQL quotes them;
 * a name (`ident`), as a word of its own too. */
async function writtenPg(on: SQL, schema: string, words: string, ident = false): Promise<boolean> {
  const quoted = [`'${words.replaceAll("'", "''")}'`, ...(ident ? [`"${words.replaceAll('"', '""')}"`] : [])];
  const bare = ident && /^[a-z_][a-z0-9_]*$/.test(words) ? `\\m${words}\\M` : null;
  const rows = (await on.unsafe(
    `select 1 from (
       select code from ${qi(schema)}.catboat_assembly_code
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

/** What went wrong with an assembly's SQL, in words a writer may read, as `fit` says it on SQLite: what Postgres quotes
 * may be a value from any member's row, so it is told only where SQL says it. `on` can read `schema`. */
export async function fitPg(on: SQL, schema: string, e: unknown): Promise<string> {
  if (e instanceof StepError) return `${e.file}: ${await fitPg(on, schema, e.raw)}`;
  const { errno, message } = e as { errno?: string; message: string };
  if (typeof errno !== "string") return message;
  if (/^P0/.test(errno))
    return (await writtenPg(on, schema, message)) ? message : "a rule refused it, in words its SQL doesn't say";
  let out = message;
  for (const m of message.matchAll(/(?:'((?:[^']|'')*)'|"([^"]+)")/g)) {
    const isSingle = m[1] !== undefined;
    const inner = isSingle ? m[1]!.replaceAll("''", "'") : m[2]!;
    if (!(await writtenPg(on, schema, inner, !isSingle))) out = out.replace(m[0], isSingle ? "'…'" : '"…"');
  }
  return out;
}

/** What is live of the assemblies' SQL: it may say no schema of the database's, but its own. */
export const liveSqlPg = (tx: TransactionSQL, schema: string) =>
  soon(
    liveSql(rowsPg(tx), (code, name) => {
      ownPg(code, [schema]);
      return remadePg(code, name);
    }),
  );

/** What failed of an assembly's own files, by its name. */
export class StepError extends Error {
  constructor(
    readonly file: string,
    readonly raw: unknown,
  ) {
    super(`${file}: ${(raw as Error).message}`);
  }
}

/** The app an assembly is made on: what makes its docs and rules, how its links are sealed, and whether it has compute. */
export type App = { remake: PostgresRemake; secret: string; compute: boolean };

/** Run an assembly's migrations, make the docs and rules again, and see that what must hold does; what they changed of the
 * cells is worked out with them, as a write's is. It is done where `tx` is: the app's own schema, or a `copy` of it. All its
 * SQL is read first (`ownPg`), beside the schemas this database has. */
export async function forwardPg(tx: TransactionSQL, assembly: number, { remake, secret, compute }: App, copy?: string) {
  const files = (await tx`
    select name, code from catboat_assembly_code where assembly = ${assembly} and name like '%.sql' and code <> ''
  `) as { name: string; code: string }[];
  const schemas = ((await tx`select nspname as name from pg_namespace`) as { name: string }[]).map((s) => s.name);
  for (const { name, code } of files)
    try {
      ownPg(code, schemas);
    } catch (e) {
      throw new StepError(name, e);
    }
  const run = ({ name, code }: { name: string; code: string }) =>
    tx.unsafe(code).catch((e: unknown) => {
      throw new StepError(name, e);
    });
  const steps = await soon(runSteps(rowsPg(tx), assembly, run));
  await remake(tx, copy);
  const stand = await viewsPg(tx);
  const gone = [...viewsLeft(steps, PG_SQL)].find((view) => !stand.has(view));
  if (gone) throw new No(madeAtStarts(gone));
  await soon(checkGuards(rowsPg(tx), "1"));
  if (compute) await settlePg(tx, secret);
}

/** Words for a thing a doc says twice, differently, as anyone sees it; or nothing: as `findTwice` says it in a trial on SQLite. */
export async function findTwicePg(tx: TransactionSQL, sql: SQL, schema: string): Promise<string | undefined> {
  const suspect = (await tx`
    select distinct who, doc from docs where who not like 'compute/%'
    group by who, doc, kind, key
    having count(distinct coalesce(fields::text, 'null')) > 1 or bool_or(fields::text ~ '"fields": (\\{|null)')
  `) as { who: string; doc: string }[];
  for (const { who, doc } of suspect) {
    const thing = twice(
      await tx`select kind, key, fields::text as fields from docs where who = ${who} and doc = ${doc}`,
    );
    if (!thing) continue;
    const view = viewOf(doc);
    const [there] = (await tx`
      select 1 from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = ${schema} and c.relname = ${view} and c.relkind = 'v'
    `) as unknown[];
    const kind = (await writtenPg(sql, schema, thing.kind)) ? thing.kind : "a thing";
    return `${kind} is said twice in ${there ? `a doc of ${view}` : "a doc"}, differently`;
  }
}
