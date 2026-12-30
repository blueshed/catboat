import { serialize } from "bun:jsc";
// An app on PostgreSQL compiled to one file (`bun build --compile`), which has only `catboat/postgres`. It tries an assembly by
// running itself again, and that second run is to do the trial and nothing else of the app's.
import { afterAll, beforeAll, expect, test } from "bun:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { onPostgres, pgTest, POSTGRES_URL } from "../../pg.ts";
import { until } from "../../until.ts";

const { fresh, rows, trialRole } = onPostgres();
const dir = mkdtempSync(join(tmpdir(), "catboat-compiled-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

/** Compile a program of these lines, and answer where it is. */
async function compiled(name: string, lines: string) {
  const from = join(import.meta.dir, `${name}.ts`);
  const outfile = join(dir, name);
  const built = await Bun.build({ entrypoints: [from], files: { [from]: lines }, compile: { outfile } });
  expect(built.success).toBe(true);
  return outfile;
}

const APP = `
  import { SQL } from "bun";
  import { postgresApp } from "catboat/postgres";
  const [url, schema, trialUrl] = process.argv.slice(2);
  const { s } = await postgresApp(new SQL(url ?? "postgres://127.0.0.1:1/none"), "", {
    schema, root: "foo", secret: "", assemblies: trialUrl ? { trialSql: new SQL(trialUrl, { max: 2 }) } : true,
  });
  console.log("started");
  const code = { "note.sql": "create table note (id integer);", "a.js": "export const a = 1;" };
  await s.write(1, { doc: "assemblies", kind: "an-assembly", fields: { says: "notes", code } });`;
/** An app that can't start without a setting of its own, which the second run isn't given. */
const NEEDS_A_SETTING = `
  import "catboat/assemblies";
  import { postgresApp } from "catboat/postgres";
  if (!process.env.POSTGRES_URL) throw new Error("no POSTGRES_URL");
  await postgresApp(undefined as never, "", {});`;

let app: string;
beforeAll(async () => {
  app = await compiled("app", APP);
}, 60_000);

/** Run a program as `runTrial` does, and answer what it says. */
async function tried(program: string) {
  const files = { live: new Map(), next: new Map([["a.js", "export const a = 1;"]]), compute: false };
  const its = Bun.spawn([program], {
    stdin: serialize(files, { binaryType: "nodebuffer" }),
    stdout: "pipe",
    stderr: "pipe",
    env: { CATBOAT_TRIAL: "1" },
    timeout: 20_000,
  });
  const [said, wrong] = await Promise.all([new Response(its.stdout).text(), new Response(its.stderr).text()]);
  return { said, wrong, code: await its.exited };
}
const PASSED = { said: '{"words":"","fails":0}', wrong: "", code: 0 };

test("run again for a trial, it does that and asks no database anything", async () => {
  expect(await tried(app)).toEqual(PASSED);
}, 30_000);

test("one that needs a setting of its own does too, where it imports `catboat/assemblies` first", async () => {
  expect(await tried(await compiled("needs", NEEDS_A_SETTING))).toEqual(PASSED);
}, 60_000);

pgTest(
  "an assembly written in it is tried, and passes",
  async () => {
    const schema = fresh();
    const trialUrl = new URL(POSTGRES_URL!);
    trialUrl.username = (await trialRole()).role;
    trialUrl.password = "trial";
    const its = Bun.spawn([app, POSTGRES_URL!, schema, trialUrl.href], { stdout: "pipe", stderr: "inherit" });
    try {
      const said = its.stdout.getReader();
      expect(new TextDecoder().decode((await said.read()).value)).toBe("started\n");
      let found: { fails: number | null; tested: string | null } | undefined;
      await until(async () => {
        [found] = await rows<NonNullable<typeof found>>(`select fails, tested from "${schema}".catboat_assembly`);
        return found?.tested != null;
      }, "the assembly is tried");
      expect(found).toMatchObject({ fails: 0 });
    } finally {
      its.kill();
      await its.exited;
    }
  },
  60_000,
);
