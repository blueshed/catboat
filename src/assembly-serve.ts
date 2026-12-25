// What a server does with assemblies in the same words on either database (`catboat/assemblies`, `catboat/postgres`): what
// approves one, what is said between a page and its Preview, and the routes a page reads its modules by.
import type { BunRequest } from "bun";

import { FAILS } from "./assembly-trial.ts";
import { browserModules } from "./browser-modules.ts";
import { type Catboat, No, type Socket, unavailableResponse, type Write } from "./catboat.ts";

/** Whether a write approves an assembly: `approve` alone, given whole. Migrations are run with one that does, so one
 * that would approve by another way is refused. */
export function approves({ key, fields, patch }: Write) {
  if (patch?.some(({ op, path }) => op !== "test" && (path === "" || /^\/approve(\/|$)/.test(path))))
    throw new No("approve an assembly with fields: { approve: { draft, version } }");
  if (key == null || !fields || !("approve" in fields)) return false;
  if ("code" in fields || "says" in fields || "places" in fields)
    throw new No("an assembly is approved, or written again: not both at once");
  // the store reads a null as no field at all, and would answer that it was done
  if (fields.approve == null)
    throw new No('approve names the draft and app version you were shown: {"approve": {"draft": 1, "version": 0}}');
  return true;
}

/** How long a Preview is kept open, in minutes. */
export const PREVIEW_MINUTES = 24 * 60;

/** A Preview that has had its time: its page offers another. */
export class PreviewExpired extends No {
  constructor() {
    super("This preview ended. Preview again from live to open a fresh copy: what you did here goes.");
  }
}

/** What a page is told of its Preview, open when another assembly was approved. */
export const APPROVED_SINCE = "another assembly has been approved since: try it again";

const root = (doc: unknown) => (typeof doc === "string" ? doc.split("/")[0] : "");

/** Whether a Preview refuses a tool on a doc, to its page and to an agent joining it alike: assemblies stay out, and
 * members are read-only. */
export const previewRefuses = (tool: string, doc: unknown) =>
  root(doc) === "assemblies" || (root(doc) === "members" && tool !== "read_doc");

/** The draft a Preview is asked of, refused where there is none to try, or none yet. */
export function tryable<T extends { tested: string | null; fails: number | null }>(draft: T | null | undefined) {
  if (!draft) throw new No("that assembly isn't there to try: it is approved, or taken away");
  if (draft.tested == null) throw new No("it is being tested on a copy of the store: look again in a moment");
  if (draft.fails) throw new No(draft.tested.replace(FAILS, ""));
  return draft;
}

/** What a page trying an assembly says (`try`, its key), and how it is answered: a doc it opens or closes, or else a
 * write, with the mark its answer is to have. */
export function heard(ws: Socket, m: Record<string, unknown>) {
  const tell = (said: object) => void ws.send(JSON.stringify({ try: m.try, ...said }));
  const open = typeof m.open === "string" ? m.open : undefined;
  const close = typeof m.close === "string" ? m.close : undefined;
  const mark = typeof m.mark === "number" ? m.mark : undefined;
  const doc = open ?? close ?? m.doc;
  const opened = () => {
    if (open !== undefined) tell({ doc: open, opened: 1 });
  };
  return {
    open,
    close,
    tell,
    opened,
    /** Whether the Preview has this to do: it has no assemblies to open or close, and a write of them is refused. */
    allowed() {
      const writes = open === undefined && close === undefined;
      if (!previewRefuses(writes ? "write" : "read_doc", doc)) return true;
      if (writes) throw new No("an assembly is tried without writing who's in, or the assemblies");
      return false;
    },
    done() {
      if (mark !== undefined) tell({ doc, done: mark });
    },
    refused(e: unknown) {
      tell({ doc, no: (e as Error).message, mark, ...(e instanceof PreviewExpired && { expired: 1 }) });
      opened();
    },
  };
}

type Maybe<T> = T | Promise<T>;

