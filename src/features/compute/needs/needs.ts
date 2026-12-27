// What an assembly needs of each member's compute, said in a file of its own: `<name>.needs.json`, kept and made live
// by its name as the assembly's other code is. It says the cells a member is to have (`src/features/compute/compute.sql`), those under
// `sources/` sources (`src/features/compute/sources/sources.ts`); and the credentials (`src/features/compute/sources/credentials/credentials.ts`), by where each goes, never a value,
// which is the member's own.
//
//   { "cells": { "harbour/max_wind": { "json": 18, "shared": ["*"] },
//                "harbour/wind": { "formula": "{./weather}?.current?.wind_speed_10m" },
//                "sources/harbour-weather": { "json": { "kind": "fetch", "url": "https://…", "every": 600000,
//                                                       "into": "~/harbour/weather" },
//                                             "example": { "current": { "wind_speed_10m": 12 } } } },
//     "credentials": { "openweather": { "host": "api.openweathermap.org", "query": "appid" } } }
//
// Its trial holds each to what the member's own write of it is held to (`needed`), to what the other live assemblies need by
// the same name, as a member's cells are named once for every app (`clash`), and works out its formulas (`workedOut`).
import { Database } from "bun:sqlite";

import { MAX_VALUE, resolve } from "../cells/cells.ts";
import { absolute, settle } from "../cells/recalculate.ts";
import { check, type Json, refs } from "../cells/shinko/formula.ts";
import { computeTables } from "../compute.ts";
import { placed } from "../sources/credentials/credential-entry.ts";
import { CELL, isObject, MAX_SOURCES, PATH, sourceOf } from "../sources/source-entry.ts";

/** A cell an assembly needs: its value or formula, its type, who it is shared with, whether a member may do without it;
 * and, for a source, an example of what it brings, for a Preview, which runs none, to show. */
type CellNeed = {
  json?: Json;
  formula?: string;
  type?: string;
  shared?: string[];
  optional?: boolean;
  example?: Json;
};
/** A credential an assembly needs: where it goes, and whether it is posted with, which each member is asked to let it. */
type CredentialNeed = { host: string; header?: string; query?: string; posts?: boolean; optional?: boolean };
export type Needs = { cells: Record<string, CellNeed>; credentials: Record<string, CredentialNeed> };

/** The needs a file says, each held to what the member's own write of it is held to; or, thrown, why not. */
export function needed(text: string): Needs {
  let said: Json;
  try {
    said = JSON.parse(text) as Json;
  } catch (e) {
    throw new Error(`it isn't JSON: ${(e as Error).message}`, { cause: e });
  }
  const { cells = {}, credentials = {}, ...more } = isObject(said) ? said : { said };
  if (Object.keys(more).length || !isObject(cells) || !isObject(credentials))
    throw new Error('needs are { "cells": { … }, "credentials": { … } }');
  /** Each held by `held`, and why one can't be said by its name. */
  const each = <Need>(all: Record<string, Json>, held: (name: string, need: Json) => Need) =>
    Object.fromEntries(
      Object.entries(all).map(([name, need]) => {
        try {
          return [name, held(name, need)];
        } catch (e) {
          throw new Error(`${name}: ${(e as Error).message}`, { cause: e });
        }
      }),
    );
  const theirs = each(credentials, credentialNeed);
  return { cells: each(cells, (name, need) => cellNeed(name, need, theirs)), credentials: theirs };
}

const isFlag = (v: Json) => v === undefined || typeof v === "boolean";

/** A credential a file says is needed, or, thrown, why it can't be. */
function credentialNeed(name: string, need: Json) {
  if (!isObject(need)) throw new Error("a credential is { host, header or query }");
  const { optional, value, posts, ...where } = need;
  if (value !== undefined) throw new Error("a credential's value is each member's own, given at their page");
  if (Object.keys(where).some((k) => !["host", "header", "query"].includes(k)))
    throw new Error("a credential is { host, header or query, posts?, optional? }");
  if (!isFlag(posts)) throw new Error("posts is true or false: whether it is to post");
  if (!isFlag(optional)) throw new Error("optional is true or false");
  placed(name, where);
  return need as CredentialNeed;
}

