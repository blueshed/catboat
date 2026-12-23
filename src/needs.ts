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
// What a source brings may be shown by an `example` beside its `json`: Preview runs no source, so its copy of the store
// puts that in the cell the source feeds, marked as one (`examples`), and the page is seen working before it is approved.
//
// Each is held to what the member's own write of it is held to, so what an assembly needs can be set up as it says;
// its trial says the first that can't, by its name (`needed`); and the first that another live assembly needs by the same
// name to be something else, as a member's cells are named once for every app (`clash`).
import type { Database } from "bun:sqlite";

import { absolute } from "./compute.ts";
import { MAX_VALUE, placed } from "./credentials.ts";
import { check, type Json } from "./shinko/formula.ts";
import { MAX_SOURCES, sourceOf } from "./sources.ts";

/** A cell an assembly needs: its value or formula, and, where said, its type, who it is shared with, whether a
 * member may do without it, and, for a source, an example of what it brings. */
export type CellNeed = {
  json?: Json;
  formula?: string;
  type?: string;
  shared?: string[];
  optional?: boolean;
  example?: Json;
};
/** A credential an assembly needs: where it goes, never its value. */
export type CredentialNeed = { host: string; header?: string; query?: string; posts?: boolean; optional?: boolean };
export type Needs = { cells: Record<string, CellNeed>; credentials: Record<string, CredentialNeed> };

/** A name as a cell's is (`src/compute.sql`): a path of words, no ~, *, { or }, no space, and no part empty or a dot. */
const PATH = /^(?!(.*\/)?\.\.?(\/|$))[^\s~*{}/]+(\/[^\s~*{}/]+)*$/;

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
    const { json, formula, type, shared, optional, example, ...rest } = need;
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
    for (const value of [json, example])
      if (value !== undefined && new TextEncoder().encode(JSON.stringify(value)).length > MAX_VALUE)
        throw no(name, "a value is at most 1 MiB, as JSON");
    if (example !== undefined && !name.startsWith("sources/"))
      throw no(name, "an example is a source's: what it brings, for Preview to show");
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

/** The needs of the files an assembly holds (`drafts`), each held to what a member's own write is held to, and to what the
 * others that stay live beside it (`live`) need by the same names; thrown, why not, by its file. */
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
      beside.push({ name, needs });
    } catch (e) {
      throw new Error(`${name}: ${(e as Error).message}`, { cause: e });
    }
}

/** What a Preview sets up for the member looking at it, as they would in Needs, so the page is seen working: each cell and
 * source its assembly's `files` need, unmet and not optional, by its key in their `needs` doc (`things`). */
export const toSetUp = (things: { key?: unknown; fields?: unknown }[], files: string[]) =>
  things.flatMap(({ key, fields }) => {
    const { what, file, met, optional } = fields as Record<string, unknown>;
    return what === "credential" || met || optional || !files.includes(file as string) ? [] : [key as string];
  });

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
