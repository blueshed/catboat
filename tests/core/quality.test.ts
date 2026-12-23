import { expect, test } from "bun:test";

// Static, bundle, CSS-variable, dialog-policy, and CLI checks across `src/` and `examples/`.
import { Glob } from "bun";

import { PATTERNS } from "../../examples/assemblies/patterns.ts";

const ROOT = new URL("../..", import.meta.url).pathname;
const transpiler = new Bun.Transpiler({ loader: "ts" });

/** Remove string and simple template literals from comment-free transpiled JS. */
const stripStrings = (code: string) =>
  code.replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\$]|(?!\$\{)\$)*`/g, '""');

/** Custom properties defined (`--name:`) in a CSS string. */
const cssDefs = (css: string) => new Set([...css.matchAll(/(--[a-zA-Z0-9_-]+)\s*:/g)].map((m) => m[1]!));

/** Custom properties referenced via `var(--name)` without a fallback value. */
const bareCssRefs = (css: string) => [
  ...new Set([...css.matchAll(/var\(\s*(--[a-zA-Z0-9_-]+)\s*\)/g)].map((m) => m[1]!)),
];

test("every example HTML entrypoint bundles cleanly with no unexpected CSS or JS warnings", async () => {
  const htmls = [...new Glob("examples/**/*.html").scanSync(ROOT)].sort();
  expect(htmls.length).toBeGreaterThanOrEqual(9);
  const issues: string[] = [];
  await Promise.all(
    htmls.map(async (rel) => {
      const res = await Bun.build({ entrypoints: [`${ROOT}${rel}`] });
      if (!res.success) issues.push(`${rel}: build failed`);
      for (const log of res.logs) {
        // Bun's CSS parser does not yet recognise CustomStateSet `:state(...)`, which CatBoat uses in src/page.css.
        if (log.message.includes("Unsupported pseudo-class or pseudo-element 'state'")) continue;
        issues.push(`${rel}: [${log.level}] ${log.message}`);
      }
    }),
  );
  expect(issues).toEqual([]);
});

test("every example and assembly CSS file resolves all fallback-free var(--*) custom properties", async () => {
  const [pageCss, blankCss] = await Promise.all([
    Bun.file(`${ROOT}src/page.css`).text(),
    Bun.file(`${ROOT}examples/blank/blank.css`).text(),
  ]);
  const blankBase = new Set([...cssDefs(pageCss), ...cssDefs(blankCss)]);
  const shared = cssDefs(await Bun.file(`${ROOT}examples/columns.css`).text());
  const sharing = [...PATTERNS.filter((name) => name !== "dungeon"), "aisles", "tasks"];
  const missing: string[] = [];

  for (const rel of [...new Glob("examples/assemblies/**/*.css").scanSync(ROOT)].sort()) {
    const css = await Bun.file(`${ROOT}${rel}`).text();
    const defs = cssDefs(css);
    // what the patterns share goes in with each but the dungeon (`patterns.ts`), and with the lists that aisles and
    // tasks are put beside (`lists.ts`)
    if (sharing.some((name) => rel.startsWith(`examples/assemblies/${name}/`))) for (const v of shared) defs.add(v);
    for (const v of bareCssRefs(css)) if (!blankBase.has(v) && !defs.has(v)) missing.push(`${rel}: ${v}`);
  }
  for (const rel of [...new Glob("examples/*/*.css").scanSync(ROOT)].sort()) {
    if (rel === "examples/blank/blank.css") continue;
    const css = await Bun.file(`${ROOT}${rel}`).text();
    // what it says itself, and what the shared files it imports say
    const defs = new Set([...cssDefs(pageCss), ...cssDefs(css)]);
    for (const [, name] of css.matchAll(/^@import "\.\.\/([\w-]+\.css)";$/gm))
      for (const v of cssDefs(await Bun.file(`${ROOT}examples/${name}`).text())) defs.add(v);
    for (const v of bareCssRefs(css)) if (!defs.has(v)) missing.push(`${rel}: ${v}`);
  }
  expect(missing).toEqual([]);
});

test("no source or example stylesheet nests :has() inside :has()", async () => {
  const nested: string[] = [];
  for (const rel of [...new Glob("{src,examples}/**/*.css").scanSync(ROOT)].sort()) {
    const css = (await Bun.file(`${ROOT}${rel}`).text())
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g, '""');
    for (let i = css.indexOf(":has("); i !== -1; i = css.indexOf(":has(", i + 5)) {
      let depth = 1;
      for (let j = i + 5; j < css.length && depth > 0; j++) {
        const ch = css[j]!;
        if (ch === "(") depth++;
        else if (ch === ")") depth--;
        else if (ch === ":" && css.startsWith(":has(", j)) {
          nested.push(`${rel}: nested :has() near offset ${j}`);
          break;
        }
      }
    }
  }
  expect(nested).toEqual([]);
});

test("no stylesheet uses structural pseudo-classes after ::part() or unprefixed user-select", async () => {
  const issues: string[] = [];
  for (const rel of [...new Glob("{src,examples}/**/*.css").scanSync(ROOT)].sort()) {
    const css = (await Bun.file(`${ROOT}${rel}`).text()).replace(/\/\*[\s\S]*?\*\//g, "");
    for (const m of css.matchAll(
      /::part\([^)]*\)(?::[a-z-]+(?:\([^)]*\))?)*:(?:empty|first-child|last-child|only-child|nth-child|nth-last-child|first-of-type|last-of-type|only-of-type|nth-of-type|nth-last-of-type)\b/g,
    ))
      issues.push(`${rel}: invalid selector ${m[0]}`);
    for (const m of css.matchAll(/\{([^{}]*)\}/g)) {
      const block = m[1]!;
      const unprefixed = /(?:^|[;\s])user-select\s*:\s*([^;\s}]+)/.exec(block);
      if (unprefixed && !new RegExp(`-webkit-user-select\\s*:\\s*${unprefixed[1]!}\\b`).test(block))
        issues.push(`${rel}: user-select: ${unprefixed[1]!} missing matching -webkit-user-select`);
    }
  }
  expect(issues).toEqual([]);
});

test("no source or example script calls browser confirm(), alert(), or prompt()", async () => {
  const hits: string[] = [];
  for (const rel of [...new Glob("{src,examples}/**/*.{ts,js}").scanSync(ROOT)].sort()) {
    const code = stripStrings(transpiler.transformSync(await Bun.file(`${ROOT}${rel}`).text()));
    for (const m of code.matchAll(/(?:^|[^\w$.]|\b(?:window|self|globalThis)\.)(confirm|alert|prompt)\s*\(/g))
      hits.push(`${rel}: ${m[1]}()`);
  }
  expect(hits).toEqual([]);
});

test("assemblies write CLI validates missing arguments cleanly across all subcommands", () => {
  const cases: [string[], string][] = [
    [[], "say the door: bun run blank:lists"],
    [["aisles"], "say the door: bun run blank:aisles"],
    [["pattern", "chat"], "say the pattern and the door: bun run blank:pattern"],
    [["out", "blank.sqlite"], "say the store and the folder: bun run blank:out"],
    [["in", "http://localhost:3433/mcp/tok"], "say the door and the folder: bun run blank:in"],
    [["to-postgres"], "say the store, and where PostgreSQL is in DATABASE_URL: bun run blank:to-postgres"],
    [["to-postgres", "blank.sqlite", "--schema"], "--schema"],
  ];
  for (const [args, expected] of cases) {
    const proc = Bun.spawnSync([process.execPath, `${ROOT}examples/assemblies/write.ts`, ...args], {
      cwd: ROOT,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(proc.exitCode).not.toBe(0);
    expect(proc.stderr.toString()).toContain(expected);
  }
});