/** A cell a file says is needed, or, thrown, why it can't be: `credentials` are those the file needs. */
function cellNeed(name: string, need: Json, credentials: Needs["credentials"]) {
  if (!CELL.test(name)) throw new Error(`a name is ${PATH}`);
  if (name.startsWith("credentials/"))
    throw new Error("a cell isn't named under credentials/: a credential is said under credentials");
  const { json, formula, type, shared, optional, example, ...more } = isObject(need) ? need : { need };
  if (Object.keys(more).length) throw new Error("a cell is { json or formula, type?, shared?, optional? }");
  if ((json === undefined) === (formula === undefined)) throw new Error("a cell is a value (json) or a formula");
  if (formula !== undefined) {
    if (typeof formula !== "string") throw new Error("formula is words, as {~/guests} * 2");
    try {
      // as compute checks a member's: {~/…} is theirs, whoever they are
      check(absolute(formula, 1));
    } catch (e) {
      throw new Error(`its formula: ${(e as Error).message}`, { cause: e });
    }
  }
  for (const value of [json, example])
    if (value !== undefined && Buffer.byteLength(JSON.stringify(value)) > MAX_VALUE)
      throw new Error("a value is at most 5 MiB, as JSON");
  if (example !== undefined && !name.startsWith("sources/"))
    throw new Error("an example is a source's: what it brings, for Preview to show");
  if (type !== undefined && (typeof type !== "string" || !type)) throw new Error("type is a media type, as text/plain");
  // a member's number is a store's own: an assembly shares with everyone, or with no one
  if (shared !== undefined && !(Array.isArray(shared) && shared.every((s) => s === "*") && shared.length < 2))
    throw new Error('shared is ["*"], everyone, or left out: a member is numbered by the store they are in');
  if (!isFlag(optional)) throw new Error("optional is true or false");
  if (name.startsWith("sources/")) {
    // one below sources/<id> is a cell, which no source runs
    if (name.split("/").length !== 2) throw new Error("a source is sources/<id>: its id is one word");
    if (formula !== undefined) throw new Error("a source is a value, as { kind, …, into }");
    const source = sourceOf(json);
    if (typeof source === "string") throw new Error(source);
    if ((source.kind === "fetch" || source.kind === "post") && source.credential !== undefined) {
      const does = `it ${source.kind === "post" ? "posts" : "fetches"} with ${source.credential}`;
      const credential = credentials[source.credential];
      if (!credential) throw new Error(`${does}, which isn't needed: say it under credentials`);
      // as a credential is sent: to its host alone, over https
      const at = new URL(source.url);
      if (at.protocol !== "https:" || at.hostname !== credential.host)
        throw new Error(`${does}, which goes only to https://${credential.host}`);
      if (source.kind === "post" && !credential.posts)
        throw new Error(`${does}: say so there, "posts": true, for each member to let it`);
    }
  }
  return need as CellNeed;
}

/** What a need is, for one of the same name to be the same: a formula, a source's entry, or where a credential goes. A
 * value is each member's to change, so what one begins as isn't. */
const what = (name: string, { formula, json }: CellNeed) => formula ?? (name.startsWith("sources/") ? json : "a value");

/** The first need of `needs` that `others` need by the same name to be something else, if any does, in words. */
export function clash(needs: Needs, others: Needs): string | undefined {
  const cell = Object.keys(needs.cells).find(
    (n) => others.cells[n] && !Bun.deepEquals(what(n, needs.cells[n]!), what(n, others.cells[n])),
  );
  const place = ({ host, header, query }: CredentialNeed) => [host, header?.toLowerCase(), query];
  return (
    cell ??
    Object.keys(needs.credentials).find(
      (n) => others.credentials[n] && !Bun.deepEquals(place(needs.credentials[n]!), place(others.credentials[n])),
    )
  );
}

/** Why the sources that `needs` says can't all run for a member who sets up all of `every` file's: one of its own feeds a cell
 * that another feeds, or, with those a member may not do without, there are more than run. */
