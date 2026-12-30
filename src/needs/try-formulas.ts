// Works out the formulas in needs files before they go live, for a member who has set all of them up and whose sources have
// each brought their `example`.
import { Database } from "bun:sqlite";

import { cellFedBy, resolve } from "../cells/cells.ts";
import { type Json, refs } from "../cells/formula.ts";
import { settle } from "../cells/recalculate.ts";
import { computeTables } from "../compute/compute.ts";
import { type CellNeed, fedBySource, isUnderSources, readNeeds } from "./needs.ts";

/** The member that the formulas are worked out for. No store has a member of this number, so a formula that names a member by
 * number reads another's cell, of which nothing here is known. */
const MEMBER = Number.MAX_SAFE_INTEGER;

type NeededCell = CellNeed & { files: string[] };
/** A formula that fails: the files that need it, and why it does. */
type Failure = { files: string[]; why: string };
/** Something that a formula reads and that nothing here gives a value: a source with no example, or a cell that no file
 * needs. */
type Unknown = { files: string[]; what: string };

/** Work out every formula in the needs files among `code`, by compute itself, in a store in memory. `failed` are those that
 * can't be, those that fail only for what they read being last. A formula that reads something `unknown` isn't among them, as
 * nothing here can tell. */
export function tryFormulas(code: Map<string, string>): { failed: Failure[]; unknown: Unknown[] } {
  const cells = neededCells(code);
  const formulas = [...cells].filter(([, need]) => need.formula !== undefined);
  if (!formulas.length) return { failed: [], unknown: [] };

  const errors = workOut(cells);
  const paths = cellsAndUnknowns(cells);
  const reads = new Map(formulas.map(([name, { formula }]) => [name, readsOf(name, formula!, [...paths.keys()])]));
  /** What a formula reads that nothing here gives a value, itself or by way of the formulas it reads. */
  const unknownTo = (name: string, seen = new Set<string>()): string[] => {
    const own = reads.get(name);
    if (!own || seen.has(name)) return [];
    seen.add(name);
    return [...own.missing, ...own.cells.flatMap((path) => paths.get(path) ?? unknownTo(path, seen))];
  };

  const unknown: Unknown[] = [];
  const failed: Failure[] = [];
  const failedByReading: Failure[] = [];
  for (const [name, { files }] of formulas) {
    const missing = unknownTo(name);
    unknown.push(...missing.map((what) => ({ files, what })));
    if (missing.length || !errors.has(name)) continue;
    const readsFailure = reads.get(name)!.cells.some((path) => path !== name && errors.has(path));
    const why = `${name}: its formula can't be worked out from the values and examples here: ${errors.get(name)}`;
    (readsFailure ? failedByReading : failed).push({ files, why });
  }
  return { failed: [...failed, ...failedByReading], unknown };
}

/** Every cell that the needs files need, each as the first file by name gives it, as a member is given it too, with every
 * file that needs it. */
function neededCells(code: Map<string, string>) {
  const cells = new Map<string, NeededCell>();
  const files = [...code].filter(([file]) => file.endsWith(".needs.json")).sort(([a], [b]) => (a < b ? -1 : 1));
  for (const [file, text] of files) {
    for (const [name, need] of Object.entries(cellsIn(text))) {
      const first = cells.get(name);
      if (!first) cells.set(name, { ...need, files: [file] });
      else {
        first.files.push(file);
        first.example ??= need.example;
      }
    }
  }
  return cells;
}

/** A file that went live before its needs were checked may not be readable: it has nothing to work out. */
function cellsIn(text: string) {
  try {
    return readNeeds(text).cells;
  } catch {
    return {};
  }
}

/** Set every cell up in a store of its own, and work it all out; gives why each formula that fails does. */
function workOut(cells: Map<string, NeededCell>) {
  using db = new Database(":memory:");
  computeTables(db);
  const put = (path: string, value: Json, formula?: string) =>
    db.run(
      `insert into catboat_cell (member, path, value, formula) values (?, ?, ?, ?)
       on conflict (member, path) do update set value = excluded.value, formula = excluded.formula`,
      [MEMBER, path, value === undefined ? null : JSON.stringify(value), formula ?? null],
    );
  for (const [name, { json, formula }] of cells) put(name, json, formula);
  for (const [name, need] of cells)
    if (isUnderSources(name) && need.example !== undefined) put(cellFedBy(fedBySource(need)), need.example);
  db.run(`insert or ignore into catboat_cell_dirty (member, path) select member, path from catboat_cell`);
  settle(db, true);
  const failed = db
    .query<{ path: string; error: string }, []>(`select path, error from catboat_cell where error is not null`)
    .all();
  return new Map(failed.map(({ path, error }) => [path, error]));
}

