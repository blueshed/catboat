// What an app needs of each member's compute, read from a file among an assembly's code: `<name>.needs.json`. It names the
// cells a member is to have, those under `sources/` being sources, and their credentials: where each goes, and never its
// value, which each member gives.
//
//   { "cells": { "harbour/max_wind": { "json": 18, "shared": ["*"] },
//                "harbour/wind": { "formula": "{./weather}?.current?.wind_speed_10m" },
//                "sources/harbour-weather": { "json": { "kind": "fetch", "url": "https://…", "every": 600000,
//                                                       "into": "~/harbour/weather" },
//                                             "example": { "current": { "wind_speed_10m": 12 } } } },
//     "credentials": { "openweather": { "host": "api.openweathermap.org", "query": "appid" } } }
//
// `needs.sql` shows each member the needs of the live assemblies, and sets one up as they ask. Before that:
//
//   needs.ts         reads a file, held to what a member's own write of each thing is, and holds an assembly's files to those
//                    of the others that are live
//   try-formulas.ts  works its formulas out, and sets its needs up for whoever looks at a Preview
import { CELL_NAME, CELL_NAME_WORDS, MAX_VALUE } from "../cells/cells.ts";
import { check, type Json } from "../cells/formula.ts";
import { absolute } from "../cells/recalculate.ts";
import { credentialPlace, isObject, MAX_SOURCES, sourceOf } from "../cells/source-entry.ts";

/** A cell that is needed: its value or its formula, its type, who it is shared with, and whether a member may do without it.
 * A source also gives an example of what it brings, for a Preview to show, as that runs no source. */
export type CellNeed = {
  json?: Json;
  formula?: string;
  type?: string;
  shared?: string[];
  optional?: boolean;
  example?: Json;
};
/** A credential that is needed: where it goes, and whether each member is asked to let it post. */
type CredentialNeed = { host: string; header?: string; query?: string; posts?: boolean; optional?: boolean };
export type Needs = { cells: Record<string, CellNeed>; credentials: Record<string, CredentialNeed> };

export const isUnderSources = (name: string) => name.startsWith("sources/");

/** The cell that a needed source feeds. */
export const fedBySource = ({ json }: CellNeed) => (json as { into: string }).into;

/** Read a needs file, or throw why it can't be: each need by its name. */
export function readNeeds(text: string): Needs {
  let file: Json;
  try {
    file = JSON.parse(text) as Json;
  } catch (e) {
    throw new Error(`it isn't JSON: ${(e as Error).message}`, { cause: e });
  }
  const { cells = {}, credentials = {}, ...more } = isObject(file) ? file : { file };
  if (Object.keys(more).length || !isObject(cells) || !isObject(credentials))
    throw new Error('needs are { "cells": { … }, "credentials": { … } }');
  const needed = readEach(credentials, readCredentialNeed);
  return { cells: readEach(cells, (name, need) => readCellNeed(name, need, needed)), credentials: needed };
}

/** Read each need, saying its name where it can't be. */
const readEach = <Need>(needs: Record<string, Json>, read: (name: string, need: Json) => Need) =>
  Object.fromEntries(
    Object.entries(needs).map(([name, need]) => {
      try {
        return [name, read(name, need)];
      } catch (e) {
        throw new Error(`${name}: ${(e as Error).message}`, { cause: e });
      }
    }),
  );

const isOptionalFlag = (value: Json) => value === undefined || typeof value === "boolean";

function readCredentialNeed(name: string, need: Json) {
  if (!isObject(need)) throw new Error("a credential is { host, header or query }");
  const { optional, value, posts, ...where } = need;
  if (value !== undefined) throw new Error("a credential's value is each member's own, given at their page");
  if (Object.keys(where).some((key) => !["host", "header", "query"].includes(key)))
    throw new Error("a credential is { host, header or query, posts?, optional? }");
  if (!isOptionalFlag(posts)) throw new Error("posts is true or false: whether it is to post");
  if (!isOptionalFlag(optional)) throw new Error("optional is true or false");
  credentialPlace(name, where);
  return need as CredentialNeed;
}

/** Read a cell's need; `credentials` are those that the same file needs, which a source of its may name. */
function readCellNeed(name: string, need: Json, credentials: Needs["credentials"]) {
  if (!CELL_NAME.test(name)) throw new Error(`a name is ${CELL_NAME_WORDS}`);
  if (name.startsWith("credentials/"))
    throw new Error("a cell isn't named under credentials/: a credential is said under credentials");
  const { json, formula, type, shared, optional, example, ...more } = isObject(need) ? need : { need };
  if (Object.keys(more).length) throw new Error("a cell is { json or formula, type?, shared?, optional? }");
  if ((json === undefined) === (formula === undefined)) throw new Error("a cell is a value (json) or a formula");
  if (formula !== undefined) requireFormula(formula);
  for (const value of [json, example])
    if (value !== undefined && Buffer.byteLength(JSON.stringify(value)) > MAX_VALUE)
      throw new Error("a value is at most 5 MiB, as JSON");
  if (example !== undefined && !isUnderSources(name))
    throw new Error("an example is a source's: what it brings, for Preview to show");
  if (type !== undefined && (typeof type !== "string" || !type)) throw new Error("type is a media type, as text/plain");
  // members are numbered by the store they are in, so a file can name none of them
  if (shared !== undefined && !(Array.isArray(shared) && shared.length < 2 && shared.every((s) => s === "*")))
    throw new Error('shared is ["*"], everyone, or left out: a member is numbered by the store they are in');
  if (!isOptionalFlag(optional)) throw new Error("optional is true or false");
  if (isUnderSources(name)) requireSource(name, json, formula, credentials);
  return need as CellNeed;
}

