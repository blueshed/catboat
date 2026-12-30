// A trial of an assembly, in a process of its own. A query in it may never end, and only a process can be killed. On SQLite the
// process is given a copy of the store, and makes the assembly live there as approving it would. On PostgreSQL it is given
// only the files, as the SQL is tried in the database (`src/trials/trial.pg.ts`).
//
//   runTrial          the server's side: starts the process, and waits for what it says
//   runTrialStdin     the process's (`trial-process.ts`): reads the task, does it, and writes what came of it
//   runTrialInMemory  the trial itself, on SQLite
import { deserialize, serialize } from "bun:jsc";
import { Database } from "bun:sqlite";
import { tmpdir } from "node:os";

import { checkNextIsSeen, makeLiveOnCopy } from "../approval/approval.ts";
import { explain, hasCompute, migrate, whatIsRepeated } from "../approval/sql.ts";
import { runSync } from "../core/in-write.ts";
import type { Who } from "../core/store.ts";
import { No } from "../core/write.ts";
import { makeAgain } from "../members/members.ts";
import { rowsIn } from "../sqlite/in-write.ts";
import { enforceEncrypted } from "../sqlite/links.ts";
import { seals } from "../sqlite/seal.ts";
import { columns, quote } from "../sqlite/sql.ts";
import { health } from "../sqlite/view-health.ts";
import { checkFiles, type Files } from "./check-files.ts";

/** What a trial on SQLite is given: a copy of the store, the assembly to try there, the SQL that makes the docs and rules
 * again, and the secret that links are encrypted with, if they are. */
type Task = { bytes: Uint8Array; assembly: Who; parts: string[]; seal?: string };

/** The command that starts the process. An app compiled to one file has no script to run, and is started again itself:
 * `catboat/assemblies` runs the trial there as it is imported, or `postgresApp()` as it is called, and ends it. */
export const trialSpawnArgs = (scriptUrl: string, execPath = process.execPath) =>
  scriptUrl.startsWith("file:///$bunfs/") ? [execPath] : [execPath, "--no-env-file", new URL(scriptUrl).pathname];

/** Try an assembly in another process, which is killed if it takes longer than `timeout` ms. It is given none of this one's
 * environment, where the app's secrets are. */
export async function runTrial(task: Task | Files, timeout: number): Promise<Outcome> {
  const trial = Bun.spawn(trialSpawnArgs(new URL("./trial-process.ts", import.meta.url).href), {
    stdin: serialize(task, { binaryType: "nodebuffer" }),
    stdout: "pipe",
    stderr: "ignore",
    cwd: tmpdir(),
    env: { CATBOAT_TRIAL: "1" },
    timeout,
    killSignal: "SIGKILL",
  });
  const [text] = await Promise.all([new Response(trial.stdout).text(), trial.exited]);
  if (trial.exitCode === 0 && text) return JSON.parse(text) as Outcome;
  return failed(
    trial.signalCode === "SIGKILL" ? `it didn't end in ${timeout / 1000} seconds` : "its trial ended unexpectedly",
  );
}

/** In the other process: do the task on standard input, and write what came of it as JSON. */
export async function runTrialStdin(exit?: (code: number) => void) {
  const task = deserialize(await Bun.stdin.bytes()) as Task | Files;
  const outcome = "bytes" in task ? await runTrialInMemory(task) : await tryFiles(task);
  process.stdout.write(JSON.stringify(outcome));
  exit?.(0);
}

async function tryFiles(files: Files): Promise<Outcome> {
  const { fault, untried } = await checkFiles(files);
  return fault ? failed(fault) : { words: untried, fails: 0 };
}

/** Try an assembly on a copy of a SQLite store: check its files, run its SQL as approving it would, and then make the docs and
 * rules once more, as the next start would. */
export async function runTrialInMemory({ bytes, assembly, parts, seal }: Task): Promise<Outcome> {
  using copy = Database.deserialize(bytes);
  try {
    const live = liveFiles(copy);
    runSync(makeLiveOnCopy(rowsIn(copy), assembly));
    const { fault, untried } = await checkFiles({ live, next: liveFiles(copy), compute: hasCompute(copy) });
    if (fault) return failed(fault);

    seals(copy, seal);
    enforceEncrypted(copy);
    copy.run(`pragma foreign_keys = off`);
    copy.run(`pragma legacy_alter_table = off`);
    const before = contentsOf(copy);
    copy.transaction(() => migrate(copy, assembly, () => remake(copy, parts)))();
    copy.run(`pragma foreign_keys = on`);
    remake(copy, parts);

    const repeated = whatIsRepeated(copy, { redacted: true });
    if (repeated) return failed(repeated);
    const after = contentsOf(copy);
    const changed = changedViews(before, after);
    const reading = changed.size ? health(copy, changed) : "";
    runSync(checkNextIsSeen(rowsIn(copy), 1, assembly));
    return passed(before, after, untried, reading);
  } catch (e) {
    return failed(e instanceof No ? e.message : explain(copy, e));
  }
}

const liveFiles = (on: Database) =>
  new Map(
    on
      .query<{ name: string; code: string }, []>(
        `select l.name, c.code from catboat_assembly_live l
         join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name order by l.name`,
      )
      .all()
      .map(({ name, code }) => [name, code]),
  );

