// catboat a layer at a time (`bun run layers`): each layer's tests are run on a copy of the repository that has only it and
// the layers it stands on, so what it does is shown to need nothing above it. `bun run layers core` runs one.
import { cpSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { Glob } from "bun";

const ROOT = join(import.meta.dir, "../..");

/** The layers, each standing on those before it, and the folders of `src/` that are its. A file is of the layer that names
 * the folder nearest to it, and a test in `tests/core/` of the layer of the folder it is named for. */
export const LAYERS: Record<string, string[]> = {
  core: ["store", "runtime"],
  rest: ["", "store/postgres", "store/snapshot"],
};

/** The layer of a file, by its path from the repository's root; undefined where it is of none. */
export function layerOf(path: string): string | undefined {
  const within = /^(?:src|tests\/core)\/(.*)$/.exec(path)?.[1];
  if (within === undefined) return;
  let nearest: { layer: string; folder: string } | undefined;
  for (const [layer, folders] of Object.entries(LAYERS))
    for (const folder of folders)
      if ((folder === "" || within.startsWith(`${folder}/`)) && !(nearest && nearest.folder.length > folder.length))
        nearest = { layer, folder };
  return nearest?.layer;
}

const files = (glob: string) => [...new Glob(glob).scanSync(ROOT)].sort();
/** Every file of `src/` and of its tests. */
export const layered = () => [...files("src/**/*"), ...files("tests/core/**/*")];

/** Run one layer's tests where nothing above it is: whether they pass. */
async function alone(layer: string) {
  const names = Object.keys(LAYERS);
  const below = new Set(names.slice(0, names.indexOf(layer) + 1));
  const dir = mkdtempSync(join(tmpdir(), `catboat-${layer}-`));
  try {
    const shared = [...files("tests/*.ts"), ...files("src/*.d.ts"), "package.json", "tsconfig.json", "bunfig.toml"];
    const its = layered().filter((path) => below.has(layerOf(path)!));
    for (const path of [...shared, ...its]) cpSync(join(ROOT, path), join(dir, path));
    symlinkSync(join(ROOT, "node_modules"), join(dir, "node_modules"));
    const tests = its.filter((path) => path.endsWith(".test.ts") && layerOf(path) === layer);
    const run = Bun.spawn(["bun", "test", "--isolate", "--timeout", "30000", ...tests.map((path) => `./${path}`)], {
      cwd: dir,
      stdio: ["ignore", "inherit", "inherit"],
    });
    return (await run.exited) === 0;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

if (import.meta.main) {
  const asked = process.argv.slice(2);
  for (const layer of asked.length ? asked : Object.keys(LAYERS)) {
    console.log(`\n${layer}, on its own`);
    if (!(await alone(layer))) process.exit(1);
  }
}
