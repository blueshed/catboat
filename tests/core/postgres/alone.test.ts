// `catboat/postgres` is loaded without what an app on SQLite is started with: nothing runs as it is imported, and an app can be
// built with it as CommonJS, which can't wait at the top of a file. Each is in a process of its own, as a test that loads
// PostgreSQL's code where there is no PostgreSQL would have it counted as code that never ran.
import { expect, test } from "bun:test";

const entry = Bun.resolveSync("catboat/postgres", import.meta.dir);
const run = async (cmd: string[], env: Record<string, string> = {}) => {
  const its = Bun.spawn(cmd, {
    env: { ...process.env, ...env },
    stdin: new Blob(["{}"]),
    stdout: "pipe",
    stderr: "pipe",
  });
  const [said, wrong] = await Promise.all([new Response(its.stdout).text(), new Response(its.stderr).text()]);
  return { code: await its.exited, said, wrong };
};

test("importing it starts no trial, and goes on", async () => {
  const code = `await import(${JSON.stringify(entry)}); console.log("imported");`;
  expect(await run([process.execPath, "-e", code], { CATBOAT_TRIAL: "1" })).toEqual({
    code: 0,
    said: "imported\n",
    wrong: "",
  });
});

test("an app with it is built as CommonJS", async () => {
  const built = await run([process.execPath, "build", entry, "--target=bun", "--format=cjs"]);
  expect(built.wrong).toBe("");
  expect(built.code).toBe(0);
});
