// An assembly tried on a copy of the store, in a process of its own that can be killed, as a query needn't ever end
// (`src/building/trial/trial-process.ts`): what is asked of its needs, its scripts and its SQL, and what is said of it.
import { deserialize, serialize } from "bun:jsc";
import { Database } from "bun:sqlite";
import { tmpdir } from "node:os";

import { checkNeeds } from "../../features/compute/needs/check-needs.ts";
import { tryFormulas } from "../../features/compute/needs/try-formulas.ts";
import { makeAgain } from "../../features/people/members/members.ts";
import { runSync } from "../../store/in-write.ts";
import { health } from "../../store/sqlite/read/view-health.ts";
import { columns, quote } from "../../store/sqlite/sql.ts";
import { enforceEncrypted } from "../../store/sqlite/who/links.ts";
import { seals } from "../../store/sqlite/who/seal.ts";
import { rowsIn } from "../../store/sqlite/write/in-write.ts";
import { type Who } from "../../store/store.ts";
import { No } from "../../store/write.ts";
import { BROWSER_SOURCES, PUBLIC_MODULES, sourceOf } from "../browser/browser-modules.ts";
import { COMPUTE_MODULES } from "../browser/public-modules.ts";
import { checkNext, computes, findTwice, fit, forward, makeCopyLive } from "../sql.ts";

/** A copy of the store, and the draft to try there: `parts` make its docs and rules again, sealed with `seal` where the
 * store's links are. */
export type Task = { bytes: Uint8Array; assembly: Who; parts: string[]; seal?: string };
/** The code that is live, and what a draft would leave live, to be read where its SQL is tried elsewhere
 * (`catboat/postgres`). */
export type Scripts = { live: Map<string, string>; next: Map<string, string>; compute: boolean };
export type Outcome = { words: string; fails: 0 | 1 };

/** How what a trial says begins, where the draft failed. */
export const FAILS = "It fails on a copy of the store: ";
export const failed = (why: string): Outcome => ({ words: FAILS + why, fails: 1 });

/** How the process a trial runs in is started: this one's program again, which `catboat/assemblies` ends there with
 * its trial where it is one file with its code in it (`bun build --compile`). */
export const trialSpawnArgs = (tryUrl: string, execPath = process.execPath) =>
  tryUrl.startsWith("file:///$bunfs/") ? [execPath] : [execPath, "--no-env-file", new URL(tryUrl).pathname];

/** Try a draft in a process that is given nothing of this one's environment, and killed if it runs past `timeout` ms. */
export async function runTrial(task: Task | Scripts, timeout: number): Promise<Outcome> {
  const proc = Bun.spawn(trialSpawnArgs(new URL("./trial-process.ts", import.meta.url).href), {
    stdin: serialize(task, { binaryType: "nodebuffer" }),
    stdout: "pipe",
    stderr: "ignore",
    cwd: tmpdir(),
    env: { CATBOAT_TRIAL: "1" },
    timeout,
    killSignal: "SIGKILL",
  });
  const [text] = await Promise.all([new Response(proc.stdout).text(), proc.exited]);
  if (proc.exitCode === 0 && text) return JSON.parse(text) as Outcome;
  return failed(
    proc.signalCode === "SIGKILL" ? `it didn't end in ${timeout / 1000} seconds` : "its trial ended unexpectedly",
  );
}

/** What that process does: tries what it is given (`runTrial`), and answers what came of it. */
export async function runTrialStdin(exit?: (code: number) => void) {
  const task = deserialize(await Bun.stdin.bytes()) as Task | Scripts;
  let outcome: Outcome;
  if ("bytes" in task) outcome = await runTrialInMemory(task);
  else {
    const { fault, untried } = await brings(task);
    outcome = fault ? failed(fault) : { words: untried, fails: 0 };
  }
  process.stdout.write(JSON.stringify(outcome));
  exit?.(0);
}

