// An assembly's SQL: how it is made live and run, and what must hold after, on either database; and what it is held to on
// SQLite, both on the server (`src/building/assemblies.ts`), which runs one approved, and in the process that tries one on a copy
// (`src/building/trial/trial.ts`). PostgreSQL's is in `src/building/postgres/sql.ts`.
import type { Database } from "bun:sqlite";

import { settle } from "../features/compute/cells/recalculate.ts";
import { every, type Fields } from "../runtime/page/attrs.ts";
import { type Rows, runSync, type Step, waitFor } from "../store/in-write.ts";
import { guardAssemblyMigration, has } from "../store/sqlite/migrations.ts";
import { viewIn } from "../store/sqlite/read/view.ts";
import { foldCase, statements, tokens, unquote } from "../store/sqlite/sql.ts";
import { rowsIn } from "../store/sqlite/write/in-write.ts";
import { type MaybePromise, type Who } from "../store/store.ts";
import { No } from "../store/write.ts";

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

/** Whether a statement creates a temporary table, view, trigger, or index (`create temp …` or `create … temp.x`). */
function makesTemp(head: string[]) {
  if (head[0] !== "create") return false;
  if (head[1] === "temp" || head[1] === "temporary") return true;
  for (let i = 2; i < head.length; i++) {
    const tok = head[i]!;
    if (tok === "as" || tok === "on" || tok === "(" || tok === "using") break;
    if (tok === "." && foldCase(unquote(head[i - 1]!)) === "temp") return true;
  }
  return false;
}

/** An assembly's SQL, read before it is run, just as it will be: refused whole where a statement is one of `BARRED`,
 * makes a temporary object, or leaves a comment open, which would take in what is run after it. So is a parameter, as
 * nothing gives this SQL one: in the brackets of one (`$a(')`) SQLite reads a quote as a letter, and what follows, read
 * here as a string, is a statement there. */
export function own(code: string) {
  for (const { kind, value } of tokens(code))
    if (kind === "mark" && "$@:#".includes(value))
      throw new Error(`an assembly doesn't say \`${value}\` outside quotes: nothing gives its SQL a parameter`);
  const stmts = statements(code);
  const word = stmts.flatMap((s) => s.begins).find((w) => BARRED.includes(w));
  if (word)
    throw new Error(`an assembly doesn't say \`${word}\`: its SQL is run on this store alone, all of it or none`);
  if (stmts.some(({ head }) => makesTemp(head)))
    throw new Error("an assembly makes nothing temporary: what it creates must stay in the store");
  return code;
}

/** Whether words are written in the store's SQL, its temporary triggers' or an assembly's code, quoted as SQL quotes them: a
 * value read from a row isn't, unless its writer knew it already. */
