// Blank started as an app made from the template starts it (`catboat/blank/start`): its own folder, and a `main.ts` of
// two lines. Its store and files are there, unless its settings say where.
import { Database } from "bun:sqlite";
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve } from "node:path";

import { onPostgres, pgTest, POSTGRES_URL } from "../pg.ts";

const dir = mkdtempSync(`${tmpdir()}/catboat-start-`);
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

test("a start that is refused leaves the store as it was: without its own LINK_KEY, a ROOT_TOKEN, or its sign-in", async () => {
  const file = `${dir}/before.sqlite`;
  using db = new Database(file);
  db.run(await Bun.file(new URL("../core/before/store-0.3.16-sealed.sql", import.meta.url)).text());
  // as one from 0.4.3 whose people sign in with accounts is marked
  const marked = `create table catboat_auth (mode primary key, at integer not null) without rowid;
    insert into catboat_auth values ('accounts', 1)`;
  const whole = () =>
    db
      .query<{ type: string; name: string }, []>(`select type, name, sql from sqlite_master order by type, name`)
      .all()
      .map((it) => [it, it.type === "table" && db.query(`select * from "${it.name}"`).all()]);
  const refused = async (settings: Record<string, string>) => {
    const was = whole();
    const { said } = await started({ BLANK: file, ...settings });
    expect(whole()).toEqual(was);
    return said.join();
  };
  const LINK_KEY = "test-0316-secret";
  const USES = "This store uses accounts (AUTH): refusing to start in link mode";
  // one from before has no mark: someone has an account
  expect(await refused({ LINK_KEY })).toContain(USES);
  db.run(`delete from member_account`);
  expect(await refused({ LINK_KEY: "another" })).toContain("LINK_KEY isn't the secret");
  expect(await refused({})).toContain("This store's links are sealed: say LINK_KEY");
  expect(await refused({ LINK_KEY, NODE_ENV: "production" })).toContain("ROOT_TOKEN isn't set");
  db.run(marked);
  expect(await refused({ LINK_KEY })).toContain(USES);
  // and with nothing to refuse, it is brought forward
  db.run(`drop table catboat_auth`);
  expect((await started({ BLANK: file, LINK_KEY })).said[0]).toEndWith("/in/foo");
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
