// How the code is laid out, held to: each feature is one folder, and a layer asks nothing of one that stands on it. `layers.ts` says what the layers are, and runs each without those above it.
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { LAYER_OF, layered, layerOf, LAYERS } from "./layers.ts";

const ROOT = join(import.meta.dir, "../..");
const code = layered().filter((path) => path.endsWith(".ts") && layerOf(path));
const order = Object.keys(LAYERS);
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

test("a layer imports another only where docs/contracts.md draws it", async () => {
  const [drawing] = /```mermaid\n[\s\S]*?```/.exec(await Bun.file(join(ROOT, "docs/contracts.md")).text())!;
  // a feature's PostgreSQL half is drawn with the rest of it, the store on PostgreSQL with the core, and the move to it by itself
  const partOf = (path: string) => {
    const folder = /^src\/([\w-]+)\//.exec(path)?.[1];
    if (!folder || folder === "to-postgres") return folder;
    return folder === "postgres" ? "core" : LAYER_OF.get(folder);
  };
  const drawn = [...drawing.matchAll(/^ *([\w-]+) --> ([\w-]+)$/gm)].flatMap(([, from, to]) =>
    to === "core" ? [] : [`${from} --> ${to}`],
  );
  const imported = new Set<string>();
  for (const path of code)
    for (const asked of await importsOf(path)) {
      const [from, to] = [partOf(path), partOf(asked)];
      if (from && to && from !== to && to !== "core") imported.add(`${from} --> ${to}`);
    }
  expect([...imported].sort()).toEqual(drawn.sort());
});

test("each folder of src/ is one feature, or what they stand on, and has no folder inside", () => {
  const deeper = layered().filter((path) => /^src\/[^/]+\/[^/]+\//.test(path));
  expect(deeper).toEqual([]);
});

test("each file of src/ opens by saying what it is", async () => {
  const unsaid: string[] = [];
  for (const path of code.filter((path) => path.startsWith("src/")))
    if (!(await Bun.file(join(ROOT, path)).text()).startsWith("// ")) unsaid.push(path);
  expect(unsaid).toEqual([]);
});