export const written = (on: Database, words: string) => {
  const quoted = `'${words.replaceAll("'", "''")}'`;
  return (
    on
      .query(
        `select 1 from main.sqlite_master where instr(sql, ?1) union all select 1 from temp.sqlite_master where instr(sql, ?1)
         union all select 1 from catboat_assembly_code where instr(code, ?1)`,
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

type File = { name: string; code: string };
/** In the order of their names, by their letters as they are: a database's own order may put `a1` before `a-2`. */
const inOrder = (files: File[]) => files.sort((a, b) => (a.name < b.name ? -1 : 1));

/** Make an assembly the app's next version: each of its names goes in place of what is live by it, or is taken away where
 * it has no code, and where that stood is kept, for a revert to put it back. */
function* makeLive(rows: Rows, assembly: Who): Step<void> {
  yield* waitFor(
    rows(
      `update catboat_assembly set version = (select coalesce(max(version), 0) + 1 from catboat_assembly) where id = $1`,
      assembly,
    ),
  );
  yield* waitFor(
    rows(
      `update catboat_assembly_code
       set since = coalesce((select since from catboat_assembly_live l where l.name = catboat_assembly_code.name), since)
       where assembly = $1`,
      assembly,
    ),
  );
  yield* waitFor(
    rows(
      `delete from catboat_assembly_live
       where name in (select name from catboat_assembly_code where assembly = $1 and code = '')`,
      assembly,
    ),
  );
  yield* waitFor(
    rows(
      `insert into catboat_assembly_live (name, assembly, since)
       select name, assembly, since from catboat_assembly_place where assembly = $1
       on conflict (name) do update set assembly = excluded.assembly`,
      assembly,
    ),
  );
}

/** Make an assembly live on a copy of the store, for a trial or a Preview, before its migrations are run: they read there
 * what they will as it is approved, but for who approves it, which a copy can't know. An approval's own write says when;
 * here it is now. */
export function* makeCopyLive(rows: Rows, assembly: Who): Step<void> {
  const at = new Date().toISOString().replace(/\.\d+/, "");
  yield* waitFor(rows(`update catboat_assembly set approved = $2 where id = $1`, assembly, at));
  yield* makeLive(rows, assembly);
}

/** An assembly's SQL migrations (`*.sql`): run once in the order of their names, each recorded in `catboat_forward`.
 * They are run without `docs`, which reads each doc one may drop to change its table or view, and is made again after.
 * Answers what they say. */
export function* runSteps(rows: Rows, assembly: Who, run: (file: File) => MaybePromise<unknown>): Step<string[]> {
  const files = yield* waitFor(
    rows<File>(
      `select name, code from catboat_assembly_code
       where assembly = $1 and name like '%.sql'`,
      assembly,
    ),
  );
  if (files.some(({ code }) => code === ""))
    throw new No(`SQL runs once and isn't taken away with "": write a migration to change or drop what it made`);
  yield* waitFor(rows(`drop view if exists docs`));
  for (const file of inOrder(files)) {
    yield* waitFor(run(file));
    yield* waitFor(rows(`insert into catboat_forward (name) values ($1)`, `assembly ${assembly}: ${file.name}`));
  }
  return files.map(({ code }) => code);
}

/** Words for a view, trigger or function that a migration dropped or replaced when catboat owns and remakes it at each
 * start, or a trigger placed on one. */
export const madeAtStarts = (name: string, kind: string, onView?: string) =>
  onView
    ? `${name} can't be placed on ${onView}, which catboat remakes at each start`
    : `${name} is a ${kind} that catboat remakes at each start and can't be replaced`;

/** What must hold once an assembly is made live, tried or approved: the first member (`first`, as `docs` has them) still
 * sees who's in, the code, and each assembly waiting, so it can be put right. */
export function* checkGuards(rows: Rows, first: Who): Step<void> {
  const seen = function* (doc: string): Step<number> {
    const [n] = yield* waitFor(
      rows<{ n: number }>(`select cast(count(*) as integer) as n from docs where who = $1 and doc = $2`, first, doc),
    );
    return n!.n;
  };
  for (const doc of ["members", "code"]) if (!(yield* seen(doc))) throw new No(`it takes ${doc} from the page`);
  const waiting = yield* waitFor(rows(`select id from catboat_assembly where approved is null`));
  if ((yield* seen("assemblies")) !== waiting.length) throw new No("it takes assemblies from the page");
}

/** What a trial looks at last, on a copy that is then thrown away: that the first member would see the next assembly
 * written, as there may be none waiting to see. It is this one, written again: its approval isn't taken back to ask, as an
 * app's own rules hear that. */
export function* checkNext(rows: Rows, first: Who, assembly: Who): Step<void> {
  yield* waitFor(
    rows(
      `insert into catboat_assembly (says, by, via, against, places)
       select says, by, via, against, places from catboat_assembly where id = $1`,
      assembly,
    ),
  );
  yield* waitFor(
    rows(
      `insert into catboat_assembly_code (assembly, name, code)
       select (select max(id) from catboat_assembly), name, code from catboat_assembly_code where assembly = $1`,
      assembly,
    ),
  );
  yield* checkGuards(rows, first);
}

/** What approving an assembly does, in order: the write that approves it (`run`), which its trigger may refuse; it is made
 * live; its migrations are run, and the docs and rules made again (`make`); then what still waits is to be tested again, on
 * what is live now. Each database runs it in one transaction, so that all of it is kept or none. Answers whether this
 * write approved it. */
export function* approving(
  rows: Rows,
  assembly: Who,
  run: () => MaybePromise<void>,
  make: () => MaybePromise<unknown>,
): Step<boolean> {
  const waits = function* (): Step<boolean> {
    return (
      (yield* waitFor(rows(`select 1 from catboat_assembly where id = $1 and approved is null`, assembly))).length > 0
    );
  };
  const waited = yield* waits();
  yield* waitFor(run());
  if (!waited || (yield* waits())) return false;
  yield* makeLive(rows, assembly);
  yield* waitFor(make());
  yield* waitFor(rows(`update catboat_assembly set tested = null, fails = null where approved is null`));
  return true;
}

/** Run an assembly's SQL migrations, make catboat's own docs and rules again (`remake`), and see that what must hold
 * does: that every row points at one that is there, too. What they changed of the cells is worked out with them, as a
 * write's is. */
export function forward(on: Database, assembly: Who, remake: () => void) {
  guardAssemblyMigration(
    on,
    () =>
      runSync(
        runSteps(rowsIn(on), assembly, ({ name, code }) => {
          try {
            const text = own(code);
            // Run as written (`encrypt`/`decrypt` stay in stored SQL so adding LINK_KEY later seals links cleanly)
            if (statements(text).length) on.run(text);
          } catch (e) {
            throw new No(`${name}: ${fit(on, e)}`);
          }
        }),
      ),
    (name, kind, onView) => new No(madeAtStarts(name, kind, onView)),
  );
  remake();
  if (on.query(`pragma foreign_key_check`).get()) throw new No("it leaves a row pointing at one that isn't there");
  runSync(checkGuards(rowsIn(on), 1));
  if (has(on, "catboat_cell_dirty")) settle(on);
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
