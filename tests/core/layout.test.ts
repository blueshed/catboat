// How the code is laid out, held to: a layer asks nothing of one that stands on it, and a folder is small enough to be read
// at once. `layers.ts` says what the layers are, and runs each without those above it.
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { layered, layerOf, LAYERS } from "./layers.ts";

const ROOT = join(import.meta.dir, "../..");
const code = layered().filter((path) => path.endsWith(".ts") && layerOf(path));
const order = Object.keys(LAYERS);
/** The features that are laid out by themselves (`CLAUDE.md`, The files in `src/`). */
const BY_FEATURE = new Set(["src/undo"]);
/** Where a file stands among the layers: an example, which is an app, with `app`, and what opens PostgreSQL for a test with it. */
const place = (path: string) =>
  order.indexOf(path.startsWith("examples/") ? "app" : path === "tests/pg.ts" ? "postgres" : layerOf(path)!);

/** The files of the repository a file imports, whatever it takes from each: a type, too, is known only where it is said. */
async function importsOf(path: string) {
  const text = await Bun.file(join(ROOT, path)).text();
  const said = [...text.matchAll(/(?:\bfrom |^import |\bimport\()"([^"]+)"/gm)].map(([, name]) => name!);
  const { exports } = (await import("../../package.json")).default as { exports: Record<string, string> };
  return said.flatMap((name) => {
    if (name.startsWith(".")) return relative(ROOT, join(ROOT, dirname(path), name));
    const given = /^catboat(\/.+)?$/.exec(name);
    return given ? exports[`.${given[1] ?? ""}`]!.slice(2) : [];
  });
}

test("no layer asks anything of one that stands on it, nor do its tests", async () => {
  const wrong: string[] = [];
  for (const path of code)
    for (const asked of await importsOf(path))
      if (place(asked) > place(path) && existsSync(join(ROOT, asked))) wrong.push(`${path} imports ${asked}`);
  expect(wrong).toEqual([]);
});

test("a part of the library imports another only where docs/contracts.md draws it", async () => {
  const [drawing] = /```mermaid\n[\s\S]*?```/.exec(await Bun.file(join(ROOT, "docs/contracts.md")).text())!;
  // every folder of src/ and of src/features/, but the two that everything stands on
  const partOf = (path: string) => /^src\/(?:features\/)?(\w+)\//.exec(path)?.[1];
  const isGround = (part: string) => ["runtime", "store"].includes(part);
  const drawn = [...drawing.matchAll(/^ *(\w+) --> (\w+)$/gm)].flatMap(([, from, to]) =>
    isGround(to!) ? [] : [`${from} --> ${to}`],
  );
  const imported = new Set<string>();
  for (const path of code)
    for (const asked of await importsOf(path)) {
      const [from, to] = [partOf(path), partOf(asked)];
      if (from && to && from !== to && !isGround(to)) imported.add(`${from} --> ${to}`);
    }
  expect([...imported].sort()).toEqual(drawn.sort());
});

test("a feature laid out by itself is one folder, with none inside; elsewhere a folder holds a few of each", () => {
  const holds = new Map<string, Set<string>>();
  for (const path of code.filter((path) => path.startsWith("src/")))
    for (let at = path; at !== "src"; at = dirname(at)) {
      const folder = dirname(at);
      holds.set(folder, (holds.get(folder) ?? new Set()).add(at));
    }
  const full = [...holds].flatMap(([folder, its]) => {
    const files = [...its].filter((path) => path.endsWith(".ts")).length;
    const folders = its.size - files;
    if (folder === "src") return [];
    const isFull = BY_FEATURE.has(folder) ? folders > 0 : files > 6 || folders > 5;
    return isFull ? `${folder}: ${files} files, ${folders} folders` : [];
  });
  expect(full).toEqual([]);
});

test("each file of src/ opens by saying what it is", async () => {
  const unsaid: string[] = [];
  for (const path of code.filter((path) => path.startsWith("src/")))
    if (!(await Bun.file(join(ROOT, path)).text()).startsWith("// ")) unsaid.push(path);
  expect(unsaid).toEqual([]);
});
