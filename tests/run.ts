// The tests, run side by side (`bun run test`): what it is given goes to `bun test` as it is, a file's name or `--changed`.
// With a PostgreSQL (`POSTGRES_URL`), each of Bun's workers has a database of its own, as some tests count what is in one.
// With `--coverage` and all the tests, it says which files of `src/` none of them loaded: Bun's own report leaves such a file
// out, and says 100% of the rest. What failed is named last.
import { mkdtempSync, rmSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";

import { SQL } from "bun";

import { databaseOf } from "./worker.ts";

const ROOT = join(import.meta.dir, "..");

/** Files no test loads, each with what tries it. */
const ELSEWHERE = new Set([
  // a program of its own, which each test of a trial starts
  "src/building/trial/trial-process.ts",
]);

/** Of the files of `src/`, those a run's coverage (`lcov`) hasn't got: PostgreSQL's, and others. One of types alone has nothing
 * to run, and isn't said. */
export async function untried(lcov: string, sources: string[], read: (path: string) => Promise<string>) {
  const loaded = new Set(Array.from(lcov.matchAll(/^SF:(.*)$/gm), ([, path]) => path));
  const typescript = new Bun.Transpiler({ loader: "ts" });
  const missing = { postgres: [] as string[], others: [] as string[] };
  for (const path of sources) {
    if (loaded.has(path) || ELSEWHERE.has(path)) continue;
    if (!typescript.transformSync(await read(path)).trim()) continue;
    missing[/\/(to-)?postgres\/|\.pg\./.test(path) ? "postgres" : "others"].push(path);
  }
  return missing;
}

/** The tests that failed, each by its file and name, of what a run wrote of itself (JUnit's XML). */
export const failed = (xml: string) =>
  Array.from(xml.matchAll(/<testcase ([^>]*[^/])>\s*<failure/g), ([, its]) => {
    const said = (name: string) => new RegExp(`(?:^| )${name}="([^"]*)"`).exec(its!)?.[1] ?? "";
    return `${said("file")}: ${unescaped(said("name"))}`;
  });
const MARKS: Record<string, string> = { lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" };
const unescaped = (text: string) =>
  text.replace(/&(lt|gt|quot|apos|amp|#39);/g, (_, mark: string) => MARKS[mark] ?? "'");

/** The most connections one worker has been seen to hold: a test's servers each have a pool. */
const CONNECTIONS = 33;

/** A database for each worker, as many workers as the server has connections for, and how the databases are taken away. */
async function databases(url: string, most: number) {
  const sql = new SQL(url, { max: 1 });
  const [allowed] = (await sql`show max_connections`) as { max_connections: string }[];
  const workers = Math.max(1, Math.min(most, Math.floor(Number(allowed!.max_connections) / CONNECTIONS)));
  const names = Array.from({ length: workers }, (_, i) => new URL(databaseOf(url, i + 1)).pathname.slice(1));
  const drop = async () => {
    for (const name of names) await sql.unsafe(`drop database if exists "${name}" with (force)`);
  };
  await drop(); // what a run that was stopped left
  for (const name of names) await sql.unsafe(`create database "${name}"`);
  return {
    workers,
    async done() {
      await drop();
      await sql.close();
    },
  };
}

if (import.meta.main) {
  const asked = process.argv.slice(2);
  const url = process.env.POSTGRES_URL;
  const whole = asked.length === 1 && asked[0] === "--coverage";
  const kept = mkdtempSync(join(tmpdir(), "catboat-run-"));
  const its = url ? await databases(url, availableParallelism()) : undefined;
  const workers = its?.workers ?? availableParallelism();
  try {
    const coverage = whole ? ["--coverage-reporter=text", "--coverage-reporter=lcov", `--coverage-dir=${kept}`] : [];
    const report = join(kept, "junit.xml");
    const how = [`--parallel=${workers}`, "--timeout", "30000", "--reporter=junit", `--reporter-outfile=${report}`];
    const run = Bun.spawn(["bun", "test", ...how, ...asked, ...coverage], {
      cwd: ROOT,
      env: { ...process.env, ...(url && { WORKERS_POSTGRES_URL: url }) },
      stdio: ["inherit", "inherit", "inherit"],
    });
    process.exitCode = await run.exited;
    if (whole) {
      const sources = [...new Bun.Glob("src/**/*.ts").scanSync(ROOT)].filter((path) => !path.endsWith(".d.ts")).sort();
      const { postgres, others } = await untried(await Bun.file(join(kept, "lcov.info")).text(), sources, (path) =>
        Bun.file(join(ROOT, path)).text(),
      );
      if (postgres.length && !url)
        console.log(
          `\nPostgreSQL wasn't tried: its tests were skipped, and the report above leaves out ${postgres.length} files of src/.` +
            ` CLAUDE.md says how to try it here (The tests and the stores), and GitHub does for each pull request.`,
        );
      const never = url ? [...postgres, ...others] : others;
      if (never.length) {
        console.log(`\nNo test loads these, so the report above leaves them out:\n${never.join("\n")}`);
        process.exitCode = 1;
      }
    }
    // last, where it is seen: what is said of each is far above, among all that passed
    const names = (await Bun.file(report).exists()) ? failed(await Bun.file(report).text()) : [];
    if (names.length) console.log(`\nFailed:\n${names.join("\n")}`);
  } finally {
    await its?.done();
    rmSync(kept, { recursive: true, force: true });
  }
}