/** A web component's name, as its address says it. */
const JS_NAME = /^[a-z][a-z0-9.-]*\.js$/;
/** The app's version, as a web component's address says it: its number, and when it was approved (`src/code.ts`). */
const VERSION = /^\d+(-\d+)?$/;

/** A file approved by a name (`$1`), as the app's version `$2` had it; or, where that version had none, as the first after
 * it to have one did, so what a page left open on it adds later never changes. None of a version there hasn't been. */
export const CODE_AT = `
  select c.code from catboat_assembly_code c join catboat_assembly a on a.id = c.assembly
  where c.name = $1 and c.code <> '' and a.version is not null
    and $2 <= (select max(version) from catboat_assembly)
    and a.version >= (
      select coalesce(max(b.version), 0) from catboat_assembly_code d join catboat_assembly b on b.id = d.assembly
      where d.name = $1 and b.version <= $2)
  order by a.version limit 1`;

const FOREVER = "private, max-age=31536000, immutable";
const missing = () => new Response("not found", { status: 404 });
const closed = () => new Response("That link opens nothing.", { status: 401 });

const script = (code: string, cache: string, more: Record<string, string> = {}) =>
  new Response(code, {
    headers: {
      "content-type": "text/javascript; charset=utf-8",
      "cache-control": cache,
      "x-content-type-options": "nosniff",
      ...more,
    },
  });
/** A frame of no origin reads these. */
const ANY_ORIGIN = { "access-control-allow-origin": "*" };

/** The routes a page reads its modules by: catboat's own; the app's, by its version, for whoever its link lets in, or by a
 * pass in the address for a page a guest opened (a module's imports keep the address, and not `?link=`); and a Preview's,
 * by that Preview's pass alone. */
export function moduleRoutes(
  s: Catboat,
  {
    holds,
    live,
    tried,
  }: {
    /** Whether a pass a page was given for its code opens it still. */
    holds: (pass: string) => Maybe<boolean>;
    /** A file, by `CODE_AT`. */
    live: (name: string, version: number) => Maybe<string | undefined>;
    /** A reader of the files live in the Preview a pass opens; none, where it opens none. */
    tried: (pass: string) => Maybe<((name: string) => Maybe<string | undefined>) | undefined>;
  },
) {
  const at = async ({ version, name }: { version: string; name: string }) => {
    if (!JS_NAME.test(name) || !VERSION.test(version)) return missing();
    const code = await live(name, Number.parseInt(version, 10));
    return code ? script(code, FOREVER) : missing();
  };
  return {
    // a chunk's name is its content's, so it is kept; an entry's stays the same, so it is asked for again
    "/_catboat/:name": async (req: BunRequest<"/_catboat/:name">) => {
      const mod = (await browserModules()).get(req.params.name);
      if (!mod) return missing();
      const headers = { etag: mod.etag, ...ANY_ORIGIN };
      if (mod.chunk) return script(mod.code, "public, max-age=31536000, immutable", headers);
      const cache = "public, no-cache";
      return req.headers.get("if-none-match") === mod.etag
        ? new Response(null, { status: 304, headers: { "cache-control": cache, ...headers } })
        : script(mod.code, cache, headers);
    },
    "/code/v/:version/:name": async (req: BunRequest<"/code/v/:version/:name">) => {
      if (s.unavailable()) return unavailableResponse();
      return (await s.whoOfAsync(req)) == null ? closed() : at(req.params);
    },
    "/code/p/:pass/v/:version/:name": async (req: BunRequest<"/code/p/:pass/v/:version/:name">) => {
      if (s.unavailable()) return unavailableResponse();
      return (await holds(req.params.pass)) ? at(req.params) : closed();
    },
    "/code/try/:pass/:name": async (req: BunRequest<"/code/try/:pass/:name">) => {
      if (s.unavailable()) return unavailableResponse();
      const { pass, name } = req.params;
      const read = await tried(pass);
      if (!read) return closed();
      const code = JS_NAME.test(name) && (await read(name));
      return code ? script(code, "no-store", ANY_ORIGIN) : missing();
    },
  };
}
