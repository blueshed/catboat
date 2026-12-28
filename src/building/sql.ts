// An assembly's SQL on SQLite: what it may not do (`checkSql`), how it is run (`migrate`), and what may be told of a fault in it
// (`explain`). The server uses it to run an assembly that is approved (`assemblies.ts`), and the process that tries one on a
// copy does too (`trial/trial.ts`). The order things are done in is `approval.ts`'s, and PostgreSQL's half `postgres/sql.ts`.
import type { Database } from "bun:sqlite";

import { settle } from "../features/compute/cells/recalculate.ts";
import { runSync } from "../store/in-write.ts";
import { guardAssemblyMigration, has } from "../store/sqlite/migrations.ts";
import { viewIn } from "../store/sqlite/read/view.ts";
import { foldCase, statements, tokens, unquote } from "../store/sqlite/sql.ts";
import { rowsIn } from "../store/sqlite/write/in-write.ts";
import { type Who } from "../store/store.ts";
import { No } from "../store/write.ts";
import { checkGuards, firstRepeated, runMigrations, whyRemade } from "./approval.ts";

/** The statements an assembly may not have. Some would end the transaction it is run in, or open one inside it. The others
 * reach past its store, to a file beside it (as the live store is beside a copy), or to settings that every store in the
 * process shares. A trial runs SQL that nobody has approved. The `end` that closes a trigger isn't a statement. */
const BARRED = ["attach", "vacuum", "begin", "commit", "end", "rollback", "savepoint", "release", "pragma"];

/** Whether a statement makes something temporary: `create temp …`, or `create … temp.x`. */
function isTemporary(head: string[]) {
  if (head[0] !== "create") return false;
  if (head[1] === "temp" || head[1] === "temporary") return true;
  for (let i = 2; i < head.length; i++) {
    const word = head[i]!;
    if (word === "as" || word === "on" || word === "(" || word === "using") break;
    if (word === "." && foldCase(unquote(head[i - 1]!)) === "temp") return true;
  }
  return false;
}

/** Refuse SQL that an assembly may not have, before any of it is run: a barred statement, a temporary object, a comment left
 * open, which would take in what is run after it, or a parameter. Nothing gives this SQL a parameter, and one could hide a
 * statement: SQLite reads the quote in `$a(')` as part of the name, while here it would begin a string. */
export function checkSql(code: string) {
  for (const { kind, value } of tokens(code))
    if (kind === "mark" && "$@:#".includes(value))
      throw new Error(`an assembly doesn't say \`${value}\` outside quotes: nothing gives its SQL a parameter`);
  const all = statements(code);
  const barred = all.flatMap(({ begins }) => begins).find((word) => BARRED.includes(word));
  if (barred)
    throw new Error(`an assembly doesn't say \`${barred}\`: its SQL is run on this store alone, all of it or none`);
  if (all.some(({ head }) => isTemporary(head)))
    throw new Error("an assembly makes nothing temporary: what it creates must stay in the store");
  return code;
}

/** Whether some words are written, as a quoted string, in the store's SQL or an assembly's code. Words that aren't may have
 * been read from somebody's row. */
const isWrittenInSql = (on: Database, words: string) =>
  on
    .query(
      `select 1 from main.sqlite_master where instr(sql, ?1) union all select 1 from temp.sqlite_master where instr(sql, ?1)
       union all select 1 from catboat_assembly_code where instr(code, ?1)`,
    )
    .get(`'${words.replaceAll("'", "''")}'`) != null;

/** What SQLite said of a fault, as the writer of an assembly may be told it. A trial runs their SQL over every member's rows,
 * and SQL can put any value it reads into an error: in a rule's words (`raise`), or in what SQLite quotes back. So those are
 * told only where they are written in the SQL. */
export function explain(on: Database, e: unknown) {
  const { code, message } = e as { code?: string; message: string };
  if (code === "SQLITE_CONSTRAINT_TRIGGER")
    return isWrittenInSql(on, message) ? message : "a rule refused it, in words its SQL doesn't say";
  return message.replace(/'((?:[^']|'')*)'/g, (all, words: string) =>
    isWrittenInSql(on, words.replaceAll("''", "'")) ? all : "'…'",
  );
}

/** Run an assembly's migrations, make the app's docs and rules again (`remake`), and check what must still hold. The formulas
 * that read a cell they changed are worked out, as they are after any write. */
export function migrate(on: Database, assembly: Who, remake: () => void) {
  const runFile = ({ name, code }: { name: string; code: string }) => {
    try {
      checkSql(code);
      // `encrypt` stays in the SQL as it was written, so that a LINK_KEY given later seals the links it makes
      if (statements(code).length) on.run(code);
    } catch (e) {
      throw new No(`${name}: ${explain(on, e)}`);
    }
  };
  guardAssemblyMigration(
    on,
    () => runSync(runMigrations(rowsIn(on), assembly, runFile)),
    (name, kind, onView) => new No(whyRemade(name, kind, onView)),
  );
  remake();
  if (on.query(`pragma foreign_key_check`).get()) throw new No("it leaves a row pointing at one that isn't there");
  runSync(checkGuards(rowsIn(on), 1));
  if (has(on, "catboat_cell_dirty")) settle(on);
}

/** Say which thing a doc gives twice, with fields that differ (`firstRepeated`), if any doc does, whoever reads it. A trial
 * says it `redacted`: the thing's kind and its doc are named only where they are written in SQL. */
export function whatIsRepeated(on: Database, { redacted = false } = {}) {
  // one query finds the docs worth reading: those with a thing in two rows, or with things held inside others
  const suspects = on
    .query<{ who: Who; doc: string }, []>(
      `select distinct who, doc from docs where who not glob 'compute/*' -- a member's sources read what the member does
       group by who, doc, kind, key
       having count(distinct coalesce(json(fields), 'null')) > 1
         or max(json(fields) like '%"fields":{%' or json(fields) like '%"fields":null%')`,
    )
    .all();
  for (const { who, doc } of suspects) {
    const view = viewIn(on, doc);
    const thing = firstRepeated(
      on
        .query<{ kind: string; key: string | number; fields: string | null }, [Who, string]>(
          `select kind, key, '' || json(fields) fields from ${view ? `"${view}"` : "docs"} where who = ? and doc = ?`,
        )
        .all(who, doc),
    );
    if (!thing) continue;
    if (!redacted) return `${thing.kind} ${thing.key} is said twice in ${doc}, differently`;
    const kind = isWrittenInSql(on, thing.kind) ? thing.kind : "a thing";
    return `${kind} is said twice in ${view ? `a doc of ${view}` : "a doc"}, differently`;
  }
}

/** Whether compute is on. Its rules tell, as its tables stay after it is turned off. */
export const hasCompute = (on: Database) =>
  on.query(`select 1 from sqlite_master where name = 'catboat_cell_added'`).get() != null;