/** What a store holds that a trial tells of: each table's rows, each doc view's SQL, and the keys of its instructions. */
export type Holds = { rows: Map<string, number>; views: Map<string, string>; instructions: string[] };

/** The doc views an assembly made or changed, whose asking its trial tells of. */
export const changedViews = (before: Holds, after: Holds) =>
  new Set([...after.views.keys()].filter((name) => after.views.get(name) !== before.views.get(name)));

/** What an assembly that runs did on a copy of the store, in two lines: the first for the person who approves it, what became
 * of the rows and instructions; the second for whoever wrote it, what wasn't tried, and how the docs it changes are asked. */
export function ran(before: Holds, after: Holds, untried: string, asked: string): Outcome {
  const lost = [...before.rows]
    .filter(([table, n]) => (after.rows.get(table) ?? 0) < n)
    .map(([table, n]) => `${table} ${n} → ${after.rows.get(table) ?? "gone"}`);
  const fresh = [...after.rows.keys()].filter((table) => !before.rows.has(table));
  const grew = [...before.rows]
    .filter(([table, n]) => after.rows.get(table)! > n)
    .map(([table, n]) => `${table} ${n} → ${after.rows.get(table)}`);
  const unsaid = before.instructions.filter((key) => !after.instructions.includes(key));
  const written = writtenKeys(before.views.get("doc_instructions"));
  const named = unsaid.filter((key) => written.has(key));
  if (named.length < unsaid.length) named.push(`${unsaid.length - named.length} other`);
  const words = [
    [
      "It runs on a copy of the store, and a start after it.",
      lost.length ? `Rows are lost: ${lost.join(", ")}.` : "No table has fewer rows.",
      fresh.length ? `New tables: ${fresh.join(", ")}.` : "",
      grew.length ? `Rows added: ${grew.join(", ")}.` : "",
      named.length ? `instructions no longer says: ${named.join(", ")}.` : "",
    ],
    ["This tried neither its page nor what each member may write: Preview is where both are.", untried, asked],
  ];
  return { words: words.map((line) => line.filter(Boolean).join(" ")).join("\n"), fails: 0 };
}

/** A string or a number and no more, but for its type, as PostgreSQL writes one, and the column's name. */
const LITERAL =
  /^(?:'((?:[^']|'')*)'|(\d+(?:\.\d+)?))(?:::[a-z_][\w ]*?)?(?:\s+(?:as\s+)?(?:[a-z_]\w*|"[^"]*"|`[^`]*`|\[[^\]]*\]))?$/i;

/** The keys `doc_instructions` says that are written in its SQL, whoever reads it: its fourth column, where that is a
 * string or a number. Only these are named in what a trial did: a key worked out from a row may hold what it holds. */
function writtenKeys(viewSql = "") {
  const keys = new Set<string>();
  for (const key of columns(viewSql, 3)) {
    const [, words, number] = LITERAL.exec(viewSql.slice(key[0]?.from, key.at(-1)?.to)) ?? [];
    if (words !== undefined) keys.add(words.replaceAll("''", "'"));
    if (number !== undefined) keys.add(number);
  }
  return keys;
}

const LIBRARY = new Set(PUBLIC_MODULES.map((m) => `catboat/${m}`));
const OF_COMPUTE = new Set(COMPUTE_MODULES.map((m) => `catboat/${m}`));
const BESIDE = /^\.\/([a-z0-9.-]+\.js)$/;

/** Reads a script, running none of it: a macro in it (`with { type: "macro" }`) would be run as it is read. */
// `macro` is typed as what macros replace, and may be false, for none
export const jsValidator = new Bun.Transpiler({ loader: "js", macro: false as never });

/** Each circle of scripts that import one another, by the names in it (`from`: those each imports). */
function circles(from: Map<string, string[]>) {
  const found: string[][] = [];
  for (const start of from.keys()) {
    const walk = (path: string[]) => {
      for (const there of from.get(path.at(-1)!)!)
        if (there === start) found.push(path);
        // each is found once, from the first of its names
        else if (there > start && from.has(there) && !path.includes(there)) walk([...path, there]);
    };
    walk([start]);
  }
  return found;
}

