// What is wrong with an assembly's files, its scripts and its needs, before its SQL is tried. Nothing in them is run. They are
// checked with the files already live, as they will be on the page together, and a fault that was live before isn't held
// against the assembly.
import { checkNeeds } from "../../features/compute/needs/check-needs.ts";
import { tryFormulas } from "../../features/compute/needs/try-formulas.ts";
import { BROWSER_SOURCES, PUBLIC_MODULES, sourceOf } from "../browser/browser-modules.ts";
import { COMPUTE_MODULES } from "../browser/public-modules.ts";

/** The files that are live, by name, and those that would be with the assembly. */
export type Files = { live: Map<string, string>; next: Map<string, string>; compute: boolean };

const LIBRARY = new Set(PUBLIC_MODULES.map((module) => `catboat/${module}`));
const COMPUTE_LIBRARY = new Set(COMPUTE_MODULES.map((module) => `catboat/${module}`));
/** An import of a script beside this one. */
const BESIDE = /^\.\/([a-z0-9.-]+\.js)$/;

/** Reads a script without running any of it. With macros on, an import `with { type: "macro" }` would be run as it is read.
 * Bun's types don't have the `false` that turns them off. */
export const scriptReader = new Bun.Transpiler({ loader: "js", macro: false as never });

/** Answers the first fault that the assembly brings, if it has one; and else, in words, which cells its formulas read that
 * have no value here, so that they couldn't be worked out. */
export async function checkFiles({ live, next, compute }: Files): Promise<{ fault?: string; untried: string }> {
  const isNew = (name: string) => live.get(name) !== next.get(name);
  const needs = [...next].filter(([name]) => name.endsWith(".needs.json")).map(([name, code]) => ({ name, code }));
  try {
    checkNeeds(
      needs.filter(({ name }) => isNew(name)),
      needs.filter(({ name }) => !isNew(name)),
    );
  } catch (e) {
    return { fault: (e as Error).message, untried: "" };
  }

  const faultsBefore = new Set([
    ...(await scriptFaults(live, compute)),
    ...tryFormulas(live).failed.map(({ why }) => why),
  ]);
  const inScripts = (await scriptFaults(next, compute)).find((fault) => !faultsBefore.has(fault));
  const formulas = tryFormulas(next);
  const inFormulas = formulas.failed.find(({ files, why }) => files.some(isNew) || !faultsBefore.has(why));
  const unknown = new Set(formulas.unknown.flatMap(({ files, what }) => (files.some(isNew) ? what : [])));
  return {
    fault: inScripts ?? (inFormulas && `${inFormulas.files.find(isNew) ?? inFormulas.files[0]}: ${inFormulas.why}`),
    untried: unknown.size
      ? `What reads these wasn't worked out, as nothing here says what they hold: ${[...unknown].join(", ")}.`
      : "",
  };
}

/** What is wrong with the scripts among some files, in words: one that can't be read; one that imports what it may not, or what
 * isn't there; some that import one another in a circle; and an import of a name that isn't exported. */
export async function scriptFaults(files: Map<string, string>, compute: boolean) {
  const faults: string[] = [];
  const scripts = [...files].filter(([name]) => name.endsWith(".js")).sort(([a], [b]) => (a < b ? -1 : 1));
  /** The scripts beside it that each one imports. */
  const imports = new Map<string, string[]>();
  /** The scripts with nothing wrong in them alone. */
  const sound = new Map<string, string>();
  for (const [name, code] of scripts) {
    const read = readImports(name, code, compute);
    faults.push(...read.faults);
    if (read.beside) imports.set(name, read.beside);
    if (!read.faults.length) sound.set(name, code);
  }

  /** The scripts that import one that isn't there. */
  const incomplete = new Set<string>();
  for (const [name, beside] of imports)
    for (const other of beside)
      if (!files.has(other)) {
        faults.push(`${name} imports from ${other}, and there is no such web component`);
        incomplete.add(name);
      }
  const circles = findCircles(imports);
  for (const circle of circles)
    faults.push(`${[...circle, circle[0]].join(" imports from ")}, in a circle: none of them would run`);

  // the others are put together with what they import. One that imports a script with a fault would only say it again
  const inCircle = new Set(circles.flat());
  const isWhole = (name: string) => sound.has(name) && !incomplete.has(name);
  const entries = [...sound.keys()].filter(
    (name) => isWhole(name) && !inCircle.has(name) && imports.get(name)!.every(isWhole),
  );
  return [...faults, ...(await missingExports(entries, sound))];
}

/** The scripts beside it that a script imports, and what is wrong with what it imports. A script that can't be read has only
 * a fault. */
function readImports(name: string, code: string, compute: boolean): { beside?: string[]; faults: string[] } {
  let paths: string[];
  try {
    paths = scriptReader.scan(code).imports.map(({ path }) => path);
  } catch (e) {
    return { faults: [`${name} doesn’t read as a script: ${(e as Error).message}`] };
  }
  const faults = paths.flatMap((path) => {
    if (COMPUTE_LIBRARY.has(path) && !compute)
      return `${name} imports ${path}, which shows a member's compute, and there is none here`;
    if (LIBRARY.has(path) || BESIDE.test(path)) return [];
    return `${name} doesn’t read as a script: a web component imports from catboat/… or from a script beside it, as ./fields.js: not ${path}`;
  });
  return { beside: [...new Set(paths.flatMap((path) => BESIDE.exec(path)?.[1] ?? []))], faults };
}

/** Each circle of scripts that import one another, as a list of their names. Each is found once, from the first of its names
 * in the alphabet. */
function findCircles(imports: Map<string, string[]>) {
  const circles: string[][] = [];
  for (const start of imports.keys()) {
    const follow = (path: string[]) => {
      for (const next of imports.get(path.at(-1)!)!)
        if (next === start) circles.push(path);
        else if (next > start && imports.has(next) && !path.includes(next)) follow([...path, next]);
    };
    follow([start]);
  }
  return circles;
}

/** What Bun finds wrong as it puts scripts together with all that they import: a name that isn't exported. Catboat's modules
 * are put in a folder `/_cb`, which is taken out of what Bun says. */
async function missingExports(entries: string[], scripts: Map<string, string>) {
  if (!entries.length) return [];
  const files: Record<string, string> = {};
  for (const [name, code] of Object.entries(BROWSER_SOURCES)) files[`/_cb${name}`] = code;
  for (const [name, code] of scripts) files[`/${name}`] = code;
  const { logs } = await Bun.build({
    entrypoints: entries.map((name) => `/${name}`),
    files,
    target: "browser",
    format: "esm",
    plugins: [
      {
        name: "catboat-modules",
        setup: (build) =>
          void build.onResolve({ filter: /^catboat\// }, ({ path }) => ({
            path: `/_cb${sourceOf(path.slice("catboat/".length))}`,
          })),
      },
    ],
    throw: false,
  });
  return logs.flatMap(({ level, message, position }) => {
    if (level !== "error") return [];
    const words = message
      .replaceAll(/["'](?:\.\.\/)*_cb\/(?:[^"']+\/)?([^"'/]+)\.ts["']/g, '"catboat/$1"')
      .replaceAll(/["'](?:\.\.\/)+/g, '"');
    return position?.file ? `${position.file.replace(/^.*\//, "")}: ${words}` : words;
  });
}