function tooMany(needs: Needs, every: (Needs | undefined)[]): string | undefined {
  const sources = every.flatMap((it) =>
    Object.entries(it?.cells ?? {}).filter(([name]) => name.startsWith("sources/")),
  );
  const fed = new Map<string, string>();
  for (const [name, { json }] of sources) {
    const { into } = json as { into: string };
    const by = fed.get(into);
    if (by && by !== name && needs.cells[name]) return `${name}: ${into} is fed by another source, ${by}`;
    fed.set(into, name);
  }
  const must = new Set(sources.flatMap(([name, { optional }]) => (optional ? [] : name)));
  if (must.size > MAX_SOURCES && Object.keys(needs.cells).some((name) => must.has(name)))
    return `at most ${MAX_SOURCES} sources run for a member, and with this they need ${must.size}`;
}

/** Hold each needs file of an assembly's (`drafts`) to what a member's own write is held to, to what the others that stay live
 * beside it (`live`) need by the same names, and to what a member's sources may be with theirs; thrown, why not, by its file. */
export function heldNeeds(drafts: { name: string; code: string }[], live: { name: string; code: string }[]) {
  const beside = live.map(({ name, code }) => {
    try {
      return { name, needs: needed(code) };
    } catch {
      return { name, needs: undefined }; // live since before it was held to this: it is no reason to refuse another
    }
  });
  for (const { name, code } of drafts)
    try {
      const needs = needed(code);
      for (const other of beside) {
        const both = other.needs && clash(needs, other.needs);
        if (both)
          throw new Error(
            `${both}: ${other.name} needs it to be something else, and a member's cells are named once for every app: name yours otherwise`,
          );
      }
      const why = tooMany(needs, [...beside.map((it) => it.needs), needs]);
      if (why) throw new Error(why);
      beside.push({ name, needs });
    } catch (e) {
      throw new Error(`${name}: ${(e as Error).message}`, { cause: e });
    }
}

/** The cells the needs files of some code say, each as Needs sets it up, by the first file to say it (`src/features/compute/needs/needs.sql`), with
 * every file that does. */
function cellsIn(code: Map<string, string>) {
  const cells = new Map<string, CellNeed & { files: string[] }>();
  for (const [file, text] of [...code].sort(([a], [b]) => (a < b ? -1 : 1)))
    if (file.endsWith(".needs.json"))
      try {
        for (const [name, need] of Object.entries(needed(text).cells)) {
          const first = cells.get(name);
          first?.files.push(file);
          if (!first) cells.set(name, { ...need, files: [file] });
          else if (first.example === undefined) first.example = need.example;
        }
      } catch {
        // live since before it was held to this (`heldNeeds`): it has nothing to work out
      }
  return cells;
}

/** What the formulas in the needs files of some code come to, for a member who has set all of them up and whose sources
 * have each brought their `example`: worked out by compute itself, in a store of its own in memory. Those that can't be
 * are `fails`, each with the files that say it, one that fails for reading another after it; and what they read that
 * nothing says the value of is `unsaid`: a source with no example, or a cell no file has. What reads that isn't said to
 * fail. */
