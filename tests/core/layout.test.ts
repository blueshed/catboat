// How the code is laid out, held to: a layer asks nothing of one that stands on it, and a folder is small enough to be read
// at once. `layers.ts` says what the layers are, and runs each without those above it.
import { expect, test } from "bun:test";
import { dirname, join, relative } from "node:path";

import { layered, layerOf, LAYERS } from "./layers.ts";

const ROOT = join(import.meta.dir, "../..");
const code = layered().filter((path) => path.endsWith(".ts"));
const order = Object.keys(LAYERS);
const place = (path: string) => order.indexOf(layerOf(path)!);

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
      if (layerOf(asked) && place(asked) > place(path)) wrong.push(`${path} imports ${asked}`);
  expect(wrong).toEqual([]);
});

test("a folder of src/ holds a few files and a few folders", () => {
  const holds = new Map<string, Set<string>>();
  for (const path of code.filter((path) => path.startsWith("src/")))
    for (let at = path; at !== "src"; at = dirname(at)) {
      const folder = dirname(at);
      holds.set(folder, (holds.get(folder) ?? new Set()).add(at));
    }
  const full = [...holds].flatMap(([folder, its]) => {
    const files = [...its].filter((path) => path.endsWith(".ts")).length;
    const folders = its.size - files;
    return files > 6 || folders > 5 ? `${folder}: ${files} files, ${folders} folders` : [];
  });
  expect(full).toEqual([]);
});
