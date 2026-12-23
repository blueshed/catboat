// Blank started as an app made from the template starts it (`catboat/blank/start`): its own folder, and a `main.ts` of
// two lines. Its store and files are there, unless its settings say where (review 096, finding 6).
import { afterAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { onPostgres, pgTest, POSTGRES_URL } from "../pg.ts";

const dir = mkdtempSync(`${tmpdir()}/catboat-start-`);
afterAll(() => rmSync(dir, { recursive: true, force: true }));
mkdirSync(`${dir}/node_modules`);
symlinkSync(resolve(import.meta.dir, "../.."), `${dir}/node_modules/catboat`);
await Bun.write(`${dir}/main.ts`, `import { start } from "catboat/blank/start";\nawait start(import.meta.dir);\n`);

/** Start it with these settings and no others, and say what it said, what \`then\` found, and how it ended. */
async function started(settings: Record<string, string>, then: (at: string) => unknown = () => {}) {
  const { PATH = "", HOME = "" } = process.env;
  const app = Bun.spawn(["bun", "main.ts"], {
    cwd: dir,
    env: { PATH, HOME, PORT: "0", ...settings },
    stdout: "pipe",
    stderr: "pipe",
  });
  try {
    const { value } = await app.stdout.getReader().read();
    const said = value ? new TextDecoder().decode(value).trim().split("\n") : [await new Response(app.stderr).text()];
    return { said, found: await then(said[0]!) };
  } finally {
    app.kill();
    await app.exited;
  }
}
const opens = async (link: string) => {
  const signedIn = await fetch(link, { redirect: "manual" });
  return [signedIn.status, signedIn.headers.has("set-cookie")];
};

test("with no settings, its store is beside its own main.ts, and it says the first member's link and the door", async () => {
  const { said, found } = await started({}, opens);
  expect(said).toEqual([expect.stringMatching(/\/in\/foo$/), expect.stringMatching(/\/mcp\/[0-9a-f]{32}$/)]);
  expect(found).toEqual([302, true]);
  expect(existsSync(`${dir}/blank.sqlite`)).toBe(true);
});

test("served, it says its address alone; a store named is where it is", async () => {
  const at = `${dir}/named.sqlite`;
  const { said } = await started({ NODE_ENV: "production", ROOT_TOKEN: "a-long-one", BLANK: at });
  expect(said).toEqual([expect.stringMatching(/^http:\/\/[^/]+$/)]);
  expect(existsSync(at)).toBe(true);
});

const { fresh, rows } = onPostgres();
pgTest("with DATABASE_URL, it is on PostgreSQL, and makes no store of its own", async () => {
  rmSync(`${dir}/blank.sqlite`, { force: true });
  const schema = fresh();
  const { found } = await started({ DATABASE_URL: POSTGRES_URL!, POSTGRES_SCHEMA: schema }, opens);
  const members = await rows(`select name from "${schema}".member`);
  expect([found, members, existsSync(`${dir}/blank.sqlite`)]).toEqual([[302, true], [{ name: "Root" }], false]);
});