function remake(on: Database, parts: string[]) {
  try {
    makeAgain(on, parts);
  } catch (e) {
    throw new No(`its SQL: ${explain(on, e)}`);
  }
}

function contentsOf(on: Database): Contents {
  const made = (type: "table" | "view", names: string) =>
    on
      .query<{ name: string; sql: string }, [string, string]>(
        `select name, sql from sqlite_master where type = ? and name glob ? and name not glob 'sqlite_*' and name not glob 'catboat_*'
         order by name`,
      )
      .all(type, names);
  const countRows = (table: string) => on.query<{ n: number }, []>(`select count(*) n from ${quote(table)}`).get()!.n;
  const views = new Map(made("view", "doc_[a-z]*").map(({ name, sql }) => [name, sql]));
  const instructions = views.has("doc_instructions")
    ? on
        .query<{ key: string }, []>(
          `select '' || key key from doc_instructions where who = 1 and doc = 'instructions' order by doc_instructions.key`,
        )
        .all()
        .map(({ key }) => key)
    : [];
  return { rows: new Map(made("table", "*").map(({ name }) => [name, countRows(name)])), views, instructions };
}

// What a trial says of an assembly, in words, on either database: for the person who approves it, and for whoever wrote it.

/** `words` is what the trial says, and is kept in the assembly's row with `fails`. Where only files were checked, and they are sound, it
 * is what wasn't tried of them, for PostgreSQL's trial to put in its own. */
export type Outcome = { words: string; fails: 0 | 1 };

/** How every failure begins. */
export const FAILS = "It fails on a copy of the store: ";
export const failed = (why: string): Outcome => ({ words: FAILS + why, fails: 1 });

/** What a store has that a trial compares, before the assembly and after it: how many rows each table has, the SQL of each
 * doc's view, and the keys of the `instructions` doc. */
export type Contents = { rows: Map<string, number>; views: Map<string, string>; instructions: string[] };

/** The docs' views that an assembly made or changed. */
export const changedViews = (before: Contents, after: Contents) =>
  new Set([...after.views.keys()].filter((name) => after.views.get(name) !== before.views.get(name)));

/** What an assembly that ran did, in two lines. The first is for the person who approves it: what became of the rows and the
 * instructions. The second is for whoever wrote it: what wasn't tried (`untried`), and how the docs it changes are read
 * (`reading`). */
export function passed(before: Contents, after: Contents, untried: string, reading: string): Outcome {
  const had = [...before.rows];
  const change = ([table, count]: [string, number]) => `${table} ${count} → ${after.rows.get(table) ?? "gone"}`;
  const lost = had.filter(([table, count]) => (after.rows.get(table) ?? 0) < count).map(change);
  const grown = had.filter(([table, count]) => after.rows.get(table)! > count).map(change);
  const made = [...after.rows.keys()].filter((table) => !before.rows.has(table));
  const unsaid = unsaidInstructions(before, after);
  const forApprover = [
    "It runs on a copy of the store, and a start after it.",
    lost.length ? `Rows are lost: ${lost.join(", ")}.` : "No table has fewer rows.",
    made.length ? `New tables: ${made.join(", ")}.` : "",
    grown.length ? `Rows added: ${grown.join(", ")}.` : "",
    unsaid.length ? `instructions no longer says: ${unsaid.join(", ")}.` : "",
  ];
  const forWriter = [
    "This tried neither its page nor what each member may write: Preview is where both are.",
    untried,
    reading,
  ];
  return { words: [forApprover, forWriter].map((line) => line.filter(Boolean).join(" ")).join("\n"), fails: 0 };
}

/** The keys that `instructions` no longer has. Only one written in the view's SQL is named, as one worked out from a row may
 * hold what the row does. The others are counted. */
function unsaidInstructions(before: Contents, after: Contents) {
  const gone = before.instructions.filter((key) => !after.instructions.includes(key));
  const written = keysWrittenIn(before.views.get("doc_instructions"));
  const named = gone.filter((key) => written.has(key));
  return named.length < gone.length ? [...named, `${gone.length - named.length} other`] : named;
}

/** A string or a number alone in a column, but for a type after it, as PostgreSQL writes one, and the column's name. */
const LITERAL =
  /^(?:'((?:[^']|'')*)'|(\d+(?:\.\d+)?))(?:::[a-z_][\w ]*?)?(?:\s+(?:as\s+)?(?:[a-z_]\w*|"[^"]*"|`[^`]*`|\[[^\]]*\]))?$/i;
/** Where `key` is among a doc's columns: who, doc, kind, key. */
const KEY_COLUMN = 3;

function keysWrittenIn(viewSql = "") {
  const keys = new Set<string>();
  for (const key of columns(viewSql, KEY_COLUMN)) {
    const [, words, number] = LITERAL.exec(viewSql.slice(key[0]?.from, key.at(-1)?.to)) ?? [];
    if (words !== undefined) keys.add(words.replaceAll("''", "'"));
    if (number !== undefined) keys.add(number);
  }
  return keys;
}
