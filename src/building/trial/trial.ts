// A trial of an assembly, in a process of its own. A query in it may never end, and only a process can be killed. On SQLite the
// process is given a copy of the store, and makes the assembly live there as approving it would. On PostgreSQL it is given
// only the files, as the SQL is tried in the database (`src/building/postgres/trial.ts`).
//
//   runTrial          the server's side: starts the process, and waits for what it says
//   runTrialStdin     the process's (`trial-process.ts`): reads the task, does it, and writes what came of it
//   runTrialInMemory  the trial itself, on SQLite
import { deserialize, serialize } from "bun:jsc";
import { Database } from "bun:sqlite";
import { tmpdir } from "node:os";

import { makeAgain } from "../../features/people/members/members.ts";
import { runSync } from "../../store/in-write.ts";
import { health } from "../../store/sqlite/read/view-health.ts";
import { quote } from "../../store/sqlite/sql.ts";
import { enforceEncrypted } from "../../store/sqlite/who/links.ts";
import { seals } from "../../store/sqlite/who/seal.ts";
import { rowsIn } from "../../store/sqlite/write/in-write.ts";
import { type Who } from "../../store/store.ts";
import { No } from "../../store/write.ts";
import { checkNextIsSeen, makeLiveOnCopy } from "../approval.ts";
import { explain, hasCompute, migrate, whatIsRepeated } from "../sql.ts";
import { checkFiles, type Files } from "./check-files.ts";
import { changedViews, type Contents, failed, type Outcome, passed } from "./trial-report.ts";

/** What a trial on SQLite is given: a copy of the store, the assembly to try there, the SQL that makes the docs and rules
 * again, and the secret that links are encrypted with, if they are. */
export type Task = { bytes: Uint8Array; assembly: Who; parts: string[]; seal?: string };

/** The command that starts the process. An app compiled to one file has no script to run, and is started again itself:
 * `catboat/assemblies` runs the trial there, and ends it. */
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
