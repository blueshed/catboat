// catboat a layer at a time (`bun run layers`): each layer's tests are run on a copy of the repository that has only it and
// the layers it stands on, so what it does is shown to need nothing above it. `bun run layers core` runs one.
import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Glob } from "bun";

const ROOT = join(import.meta.dir, "../..");

/** The layers, each standing on those before it, and the folders of `src/` that are its. A file is of the layer that names
 * the folder nearest to it, and a test in `tests/core/` of the layer of the folder it is named for: one in `tests/core/`
 * itself is about the whole repository, and is of none. */
export const LAYERS: Record<string, string[]> = {
  core: ["store", "runtime"],
  snapshot: ["store/snapshot"],
  people: ["features/people"],
  files: ["features/files"],
  history: ["features/history", "undo"],
  compute: ["features/compute"],
  door: ["features/door"],
  building: ["building"],
  app: ["app"],
  postgres: [
    "store/postgres",
    "features/people/links/postgres",
    "features/people/members/postgres",
    "features/files/postgres",
    "features/history/trail/postgres",
    "features/compute/postgres",
    "building/postgres",
    "app/postgres",
    "app/to-postgres",
  ],
};

/** The layer of a file, by its path from the repository's root; undefined where it is of none. What a feature has for PostgreSQL is
 * beside the rest of it, with `.pg` in its name. */
export function layerOf(path: string): string | undefined {
  const within = /^(?:src|tests\/core)\/(.*)$/.exec(path)?.[1];
  if (within === undefined) return;
  if (/\.pg\.[^/]+$/.test(within)) return "postgres";
  let nearest: { layer: string; folder: string } | undefined;
  for (const [layer, folders] of Object.entries(LAYERS))
    for (const folder of folders)
      if (within.startsWith(`${folder}/`) && !(nearest && nearest.folder.length > folder.length))
        nearest = { layer, folder };
  return nearest?.layer;
}

/** What every layer has: what runs its tests, stores of older versions, and the documents its door serves. */
const SHARED = [
  "*.{json,toml}",
  "tests/*.ts",
  "tests/{before,tls}/*",
  "src/*.d.ts",
  ".claude/skills/**/*.md",
  "docs/artwork/*",
];
/** What `app` has besides: the examples, each an app, but never an example's own store. */
const APPS = ["examples/**/*.{css,html,js,json,md,sql,svg,ts}"];

const files = (glob: string) => [...new Glob(glob).scanSync({ cwd: ROOT, dot: true })].sort();
/** Every file of `src/` and of its tests. */
export const layered = () => [...files("src/**/*"), ...files("tests/core/**/*")];

/** Run one layer's tests where nothing above it is: whether they pass, and what they said. */
async function alone(layer: string) {
  const names = Object.keys(LAYERS);
  const below = new Set(names.slice(0, names.indexOf(layer) + 1));
  const dir = mkdtempSync(join(tmpdir(), `catboat-${layer}-`));
  try {
    const shared = (below.has("app") ? [...SHARED, ...APPS] : SHARED).flatMap(files);
    const its = layered().filter((path) => below.has(layerOf(path)!));
    for (const path of [...shared, ...its]) cpSync(join(ROOT, path), join(dir, path));
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
    const tests = its.filter((path) => path.endsWith(".test.ts") && layerOf(path) === layer);
    const run = Bun.spawn(["bun", "test", "--isolate", "--timeout", "30000", ...tests.map((path) => `./${path}`)], {
      cwd: dir,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const said = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text()]);
    return { passed: (await run.exited) === 0, said: said.join("") };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const asked = process.argv.slice(2);
  // nothing is above the last, so the whole suite is its run
  const layers = asked.length ? asked : Object.keys(LAYERS).slice(0, -1);
  // side by side, as each has a folder of its own; what they said is told in their order
  const runs = layers.map((layer) => [layer, alone(layer)] as const);
  for (const [layer, run] of runs) {
    const { passed, said } = await run;
    if (passed) console.log(`${layer}, on its own: ${/Ran .*/.exec(said)?.[0]}`);
    else {
      console.log(`\n${layer}, on its own:\n${said}`);
      process.exitCode = 1;
    }
  }
}
