// Check the produced page with Chrome Lighthouse: `bun run lighthouse` (or `bun tests/lists/lighthouse.ts mobile`).
// Starts the example on an in-memory store with a seeded list (open and ticked items, a share, members and an
// agent link) so every component is rendered and audited without touching `lists.sqlite`.
import { existsSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { lists } from "../../examples/lists/server.ts";

const CHROME = "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";
const form = process.argv[2] === "mobile" ? "mobile" : "desktop";
const out = join(tmpdir(), `catboat-lighthouse-${process.pid}.json`);

const { db, server } = lists(":memory:", 0, "foo");
db.run(`update member set name = 'Peter' where id = 1`);
db.run(`insert into member (id, name, inviter) values (2, 'Sam', 1)`);
db.run(`insert into catboat_link (token, member) values (encrypt('sams'), 2)`);
db.run(
  `insert into catboat_link (token, member, label, until) values (encrypt('claudes'), 1, 'claude', '2999-01-01T00:00:00Z')`,
);
db.run(`insert into list (id, name, maker) values (1, 'Shopping', 1)`);
db.run(`insert into share (list, member) values (1, 2)`);
db.run(`insert into catboat_file (name, who, size, at) values ('file:${"0".repeat(64)}.txt', 1, 4, 0)`);
db.run(
  `insert into item (list, text, done, file) values (1, 'milk', 0, 'file:${"0".repeat(64)}.txt'), (1, 'bread', 1, null)`,
);

try {
  const args = [
    "bunx",
    "--yes",
    "lighthouse",
    `http://localhost:${server.port}/#/list/1`,
    ...(form === "desktop" ? ["--preset=desktop"] : []),
    "--extra-headers",
    JSON.stringify({ Cookie: "link=foo" }),
    "--chrome-flags=--headless=new --no-sandbox",
    "--output=json",
    `--output-path=${out}`,
    "--quiet",
  ];
  const env = { ...process.env };
  if (!env.CHROME_PATH && existsSync(CHROME)) env.CHROME_PATH = CHROME;

  const proc = Bun.spawn(args, { env, stdout: "inherit", stderr: "inherit" });
  const code = await proc.exited;
  if (code !== 0) process.exit(code);

  type Audit = { title: string; score: number | null; displayValue?: string };
  type Report = {
    categories: Record<string, { title: string; score: number | null }>;
    audits: Record<string, Audit>;
  };
  const report = (await Bun.file(out).json()) as Report;

  console.log(`Lighthouse (${form}) — http://localhost:${server.port}/#/list/1`);
  let ok = true;
  for (const [id, c] of Object.entries(report.categories)) {
    const score = Math.round((c.score ?? 0) * 100);
    console.log(`  ${c.title}: ${score}`);
    if (["accessibility", "best-practices", "seo"].includes(id) && score < 100) ok = false;
    if (id === "performance" && score < 90) ok = false;
  }

  const failed = Object.entries(report.audits).filter(([, a]) => a.score !== null && a.score < 1);
  if (failed.length) {
    console.log("\nAudits below 100:");
    for (const [id, a] of failed)
      console.log(
        `  - ${id} (${Math.round(a.score! * 100)}): ${a.title}${a.displayValue ? ` — ${a.displayValue}` : ""}`,
      );
  }
  if (!ok) process.exit(1);
} finally {
  if (existsSync(out)) unlinkSync(out);
  await server.stop(true);
}