/** What Bun finds wrong with some scripts as it puts each together with all it imports: a name that isn't exported. */
async function unlinked(entries: string[], scripts: Map<string, string>) {
  if (!entries.length) return [];
  const files: Record<string, string> = {};
  for (const [name, text] of Object.entries(BROWSER_SOURCES)) files[`/_cb${name}`] = text;
  for (const [name, text] of scripts) files[`/${name}`] = text;
  const { logs } = await Bun.build({
    entrypoints: entries.map((name) => `/${name}`),
    files,
    target: "browser",
    format: "esm",
    plugins: [
      {
        name: "catboat-lib",
        setup: (build) =>
          void build.onResolve({ filter: /^catboat\// }, ({ path }) => ({ path: `/_cb${sourceOf(path.slice(8))}` })),
      },
    ],
    throw: false,
  });
  return logs.flatMap(({ level, message, position }) => {
    if (level !== "error") return [];
    const words = message
      .replaceAll(/["'](?:\.\.\/)*_cb\/(?:[^"']+\/)?([^"'/]+)\.ts["']/g, '"catboat/$1"')
      .replaceAll(/["'](?:\.\.\/)+/g, '"');
    return position?.file ? `${position.file.replace(/^.*\//, "")}: ${words}` : words;
  });
}

/** What is wrong with the web components of some code, in words: each that doesn't read as a script, imports from
 * anywhere but catboat and the scripts beside it, or what shows compute where there is none (`compute`), from one that
 * isn't there or a name it doesn't export, or in a circle. */
export async function faults(code: Map<string, string>, compute: boolean) {
  const said: string[] = [];
  /** The scripts each that reads as one imports from. */
  const from = new Map<string, string[]>();
  /** Those that import from nowhere else, by what they say. */
  const sound = new Map<string, string>();
  for (const [name, text] of [...code].sort(([a], [b]) => (a < b ? -1 : 1))) {
    if (!name.endsWith(".js")) continue;
    try {
      const paths = jsValidator.scan(text).imports.map(({ path }) => path);
      const wrong = paths.flatMap((path) => {
        if (OF_COMPUTE.has(path) && !compute)
          return `${name} imports ${path}, which shows a member's compute, and there is none here`;
        if (LIBRARY.has(path) || BESIDE.test(path)) return [];
        return `${name} doesn’t read as a script: a web component imports from catboat/… or from a script beside it, as ./fields.js: not ${path}`;
      });
      said.push(...wrong);
      from.set(name, [...new Set(paths.flatMap((path) => BESIDE.exec(path)?.[1] ?? []))]);
      if (!wrong.length) sound.set(name, text);
    } catch (e) {
      said.push(`${name} doesn’t read as a script: ${(e as Error).message}`);
    }
  }
  /** Those whose own fault in what they import is said already. */
  const lost = new Set<string>();
  for (const [name, beside] of from)
    for (const there of beside)
      if (!code.has(there)) {
        said.push(`${name} imports from ${there}, and there is no such web component`);
        lost.add(name);
      }
  const round = circles(from);
  for (const path of round)
    said.push(`${[...path, path[0]].join(" imports from ")}, in a circle: none of them would run`);
  const whole = (name: string) => sound.has(name) && !lost.has(name);
  const entries = [...sound.keys()].filter(
    (name) => whole(name) && !round.some((path) => path.includes(name)) && from.get(name)!.every(whole),
  );
  return [...said, ...(await unlinked(entries, sound))];
}

/** The first fault a draft brings, in its needs, its web components or its formulas: one that is live already isn't its
 * own, but in a needs file it writes. And, in words, what its formulas read that nothing says the value of. */
async function brings({ live, next, compute }: Scripts) {
  const own = (file: string) => live.get(file) !== next.get(file);
  const needs = [...next].flatMap(([name, code]) => (name.endsWith(".needs.json") ? { name, code } : []));
  try {
    checkNeeds(
      needs.filter(({ name }) => own(name)),
      needs.filter(({ name }) => !own(name)),
    );
  } catch (e) {
    return { fault: (e as Error).message, untried: "" };
  }
  const was = new Set([...(await faults(live, compute)), ...tryFormulas(live).failed.map(({ why }) => why)]);
  const { failed: fails, unknown: unsaid } = tryFormulas(next);
  const missing = new Set(unsaid.flatMap(({ files, what }) => (files.some(own) ? what : [])));
  const broken = fails.find(({ files, why }) => files.some(own) || !was.has(why));
  return {
    fault:
      (await faults(next, compute)).find((fault) => !was.has(fault)) ??
      (broken && `${broken.files.find(own) ?? broken.files[0]}: ${broken.why}`),
    untried: missing.size
      ? `What reads these wasn't worked out, as nothing here says what they hold: ${[...missing].join(", ")}.`
      : "",
  };
}

/** What the copy holds. */
const holds = (on: Database): Holds => {
  const named = (type: string, glob: string) =>
    on
      .query<{ name: string; sql: string }, [string, string]>(
        `select name, sql from sqlite_master where type = ? and name glob ? and name not glob 'sqlite_*' and name not glob 'catboat_*'
         order by name`,
      )
      .all(type, glob);
  const views = new Map(named("view", "doc_[a-z]*").map(({ name, sql }) => [name, sql]));
  return {
    rows: new Map(
      named("table", "*").map(({ name }) => [
        name,
        on.query<{ n: number }, []>(`select count(*) n from ${quote(name)}`).get()!.n,
      ]),
    ),
    views,
    instructions: views.has("doc_instructions")
      ? on
          .query<{ key: string }, []>(
            `select '' || key key from doc_instructions where who = 1 and doc = 'instructions' order by doc_instructions.key`,
          )
          .all()
          .map(({ key }) => key)
      : [],
  };
};

/** Make the copy's docs and rules again, as a start does. */
function remake(on: Database, { parts }: Task) {
  try {
    makeAgain(on, parts);
  } catch (e) {
    throw new No(`its SQL: ${fit(on, e)}`);
  }
}

/** Try a draft on a copy of the store: what it brings is read, its SQL run as approving it would, and then as a start
 * after that would. */
export async function runTrialInMemory(task: Task): Promise<Outcome> {
  using on = Database.deserialize(task.bytes);
  const { assembly, seal } = task;
  const live = () =>
    new Map(
      on
        .query<{ name: string; code: string }, []>(
          `select l.name, c.code from catboat_assembly_live l
           join catboat_assembly_code c on c.assembly = l.assembly and c.name = l.name order by l.name`,
        )
        .all()
        .map(({ name, code }) => [name, code]),
    );
  try {
    const was = live();
    runSync(makeCopyLive(rowsIn(on), assembly));
    const { fault, untried } = await brings({ live: was, next: live(), compute: computes(on) });
    if (fault) return failed(fault);
    seals(on, seal);
    enforceEncrypted(on);
    on.run(`pragma foreign_keys = off`);
    on.run(`pragma legacy_alter_table = off`);
    const before = holds(on);
    on.transaction(() => forward(on, assembly, () => remake(on, task)))();
    on.run(`pragma foreign_keys = on`);
    remake(on, task);
    const thing = findTwice(on, true);
    if (thing) return failed(thing);
    const after = holds(on);
    const changed = changedViews(before, after);
    const asked = changed.size ? health(on, changed) : "";
    runSync(checkNext(rowsIn(on), 1, assembly));
    return ran(before, after, untried, asked);
  } catch (e) {
    return failed(e instanceof No ? e.message : fit(on, e));
  }
}
