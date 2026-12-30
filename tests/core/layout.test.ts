// How the code is laid out, held to: each feature is one folder, and a layer asks nothing of one that stands on it. `layers.ts` says what the layers are, and runs each without those above it.
import { expect, test } from "bun:test";
import { existsSync } from "node:fs";
import { dirname, join, relative } from "node:path";

import { BROWSER_SOURCES } from "../../src/browser/browser-modules.ts";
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

/** The part of docs/contracts.md's drawing that a file is in: a feature's PostgreSQL half with the rest of it, the store on PostgreSQL with
 * the core, and the move to it by itself. */
function partOf(path: string) {
  const folder = /^src\/([\w-]+)\//.exec(path)?.[1];
  if (!folder || folder === "to-postgres") return folder;
  return folder === "postgres" ? "core" : LAYER_OF.get(folder);
}

test("a layer imports another only where docs/contracts.md draws it", async () => {
  const [drawing] = /```mermaid\n[\s\S]*?```/.exec(await Bun.file(join(ROOT, "docs/contracts.md")).text())!;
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

test("what docs/contracts.md says of an arrow is so: how little of one part another has", async () => {
  /** What the files of one part import of another's, each once. */
  const taken = async (isFrom: (path: string) => boolean, isTo: (path: string) => boolean) => {
    const asked = await Promise.all(code.filter(isFrom).map(importsOf));
    return [...new Set(asked.flat().filter(isTo))].sort();
  };
  const isPart = (part: string) => (path: string) => partOf(path) === part;
  const isIn = (folder: string) => (path: string) => path.startsWith(`src/${folder}/`);
  // undo → trail, and not back
  expect(await taken(isIn("undo"), isIn("trail"))).toEqual(["src/trail/catboat-docs.ts", "src/trail/trail.ts"]);
  expect(await taken(isIn("trail"), isIn("undo"))).toEqual([]);
  // building → history: page modules alone
  const pageModules = new Set(Object.keys(BROWSER_SOURCES).map((path) => `src${path}`));
  const ofHistory = await taken(isPart("building"), isPart("history"));
  expect(ofHistory.filter((path) => !pageModules.has(path))).toEqual([]);
  // door → compute: one document, and no code
  expect(await taken(isPart("door"), isPart("compute"))).toEqual(["src/compute/compute.md"]);
  // building → door: types alone
  for (const path of code.filter(isPart("building")))
    expect(await Bun.file(join(ROOT, path)).text()).not.toMatch(/^import (?!type )[^;]*from "\.\.\/mcp\//m);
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
