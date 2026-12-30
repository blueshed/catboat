// Static, bundle, CSS-variable, dialog-policy, and CLI checks across `src/` and `examples/`.
import { expect, test } from "bun:test";
import { readdirSync } from "node:fs";

import { Glob } from "bun";

import { stylesheets } from "../../examples/assemblies/carry.ts";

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
        // Bun's CSS parser does not yet recognise CustomStateSet `:state(...)`, which CatBoat uses in src/page/page.css.
        if (log.message.includes("Unsupported pseudo-class or pseudo-element 'state'")) continue;
        issues.push(`${rel}: [${log.level}] ${log.message}`);
      }
    }),
  );
  expect(issues).toEqual([]);
});

test("every example and assembly CSS file resolves all fallback-free var(--*) custom properties", async () => {
  const [pageCss, blankCss] = await Promise.all([
    Bun.file(`${ROOT}src/page/page.css`).text(),
    Bun.file(`${ROOT}examples/blank/blank.css`).text(),
  ]);
  const blankBase = new Set([...cssDefs(pageCss), ...cssDefs(blankCss)]);
  const missing: string[] = [];

  for (const rel of [...new Glob("examples/assemblies/**/*.css").scanSync(ROOT)].sort()) {
    // what a folder's stylesheet imports goes in with it (`carry.ts`)
    const css = Object.values(await stylesheets(`${ROOT}${rel}`)).join("\n");
    const defs = cssDefs(css);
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

test("Blank's commands, short of an argument, say what they need", () => {
  const write = "examples/assemblies/write.ts";
  const toPostgres = "examples/blank/to-postgres.ts";
  const cases: [string[], string][] = [
    [[write], "say in, lists or out: bun run blank:in, blank:lists or blank:out"],
    [[write, "lists"], "say the door: bun run blank:lists"],
    [[write, "out", "blank.sqlite"], "say the store and the folder: bun run blank:out"],
    [[write, "in", "http://localhost:3433/mcp/tok"], "say the door and the folder: bun run blank:in"],
    [[toPostgres], "say the store, and where PostgreSQL is in DATABASE_URL: bun run blank:to-postgres"],
    [[toPostgres, "blank.sqlite", "--schema"], "--schema"],
  ];
  for (const [args, expected] of cases) {
    const proc = Bun.spawnSync([process.execPath, ...args], {
      cwd: ROOT,
      stdout: "pipe",
      stderr: "pipe",
    });
    expect(proc.exitCode).not.toBe(0);
    expect(proc.stderr.toString()).toContain(expected);
  }
});

test("what a query inside a query makes is said to be JSON where another's JSON holds it", async () => {
  // SQLite needn't carry what a value is out of a subquery: 3.54.0 (macOS's) does and 3.54.1 (Linux's) doesn't, so a
  // list said without json(…) is a list on one and its text on the other
  const bare: string[] = [];
  for (const dir of ["src", "examples"])
    for (const file of new Bun.Glob("**/*.sql").scanSync({
      cwd: new URL(`../../${dir}`, import.meta.url).pathname,
    }))
      for (const [said] of (await Bun.file(new URL(`../../${dir}/${file}`, import.meta.url)).text()).matchAll(
        /'\w+',\s*\(select json_\w+/g,
      ))
        bare.push(`${dir}/${file}: ${said}`);
  expect(bare).toEqual([]);
});

test("catboat runs on Bun alone: no runtime dependency, and only Bun's types and happy-dom to develop it", async () => {
  const pkg = await Bun.file(new URL("../../package.json", import.meta.url)).json();
  expect(pkg.dependencies).toBeUndefined();
  expect(Object.keys(pkg.devDependencies).sort()).toEqual(["@happy-dom/global-registrator", "@types/bun"]);
});

test("every `bun run` a README tells a visitor to try is a script", async () => {
  const pkg = await Bun.file(new URL("../../package.json", import.meta.url)).json();
  for (const page of ["README.md", "examples/README.md", "examples/lists/README.md"]) {
    const text = await Bun.file(new URL(`../../${page}`, import.meta.url)).text();
    const named = [...text.matchAll(/bun run ([\w:-]+)/g)].map((m) => m[1]!);
    expect(named.length).toBeGreaterThan(0);
    expect(named.filter((n) => !(n in pkg.scripts))).toEqual([]);
  }
});

test("no file of src/ or examples/ uses a Bun macro, which Bun refuses to run for an app that has catboat in node_modules", async () => {
  const noMacros = new Bun.Transpiler({ loader: "ts", macro: false as never });
  for (const file of new Glob("{src,examples}/**/*.{ts,js}").scanSync(ROOT)) {
    const text = await Bun.file(`${ROOT}${file}`).text();
    expect(() => noMacros.transformSync(text), `${file} uses a Bun macro`).not.toThrow();
  }
});

test("each skill is where every agent looks for one: .agents/skills links to all of .claude/skills, and to nothing gone", async () => {
  const its = (at: string) =>
    [...new Glob("*/SKILL.md").scanSync({ cwd: `${ROOT}${at}`, followSymlinks: true })].sort();
  expect(its(".agents/skills")).toEqual(its(".claude/skills"));
  expect(readdirSync(`${ROOT}.agents/skills`).length).toBe(its(".claude/skills").length);
});
