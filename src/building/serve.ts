// What a server does with assemblies in the same words on either database (`catboat/assemblies`, `catboat/postgres`): what
// approves one, what a page says of them on its socket, and the routes it reads its modules by.
import type { BunRequest } from "bun";

import { type Catboat } from "../runtime/loop.ts";
import { whileUp } from "../runtime/routes.ts";
import { type Socket } from "../runtime/who/auth.ts";
import { of, type Soon, type Step } from "../store/step.ts";
import { type Who } from "../store/store.ts";
import { No, type Write } from "../store/write.ts";
import { browserModules } from "./browser/browser-modules.ts";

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

/** A web component's name, as its address says it. */
const JS_NAME = /^[a-z][a-z0-9.-]*\.js$/;
/** What a page says of assemblies on its socket, on either database: what it does in its Preview (`try`, an assembly's key),
 * by `trial`; and that it opens the code, for which it is given a pass (`passOf`), as a guest's page has no cookie, and a
 * module's imports keep the address they are read from. Answers whether that was all it said. */
export function* heard(
  ws: Socket,
  m: Record<string, unknown>,
  me: Who,
  {
    trial,
    passOf,
  }: {
    trial: (ws: Socket, m: Record<string, unknown>, me: Who) => Soon<unknown>;
    passOf: (ws: Socket, me: Who) => Soon<string>;
  },
): Step<boolean> {
  if (m.try != null) {
    yield* of(trial(ws, m, me));
    return true;
  }
  if (m.open === "code") ws.send(JSON.stringify({ codePass: yield* of(passOf(ws, me)) }));
  return false;
}

/** The app's version, as a web component's address says it: its number, and when it was approved (`src/building/page/code.ts`). */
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
    holds: (pass: string) => Soon<boolean>;
    /** A file, by `CODE_AT`. */
    live: (name: string, version: number) => Soon<string | undefined>;
    /** A reader of the files live in the Preview a pass opens; none, where it opens none. */
    tried: (pass: string) => Soon<((name: string) => Soon<string | undefined>) | undefined>;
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
    "/code/v/:version/:name": whileUp(s, async (req: BunRequest<"/code/v/:version/:name">) =>
      (await s.whoOfAsync(req)) == null ? closed() : at(req.params),
    ),
    "/code/p/:pass/v/:version/:name": whileUp(s, async (req: BunRequest<"/code/p/:pass/v/:version/:name">) =>
      (await holds(req.params.pass)) ? at(req.params) : closed(),
    ),
    "/code/try/:pass/:name": whileUp(s, async (req: BunRequest<"/code/try/:pass/:name">) => {
      const { pass, name } = req.params;
      const read = await tried(pass);
      if (!read) return closed();
      const code = JS_NAME.test(name) && (await read(name));
      return code ? script(code, "no-store", ANY_ORIGIN) : missing();
    }),
  };
}
