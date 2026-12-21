// What an assembly needs of each member's compute, said in a file of its own: `<name>.needs.json`, kept and made live
// by its name as the assembly's other code is. It says the cells a member is to have (`src/compute.sql`): each by its
// name, a value (`json`) or a `formula`, with a `type` and who it is `shared` with where it says them; a cell under
// `sources/` is a source (`src/sources.ts`). And the credentials (`src/credentials.ts`): each by its name, the host it
// goes to and its header or query parameter there, never a value, which is the member's own. A need may be `optional`.
//
//   { "cells": { "harbour/max_wind": { "json": 18, "shared": ["*"] },
//                "harbour/wind": { "formula": "{./weather}?.current?.wind_speed_10m" },
//                "sources/harbour-weather": { "json": { "kind": "fetch", "url": "https://…", "every": 600000,
//                                                       "into": "~/harbour/weather" } } },
//     "credentials": { "openweather": { "host": "api.openweathermap.org", "query": "appid" } } }
//
// A credential a source posts with says so (`"posts": true`): each member is asked to let it, as they give it.
//
// Each is held to what the member's own write of it is held to, so what an assembly needs can be set up as it says;
// its trial says the first that can't, by its name (`needed`); and the first that another live assembly needs by the same
// name to be something else, as a member's cells are named once for every app (`clash`).
import { absolute } from "./compute.ts";
import { placed } from "./credentials.ts";
import { check, type Json } from "./shinko/formula.ts";
import { MAX_SOURCES, sourceOf } from "./sources.ts";

/** A cell an assembly needs: its value or formula, and, where said, its type, who it is shared with, and whether a
 * member may do without it. */
export type CellNeed = { json?: Json; formula?: string; type?: string; shared?: string[]; optional?: boolean };
/** A credential an assembly needs: where it goes, never its value. */
export type CredentialNeed = { host: string; header?: string; query?: string; posts?: boolean; optional?: boolean };
export type Needs = { cells: Record<string, CellNeed>; credentials: Record<string, CredentialNeed> };

/** A name as a cell's is (`src/compute.sql`): a path of words, no ~, *, { or }, no space, and no part empty or a dot. */
const PATH = /^(?!(.*\/)?\.\.?(\/|$))[^\s~*{}/]+(\/[^\s~*{}/]+)*$/;
const MAX_VALUE = 1 << 20;

const isObject = (v: unknown): v is Record<string, unknown> => v !== null && typeof v === "object" && !Array.isArray(v);
/** Why a need can't be, said by its name. */
const no = (name: string, why: string) => new Error(`${name}: ${why}`);

/** The needs a file says, each held to what the member's own write of it is held to; or, thrown, why not. */
export function needed(text: string): Needs {
  let said: unknown;
  try {
    said = JSON.parse(text);
  } catch (e) {
    throw new Error(`it isn't JSON: ${(e as Error).message}`, { cause: e });
  }
  if (!isObject(said)) throw new Error('needs are { "cells": { … }, "credentials": { … } }');
  const { cells = {}, credentials = {}, ...more } = said;
  if (Object.keys(more).length || !isObject(cells) || !isObject(credentials))
    throw new Error('needs are { "cells": { … }, "credentials": { … } }');
  const needs: Needs = { cells: {}, credentials: {} };
  for (const [name, need] of Object.entries(credentials)) {
    if (!isObject(need)) throw no(name, "a credential is { host, header or query }");
    const { optional, value, posts, ...where } = need;
    if (value !== undefined) throw no(name, "a credential's value is each member's own, given at their page");
    if (Object.keys(where).some((k) => !["host", "header", "query"].includes(k)))
      throw no(name, "a credential is { host, header or query, posts?, optional? }");
    if (posts !== undefined && typeof posts !== "boolean")
      throw no(name, "posts is true or false: whether it is to post");
    if (optional !== undefined && typeof optional !== "boolean") throw no(name, "optional is true or false");
    try {
      placed(name, where);
    } catch (e) {
      throw no(name, (e as Error).message);
    }
    needs.credentials[name] = need as CredentialNeed;
  }
  const fed = new Set<string>();
  for (const [name, need] of Object.entries(cells)) {
    if (!PATH.test(name))
      throw no(
        name,
        "a name is a path of words, as price or cart/total: no ~, *, { or }, no space, and no part empty or a dot",
      );
    if (name.startsWith("credentials/"))
      throw no(name, "a cell isn't named under credentials/: a credential is said under credentials");
    if (!isObject(need)) throw no(name, "a cell is { json or formula, type?, shared?, optional? }");
    const { json, formula, type, shared, optional, ...rest } = need;
    if (Object.keys(rest).length) throw no(name, "a cell is { json or formula, type?, shared?, optional? }");
    if ((json === undefined) === (formula === undefined)) throw no(name, "a cell is a value (json) or a formula");
    if (formula !== undefined) {
      if (typeof formula !== "string") throw no(name, "formula is words, as {~/guests} * 2");
      try {
        // as compute checks a member's: {~/…} is theirs, whoever they are
        check(absolute(formula, 1));
      } catch (e) {
        throw no(name, `its formula: ${(e as Error).message}`);
      }
    }
    if (json !== undefined && new TextEncoder().encode(JSON.stringify(json)).length > MAX_VALUE)
      throw no(name, "a value is at most 1 MiB, as JSON");
    if (type !== undefined && (typeof type !== "string" || !type))
      throw no(name, "type is a media type, as text/plain");
    // a member's number is a store's own: an assembly shares with everyone, or with no one
    if (shared !== undefined && !(Array.isArray(shared) && shared.every((s) => s === "*") && shared.length < 2))
      throw no(name, 'shared is ["*"], everyone, or left out: a member is numbered by the store they are in');
    if (optional !== undefined && typeof optional !== "boolean") throw no(name, "optional is true or false");
    if (name.startsWith("sources/")) {
      // a source is one under sources/, by its id: one below that is a cell, which no source runs
      if (name.split("/").length !== 2) throw no(name, "a source is sources/<id>: its id is one word");
      if (formula !== undefined) throw no(name, "a source is a value, as { kind, …, into }");
      const source = sourceOf(json);
      if (typeof source === "string") throw no(name, source);
      if (fed.has(source.into)) throw no(name, `${source.into} is fed by another source`);
      fed.add(source.into);
      if (fed.size > MAX_SOURCES) throw no(name, `at most ${MAX_SOURCES} sources run`);
      if ((source.kind === "fetch" || source.kind === "post") && source.credential !== undefined) {
        const does = source.kind === "post" ? "posts" : "fetches";
        const credential = needs.credentials[source.credential];
        if (!credential)
          throw no(name, `it ${does} with ${source.credential}, which isn't needed: say it under credentials`);
        // as a credential is sent: to its host alone, over https
        const at = new URL(source.url);
        if (at.protocol !== "https:" || at.hostname !== credential.host)
          throw no(name, `it ${does} with ${source.credential}, which goes only to https://${credential.host}`);
        if (source.kind === "post" && !credential.posts)
          throw no(name, `it posts with ${source.credential}: say so there, "posts": true, for each member to let it`);
      }
    }
    needs.cells[name] = need;
  }
  return needs;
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
