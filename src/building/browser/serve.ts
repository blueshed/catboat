// What a server gives a browser for assemblies, on either database: it answers what a page asks of them on its socket, and
// serves the modules a page loads.
//
//   /_catboat/:name              catboat's own modules, for anyone
//   /code/v/:version/:name       the app's, at one of its versions, for a member
//   /code/p/:pass/v/:version/:name   the same, for a page that a guest opened
//   /code/try/:pass/:name        an assembly's, in a Preview
import type { BunRequest } from "bun";

import { type Catboat } from "../../runtime/loop.ts";
import { whileUp } from "../../runtime/routes.ts";
import { type Socket } from "../../runtime/who/auth.ts";
import { type Who } from "../../store/store.ts";
import { browserModules } from "./browser-modules.ts";

export type SocketHandlers = {
  /** Do what a page asks in its Preview. */
  inPreview: (ws: Socket, message: Record<string, unknown>, me: Who) => Promise<unknown>;
  /** The pass that a page reads the app's code by. */
  codePassFor: (ws: Socket, me: Who) => Promise<string>;
};

/** Answer what a page says of assemblies on its socket, and say whether there is nothing more in the message to answer. A
 * page that opens the code is given a pass to it, as a guest's has no cookie. */
export function handleMessage(
  ws: Socket,
  message: Record<string, unknown>,
  me: Who,
  { inPreview, codePassFor }: SocketHandlers,
): boolean | Promise<boolean> {
  if (message.try != null) return inPreview(ws, message, me).then(() => true);
  if (message.open !== "code") return false; // at once, so that a page's write keeps its place
  return codePassFor(ws, me).then((codePass) => {
    ws.send(JSON.stringify({ codePass }));
    return false;
  });
}

/** One file (`$1`) at a version of the app (`$2`). A version that hadn't the file is given the first one that came after: a
 * page left open on it may need one added since, and is to get the same each time. A version there hasn't been has none. */
export const FILE_AT_VERSION = `
  select c.code from catboat_assembly_code c join catboat_assembly a on a.id = c.assembly
  where c.name = $1 and c.code <> '' and a.version is not null
    and $2 <= (select max(version) from catboat_assembly)
    and a.version >= (
      select coalesce(max(b.version), 0) from catboat_assembly_code d join catboat_assembly b on b.id = d.assembly
      where d.name = $1 and b.version <= $2)
  order by a.version limit 1`;

const MODULE_NAME = /^[a-z][a-z0-9.-]*\.js$/;
/** The app's version in an address: its number, and when it was approved (`page/code.ts`). */
const VERSION = /^\d+(-\d+)?$/;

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
/** For what Preview's frame loads: it has no origin of its own. */
const ANY_ORIGIN = { "access-control-allow-origin": "*" };

export type ModuleSource = {
  isCodePass: (pass: string) => Promise<boolean>;
  /** A file of the app, by `FILE_AT_VERSION`. */
  fileAt: (name: string, version: number) => Promise<string | undefined>;
  /** What reads the files live in the Preview that a pass opens, if it opens one. */
  previewFiles: (pass: string) => Promise<((name: string) => Promise<string | undefined>) | undefined>;
};

export function moduleRoutes(s: Catboat, { isCodePass, fileAt, previewFiles }: ModuleSource) {
  const fileOf = async ({ version, name }: { version: string; name: string }) => {
    if (!MODULE_NAME.test(name) || !VERSION.test(version)) return missing();
    const code = await fileAt(name, Number.parseInt(version, 10));
    return code ? script(code, "private, max-age=31536000, immutable") : missing();
  };
  return {
    "/_catboat/:name": async (req: BunRequest<"/_catboat/:name">) => {
      const module = (await browserModules()).get(req.params.name);
      if (!module) return missing();
      const headers = { etag: module.etag, ...ANY_ORIGIN };
      // a chunk is named for what is in it, and can be kept for good. The others are asked for again each time
      if (module.isChunk) return script(module.code, "public, max-age=31536000, immutable", headers);
      const cache = "public, no-cache";
      return req.headers.get("if-none-match") === module.etag
        ? new Response(null, { status: 304, headers: { "cache-control": cache, ...headers } })
        : script(module.code, cache, headers);
    },
    "/code/v/:version/:name": whileUp(s, async (req: BunRequest<"/code/v/:version/:name">) =>
      (await s.whoOf(req)) == null ? closed() : fileOf(req.params),
    ),
    // the pass is in the path, where `?link=` would be lost: a module's imports are read against its own address
    "/code/p/:pass/v/:version/:name": whileUp(s, async (req: BunRequest<"/code/p/:pass/v/:version/:name">) =>
      (await isCodePass(req.params.pass)) ? fileOf(req.params) : closed(),
    ),
    "/code/try/:pass/:name": whileUp(s, async (req: BunRequest<"/code/try/:pass/:name">) => {
      const { pass, name } = req.params;
      const read = await previewFiles(pass);
      if (!read) return closed();
      try {
        const code = MODULE_NAME.test(name) && (await read(name));
        return code ? script(code, "no-store", ANY_ORIGIN) : missing();
      } catch (e) {
        if (!(await previewFiles(pass))) return closed(); // the Preview ended as its copy was read
        throw e;
      }
    }),
  };
}
