// Approving an assembly, in order, on either database: the same steps are run by a trial, on a copy of the store, by a
// Preview, on another, and by an approval, on the store itself.
//
//   isApproval       whether a write approves one
//   makeVersion      each of its files takes the place of the live one by its name
//   runMigrations    its `*.sql` files are run, once each
//   checkGuards      the first member still sees who's in, the code, and the assemblies that wait
//   approveAssembly  an approval, whole: the write that approves it, and these around it
//
// Each is a generator, so that SQLite runs it inside a transaction that can't wait, and PostgreSQL waits at each step
// (`src/store/in-write.ts`). What SQL is refused, and how a fault is told, is each database's own: `sql.ts`, `postgres/sql.ts`.
import { every, type Fields } from "../runtime/page/attrs.ts";
import { type Rows, type Step, waitFor } from "../store/in-write.ts";
import { type MaybePromise, type Who } from "../store/store.ts";
import { No, type Write } from "../store/write.ts";

export type SqlFile = { name: string; code: string };

/** Whether a write approves an assembly. An approval runs migrations, so it has one form only, `approve` alone and whole, and
 * a write that would approve in some other way is refused. */
export function isApproval({ key, fields, patch }: Write) {
  if (patch?.some(({ op, path }) => op !== "test" && (path === "" || /^\/approve(\/|$)/.test(path))))
    throw new No("approve an assembly with fields: { approve: { draft, version } }");
  if (key == null || !fields || !("approve" in fields)) return false;
  if ("code" in fields || "says" in fields || "places" in fields)
    throw new No("an assembly is approved, or written again: not both at once");
  // the store takes a null for a field that isn't there, and would answer that all went well
  if (fields.approve == null)
    throw new No('approve names the draft and app version you were shown: {"approve": {"draft": 1, "version": 0}}');
  return true;
}

/** Make an assembly the app's next version. A file with no code takes away the live one by its name. Where each live file
 * stood is kept, so that a revert can put it back there. */
function* makeVersion(rows: Rows, assembly: Who): Step<void> {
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

/** Make an assembly live on a copy of the store, for a trial or a Preview. Its migrations are run after, and read there what
 * they will read when it is approved, but for who approves it, which a copy can't know. */
export function* makeLiveOnCopy(rows: Rows, assembly: Who): Step<void> {
  const now = new Date().toISOString().replace(/\.\d+/, "");
  yield* waitFor(rows(`update catboat_assembly set approved = $2 where id = $1`, assembly, now));
  yield* makeVersion(rows, assembly);
}

/** Run an assembly's migrations, in the order of their names, and record each in `catboat_forward`. The view `docs` is taken
 * away first, as it reads every doc, and would stop a migration from dropping one to change it. A start makes it again. */
export function* runMigrations(
  rows: Rows,
  assembly: Who,
  run: (file: SqlFile) => MaybePromise<unknown>,
): Step<string[]> {
  const files = yield* waitFor(
    rows<SqlFile>(`select name, code from catboat_assembly_code where assembly = $1 and name like '%.sql'`, assembly),
  );
  if (files.some(({ code }) => code === ""))
    throw new No(`SQL runs once and isn't taken away with "": write a migration to change or drop what it made`);
  yield* waitFor(rows(`drop view if exists docs`));
  // sorted here, as the two databases don't put `a1` and `a-2` in the same order
  for (const file of files.sort((a, b) => (a.name < b.name ? -1 : 1))) {
    yield* waitFor(run(file));
    yield* waitFor(rows(`insert into catboat_forward (name) values ($1)`, `assembly ${assembly}: ${file.name}`));
  }
  return files.map(({ code }) => code);
}

/** Why a migration may not replace a view, trigger or function that catboat makes again at each start, or put a trigger on
 * one. */
export const whyRemade = (name: string, kind: string, onView?: string) =>
  onView
    ? `${name} can't be placed on ${onView}, which catboat remakes at each start`
    : `${name} is a ${kind} that catboat remakes at each start and can't be replaced`;

/** Refuse an assembly that would leave the app past mending: the first member has still to see who's in, the code, and each
 * assembly that waits. `first` is that member's id, as `docs` has it. */
export function* checkGuards(rows: Rows, first: Who): Step<void> {
  const count = function* (doc: string): Step<number> {
    const [row] = yield* waitFor(
      rows<{ n: number }>(`select cast(count(*) as integer) as n from docs where who = $1 and doc = $2`, first, doc),
    );
    return row!.n;
  };
  for (const doc of ["members", "code"]) if (!(yield* count(doc))) throw new No(`it takes ${doc} from the page`);
  const waiting = yield* waitFor(rows(`select id from catboat_assembly where approved is null`));
  if ((yield* count("assemblies")) !== waiting.length) throw new No("it takes assemblies from the page");
}

/** Check that the first member would see the next assembly too, as there may be none waiting for `checkGuards` to look for.
 * This one is written again, as a trial's last step, on a copy that is about to be thrown away. Taking back its approval
 * would be simpler, but the app's own triggers would run for it. */
export function* checkNextIsSeen(rows: Rows, first: Who, assembly: Who): Step<void> {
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

/** Approve an assembly, all in the one transaction that each database runs this in. `write` is the write that approves it,
 * which the store's rules may refuse. `migrate` runs its migrations, and makes the docs and rules again. Then every
 * assembly that still waits is to be tried again, on the app as it now is. Answers whether this write approved it. */
export function* approveAssembly(
  rows: Rows,
  assembly: Who,
  write: () => MaybePromise<void>,
  migrate: () => MaybePromise<unknown>,
): Step<boolean> {
  const isWaiting = function* (): Step<boolean> {
    const found = yield* waitFor(rows(`select 1 from catboat_assembly where id = $1 and approved is null`, assembly));
    return found.length > 0;
  };
  const wasWaiting = yield* isWaiting();
  yield* waitFor(write());
  if (!wasWaiting || (yield* isWaiting())) return false;
  yield* makeVersion(rows, assembly);
  yield* waitFor(migrate());
  yield* waitFor(rows(`update catboat_assembly set tested = null, fails = null where approved is null`));
  return true;
}

/** The first thing that a doc's rows give twice, at any depth, with fields that differ. A page would show whichever came
 * last, so this is a fault in the doc's query. */
export function firstRepeated(rows: { kind: string; key: string | number; fields: string | null }[]) {
  const seen = new Map<string, unknown>();
  const things = rows.map(({ kind, key, fields }) => ({
    kind,
    key,
    fields: JSON.parse(fields ?? "null") as Fields | null,
  }));
  for (const [{ kind, key, fields }] of every(things)) {
    const name = JSON.stringify([kind, key]);
    if (seen.has(name) && !Bun.deepEquals(seen.get(name), fields)) return { kind, key };
    seen.set(name, fields);
  }
}
