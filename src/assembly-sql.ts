// An assembly's SQL on SQLite: what it is held to, and how it is run, both on the server (`src/assemblies.ts`), which runs
// one approved, and in the process that tries one on a copy (`src/assembly-trial.ts`).
import type { Database } from "bun:sqlite";

import { every, type Fields } from "./attrs.ts";
import { No, type Who } from "./catboat.ts";
import { record } from "./migrations.ts";
import { plain, seals } from "./seal.ts";
import { remade, statements, tokens } from "./sql.ts";
import { viewIn } from "./sqlite.ts";

/** How a statement begins that ends the transaction an assembly is run in, or opens another inside it, or reaches past
 * its store: a file beside it (the live store is one), or the server's SQLite, which a pragma may set for every store
 * it holds. A trial is of SQL nobody has approved. The `end` a trigger closes with isn't a statement. */
const BARRED = ["attach", "vacuum", "begin", "commit", "end", "rollback", "savepoint", "release", "pragma"];

/** The first thing a doc's rows say twice, at any depth, with fields that differ: which it is would be whichever came
 * last, so it is a fault in the doc's query. */
export function twice(rows: { kind: string; key: string | number; fields: string | null }[]) {
  const said = new Map<string, unknown>();
  const things = rows.map(({ kind, key, fields }) => ({
    kind,
    key,
    fields: JSON.parse(fields ?? "null") as Fields | null,
  }));
  for (const [{ kind, key, fields }] of every(things)) {
    const name = JSON.stringify([kind, key]);
    if (said.has(name) && !Bun.deepEquals(said.get(name), fields)) return { kind, key };
    said.set(name, fields);
  }
}

/** An assembly's SQL, read before it is run, just as it will be: refused whole where a statement is one of `BARRED`,
 * or a comment is left open, which would take in what is run after it. So is a parameter, as nothing gives this SQL
 * one: in the brackets of one (`$a(')`) SQLite reads a quote as a letter, and what follows, read here as a string,
 * is a statement there. */
export function own(code: string) {
  for (const { kind, value } of tokens(code))
    if (kind === "mark" && "$@:#".includes(value))
      throw new Error(`an assembly doesn't say \`${value}\` outside quotes: nothing gives its SQL a parameter`);
  const word = statements(code)
    .flatMap((s) => s.begins)
    .find((w) => BARRED.includes(w));
  if (word)
    throw new Error(`an assembly doesn't say \`${word}\`: its SQL is run on this store alone, all of it or none`);
  return code;
}

/** Whether words are written in the store's SQL or an assembly's code, quoted as SQL quotes them: a value read
 * from a row isn't, unless its writer knew it already. */
export const written = (on: Database, words: string) => {
  const quoted = `'${words.replaceAll("'", "''")}'`;
  return (
    on
      .query(
        `select 1 from sqlite_master where instr(sql, ?1) union all select 1 from catboat_assembly_code where instr(code, ?1)`,
      )
      .get(quoted) != null
  );
};

/** What SQLite said of a fault, in words a writer may read: a trial runs a draft's SQL over every member's rows,
 * and SQL can put any value it reads in a rule's words (`raise`) or in what SQLite quotes back (a JSON path), so
 * those are said only where its SQL says them. */
export function fit(on: Database, e: unknown) {
  const { code, message } = e as { code?: string; message: string };
  if (code === "SQLITE_CONSTRAINT_TRIGGER")
    return written(on, message) ? message : "a rule refused it, in words its SQL doesn't say";
  return message.replace(/'((?:[^']|'')*)'/g, (all, words: string) =>
    written(on, words.replaceAll("''", "'")) ? all : "'…'",
  );
}

/** What is live of the assemblies' SQL, in the order of its files' names: each read alone first, so one that ends in an
 * open quote or comment doesn't take in the next. */
export function liveSql(on: Database) {
  const files = on
    .query<{ name: string; code: string }, []>(
      `select l.name, c.code from catboat_assembly_live l join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name
       where l.name glob '*.sql' order by l.name`,
    )
    .all();
  return files
    .map(({ name, code }) => {
      own(code);
      return remade(code, name);
    })
    .join("\n;\n");
}

/** Put each of an assembly's names in place of what is live by it, or take it away where it has no code. */
export function makeLive(on: Database, assembly: Who) {
  on.run(
    `delete from catboat_assembly_live where name in (select name from catboat_assembly_code where assembly = ? and code = '')`,
    [assembly],
  );
  on.run(
    `insert into catboat_assembly_live (name, assembly, since) select name, assembly, since from catboat_assembly_place
     where assembly = ? on conflict (name) do update set assembly = excluded.assembly`,
    [assembly],
  );
}

/** An assembly's migrations (`*.migration.sql`): run once in name order, each recorded in `catboat_forward`. */
export function runSteps(on: Database, assembly: Who) {
  for (const { name, code } of on
    .query<{ name: string; code: string }, [Who]>(
      `select name, code from catboat_assembly_code where assembly = ? and name glob '*.migration.sql' and code <> '' order by name`,
    )
    .all(assembly)) {
    try {
      const text = own(code);
      on.run(seals(on).sealed ? text : plain(text));
    } catch (e) {
      throw new No(`${name}: ${fit(on, e)}`);
    }
    record(on, `assembly ${assembly}: ${name}`);
  }
}

/** What must hold once an assembly is made live, tried or approved: every row points at one that is there, and the first
 * member still sees who's in, the code, and each assembly waiting, so it can be put right. */
export function checkGuards(on: Database) {
  if (on.query(`pragma foreign_key_check`).get()) throw new No("it leaves a row pointing at one that isn't there");
  for (const doc of ["members", "code"])
    if (!on.query(`select 1 from docs where who = 1 and doc = ?`).get(doc))
      throw new No(`it takes ${doc} from the page`);
  const shown = on.query<{ n: number }, []>(`select count(*) n from docs where who = 1 and doc = 'assemblies'`);
  const waiting = on.query<{ n: number }, []>(`select count(*) n from catboat_assembly where approved is null`);
  if (shown.get()!.n !== waiting.get()!.n) throw new No("it takes assemblies from the page");
}

/** Words for a thing a doc says twice, differently (`twice`), as anyone sees it; or nothing. In a trial (`redact`), its
 * kind and its doc are said only where SQL says them. One scan finds who sees a thing in two rows, or one held in
 * another, and only those docs are read. */
export function findTwice(on: Database, redact = false) {
  const suspect = on
    .query<{ who: Who; doc: string }, []>(
      `select distinct who, doc from docs where who not glob 'compute/*' -- a member's compute reads what they do
       group by who, doc, kind, key
       having count(distinct coalesce(json(fields), 'null')) > 1
         or max(json(fields) like '%"fields":{%' or json(fields) like '%"fields":null%')`,
    )
    .all();
  for (const { who, doc } of suspect) {
    const view = viewIn(on, doc);
    const thing = twice(
      on
        .query<{ kind: string; key: string | number; fields: string | null }, [Who, string]>(
          `select kind, key, '' || json(fields) fields from ${view ? `"${view}"` : "docs"} where who = ? and doc = ?`,
        )
        .all(who, doc),
    );
    if (!thing) continue;
    if (!redact) return `${thing.kind} ${thing.key} is said twice in ${doc}, differently`;
    return `${written(on, thing.kind) ? thing.kind : "a thing"} is said twice in ${view ? `a doc of ${view}` : "a doc"}, differently`;
  }
}

/** Whether compute is on: its rules say so, as its tables stay where it has been turned off since. */
export const computes = (on: Database) =>
  !!on.query(`select 1 from sqlite_master where name = 'catboat_cell_added'`).get();