function requireFormula(formula: Json) {
  if (typeof formula !== "string") throw new Error("formula is words, as {~/guests} * 2");
  try {
    // `{~/…}` is the member's own, so whose number stands for it makes no difference here
    check(absolute(formula, 1));
  } catch (e) {
    throw new Error(`its formula: ${(e as Error).message}`, { cause: e });
  }
}

function requireSource(name: string, json: Json, formula: Json, credentials: Needs["credentials"]) {
  if (name.split("/").length !== 2) throw new Error("a source is sources/<id>: its id is one word");
  if (formula !== undefined) throw new Error("a source is a value, as { kind, …, into }");
  const source = sourceOf(json);
  if (typeof source === "string") throw new Error(source);
  if ((source.kind !== "fetch" && source.kind !== "post") || source.credential === undefined) return;

  const isPost = source.kind === "post";
  const does = `it ${isPost ? "posts" : "fetches"} with ${source.credential}`;
  const credential = credentials[source.credential];
  if (!credential) throw new Error(`${does}, which isn't needed: say it under credentials`);
  // held to where the server would send the credential (`whyWithheld`)
  const { protocol, hostname } = new URL(source.url);
  if (protocol !== "https:" || hostname !== credential.host)
    throw new Error(`${does}, which goes only to https://${credential.host}`);
  if (isPost && !credential.posts) throw new Error(`${does}: say so there, "posts": true, for each member to let it`);
}

// Holds an assembly's needs files to those of the others that are live. A member has one set of cells for every app, so two
// files may need the same thing, but not different things by one name.

type NeedsFile = { name: string; code: string };

/** Refuse a draft's needs file (`drafts`) that can't be read; that needs something else by a name one of the `live` files
 * has; or that asks for sources which can't all run for one member. The error names the file. */
export function checkNeeds(drafts: NeedsFile[], live: NeedsFile[]) {
  const others = live.map(({ name, code }) => ({ name, needs: readIfValid(code) }));
  for (const { name, code } of drafts)
    try {
      const needs = readNeeds(code);
      for (const other of others) {
        const clash = other.needs && conflictingNeed(needs, other.needs);
        if (clash)
          throw new Error(
            `${clash}: ${other.name} needs it to be something else, and a member's cells are named once for every app: name yours otherwise`,
          );
      }
      const why = whySourcesCantRun(needs, [...others.map((other) => other.needs), needs]);
      if (why) throw new Error(why);
      others.push({ name, needs });
    } catch (e) {
      throw new Error(`${name}: ${(e as Error).message}`, { cause: e });
    }
}

/** A file that went live before these checks were made may not pass them: that is no reason to refuse another. */
function readIfValid(code: string) {
  try {
    return readNeeds(code);
  } catch {
    return undefined;
  }
}

/** The name of the first of `needs` that `others` need to be something else, if there is one. */
function conflictingNeed(needs: Needs, others: Needs): string | undefined {
  const cell = Object.keys(needs.cells).find((name) => {
    const other = others.cells[name];
    return other && !Bun.deepEquals(substance(name, needs.cells[name]!), substance(name, other));
  });
  return (
    cell ??
    Object.keys(needs.credentials).find((name) => {
      const other = others.credentials[name];
      return other && !Bun.deepEquals(place(needs.credentials[name]!), place(other));
    })
  );
}

/** What has to be the same for two files to need the same cell: its formula, or a source's entry. A plain value is each
 * member's to change, so two files may give it different first values. */
const substance = (name: string, { formula, json }: CellNeed) => formula ?? (isUnderSources(name) ? json : "a value");
const place = ({ host, header, query }: CredentialNeed) => [host, header?.toLowerCase(), query];

/** Why the sources that `needs` asks for can't run for a member who sets up all that `everyFile` needs: another source feeds
 * the same cell, or those that aren't optional come to more than a member may run. */
function whySourcesCantRun(needs: Needs, everyFile: (Needs | undefined)[]): string | undefined {
  const sources = everyFile.flatMap((file) =>
    Object.entries(file?.cells ?? {}).filter(([name]) => isUnderSources(name)),
  );
  const feeds = new Map<string, string>();
  for (const [name, need] of sources) {
    const into = fedBySource(need);
    const other = feeds.get(into);
    if (other && other !== name && needs.cells[name]) return `${name}: ${into} is fed by another source, ${other}`;
    feeds.set(into, name);
  }
  const required = new Set(sources.filter(([, { optional }]) => !optional).map(([name]) => name));
  if (required.size > MAX_SOURCES && Object.keys(needs.cells).some((name) => required.has(name)))
    return `at most ${MAX_SOURCES} sources run for a member, and with this they need ${required.size}`;
}