export function workedOut(code: Map<string, string>) {
  const cells = cellsIn(code);
  const formulas = [...cells].flatMap(([name, { formula, files }]) =>
    formula === undefined ? [] : { name, formula, files },
  );
  const fails: { files: string[]; why: string }[] = [];
  const unsaid: { files: string[]; what: string }[] = [];
  if (!formulas.length) return { fails, unsaid };

  using db = new Database(":memory:");
  computeTables(db);
  // no member's number, so a cell read by a member's number is another's, whom nothing here says anything of
  const ME = Number.MAX_SAFE_INTEGER;
  const put = (path: string, value: Json, formula?: string) =>
    db.run(
      `insert into catboat_cell (member, path, value, formula) values (?, ?, ?, ?)
       on conflict (member, path) do update set value = excluded.value, formula = excluded.formula`,
      [ME, path, value === undefined ? null : JSON.stringify(value), formula ?? null],
    );
  // each cell there is, and the source that feeds it, where nothing says what that brings
  const fed = new Map<string, string | undefined>();
  for (const [name, { json, formula }] of cells) {
    put(name, json, formula);
    fed.set(name, undefined);
  }
  for (const [name, { json, example }] of cells) {
    if (!name.startsWith("sources/")) continue;
    const into = (json as { into: string }).into.slice(2);
    if (example !== undefined) put(into, example);
    if (!fed.has(into)) fed.set(into, example === undefined ? `${name} (give it an \`example\`)` : undefined);
  }
  db.run(`insert or ignore into catboat_cell_dirty (member, path) select member, path from catboat_cell`);
  settle(db, true);

  /** The cells a path reads, as a formula does: the one there, or those below it, or else the nearest above it. */
  const read = (path: string) => {
    if (fed.has(path)) return [path];
    const below = [...fed.keys()].filter((p) => p.startsWith(`${path}/`));
    const above = [...fed.keys()].filter((p) => path.startsWith(`${p}/`));
    return below.length ? below : above.toSorted((a, b) => b.length - a.length).slice(0, 1);
  };
  /** The cells each formula reads, and what it reads that is no cell here. */
  const reads = new Map(
    formulas.map(({ name, formula }) => {
      const has = { cells: [] as string[], none: [] as string[] };
      for (const { ref } of refs(formula, true)) {
        const to = resolve(ME, name, ref);
        if (!to) continue;
        const there = to.member === ME || to.member === "*" ? read(to.path) : [];
        has.cells.push(...there);
        if (!there.length) has.none.push(to.member === ME ? `~/${to.path}` : ref);
      }
      return [name, has];
    }),
  );
  /** What a formula reads that nothing says the value of, itself or by what it reads. */
  const without = (name: string, seen = new Set<string>()): string[] => {
    const has = reads.get(name);
    if (!has || seen.has(name)) return [];
    seen.add(name);
    return [...has.none, ...has.cells.flatMap((path) => fed.get(path) ?? without(path, seen))];
  };
  const errors = new Map(
    db
      .query<{ path: string; error: string }, []>(`select path, error from catboat_cell where error is not null`)
      .all()
      .map(({ path, error }) => [path, error]),
  );
  const after: typeof fails = [];
  for (const { name, files } of formulas) {
    const missing = without(name);
    for (const what of missing) unsaid.push({ files, what });
    if (missing.length || !errors.has(name)) continue;
    const reader = reads.get(name)!.cells.some((path) => path !== name && errors.has(path));
    (reader ? after : fails).push({
      files,
      why: `${name}: its formula can't be worked out from the values and examples here: ${errors.get(name)}`,
    });
  }
  return { fails: [...fails, ...after], unsaid };
}

/** What a Preview sets up for the member looking at it, as they would in Needs, so the page is seen working: each required
 * cell and source its assembly's needs files (`code`) say, whichever other says it too, that is still unmet, by its key
 * in the member's `needs` doc (`things`). */
export function toSetUp(things: { key?: unknown; fields?: unknown }[], code: string[]) {
  const its = new Set<unknown>(
    code.flatMap((text) => Object.entries(needed(text).cells).flatMap(([k, n]) => (n.optional ? [] : [k]))),
  );
  return things.flatMap(({ key, fields }) => {
    const { met } = fields as Record<string, unknown>;
    return met || !its.has(key) ? [] : [key as string];
  });
}

/** On a copy of the store, whose sources aren't run: the example of what each live need's source brings put in the cell
 * it feeds, for each member who keeps that source as it is said, where that cell holds nothing yet; its `trouble` says it
 * is one, so all that is worked out from it says so too. */
export function examples(db: Database) {
  const shown = db
    .query<{ member: number; source: string; into: string; example: string; type: string }, []>(
      `select c.member, c.path source, substr(json_extract(n.value, '$.json.into'), 3) "into",
         json(n.value -> 'example') example, iif(json_type(n.value, '$.example') = 'text', 'text/plain', 'application/json') type
       from catboat_assembly_live l join catboat_assembly_code a on a.assembly = l.assembly and a.name = l.name,
         json_each(iif(json_valid(a.code), a.code, '{}'), '$.cells') n
       join catboat_cell c on c.path = n.key and c.value is json(n.value -> 'json')
       where l.name glob '*.needs.json' and n.value -> 'example' is not null`,
    )
    .all();
  for (const { member, source, into, example, type } of shown)
    db.run(
      `insert into catboat_cell (member, path, value, type, trouble, at)
       values (?1, ?2, ?3, ?4, ?5, strftime('%Y-%m-%dT%H:%M:%fZ'))
       on conflict (member, path) do update set value = ?3, type = coalesce(type, ?4), trouble = ?5, at = excluded.at
         where value is null and formula is null`,
      [member, into, example, type, `${source}: an example, as Preview runs no source`],
    );
}