/** Each cell that a member would have, those that sources feed among them. One that only a source with no example would fill
 * has that to say of it: its value isn't known here. */
function cellsAndUnknowns(cells: Map<string, NeededCell>) {
  const all = new Map<string, string | undefined>([...cells.keys()].map((name) => [name, undefined]));
  for (const [name, need] of cells) {
    if (!isUnderSources(name)) continue;
    const fed = cellFedBy(fedBySource(need));
    if (!all.has(fed)) all.set(fed, need.example === undefined ? `${name} (give it an \`example\`)` : undefined);
  }
  return all;
}

/** What a formula reads: the cells found here, and each reference that finds none. */
type Reads = { cells: string[]; missing: string[] };

function readsOf(name: string, formula: string, paths: string[]) {
  const reads: Reads = { cells: [], missing: [] };
  for (const { ref } of refs(formula, true)) {
    const target = resolve(MEMBER, name, ref);
    if (!target) continue;
    const isOwn = target.member === MEMBER;
    const found = isOwn || target.member === "*" ? cellsAt(target.path, paths) : [];
    reads.cells.push(...found);
    if (!found.length) reads.missing.push(isOwn ? `~/${target.path}` : ref);
  }
  return reads;
}

/** The cells that a path reads, as `lookup` finds them: the one there, or those below it, or else the nearest above. */
function cellsAt(path: string, paths: string[]) {
  if (paths.includes(path)) return [path];
  const below = paths.filter((one) => one.startsWith(`${path}/`));
  if (below.length) return below;
  const above = paths.filter((one) => path.startsWith(`${one}/`));
  return above.toSorted((a, b) => b.length - a.length).slice(0, 1);
}

// Sets needs up on a Preview's copy of the store, so that a page is seen working: the member's own, and what their sources
// would bring, as a Preview runs none.

/** What to set up for the member who looks at a Preview: the keys, in their `needs` doc (`things`), of all that these needs
 * files (`code`) require and the member hasn't set up. */
export function needsToSetUp(things: { key?: unknown; fields?: unknown }[], code: string[]) {
  const required = new Set<unknown>(
    code.flatMap((text) =>
      Object.entries(readNeeds(text).cells)
        .filter(([, { optional }]) => !optional)
        .map(([name]) => name),
    ),
  );
  return things
    .filter(({ key, fields }) => required.has(key) && !(fields as { met: unknown }).met)
    .map(({ key }) => key as string);
}

/** Put the example of what each source brings in the cell that it feeds, for each member who has the source as its needs
 * file gives it, where that cell holds nothing yet. The cell's `trouble` says it is an example, and so does all that is
 * worked out from it. */
export function placeExamples(db: Database) {
  const examples = db
    .query<{ member: number; source: string; into: string; example: string; type: string }, []>(
      `select c.member, c.path source, substr(json_extract(n.value, '$.json.into'), 3) "into",
         json(n.value -> 'example') example, iif(json_type(n.value, '$.example') = 'text', 'text/plain', 'application/json') type
       from catboat_assembly_live l join catboat_assembly_code a on a.assembly = l.assembly and a.name = l.name,
         json_each(iif(json_valid(a.code), a.code, '{}'), '$.cells') n
       join catboat_cell c on c.path = n.key and c.value is json(n.value -> 'json')
       where l.name glob '*.needs.json' and n.value -> 'example' is not null`,
    )
    .all();
  for (const { member, source, into, example, type } of examples)
    db.run(
      `insert into catboat_cell (member, path, value, type, trouble, at)
       values (?1, ?2, ?3, ?4, ?5, strftime('%Y-%m-%dT%H:%M:%fZ'))
       on conflict (member, path) do update set value = ?3, type = coalesce(type, ?4), trouble = ?5, at = excluded.at
         where value is null and formula is null`,
      [member, into, example, type, `${source}: an example, as Preview runs no source`],
    );
}
