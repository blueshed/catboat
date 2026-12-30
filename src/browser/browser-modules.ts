// The modules a page loads from `/_catboat/`, built in memory: those that an import map names, those of Blank's own page, and
// Preview's `frame.js`. Their sources are imported here, so that they are part of the program however it is run: from source,
// inside `node_modules`, or compiled to one file. They are imported as bytes, because Bun 1.5's coverage counts one imported
// as text as code that never ran.
import type { BunRequest } from "bun";

import anAssembly from "../assemblies/an-assembly.ts" with { type: "bytes" };
import cards from "../cell-cards/cards.ts" with { type: "bytes" };
import cellEditors from "../cell-cards/cell-editors.ts" with { type: "bytes" };
import cellForm from "../cell-cards/cell-form.ts" with { type: "bytes" };
import cellKinds from "../cell-cards/cell-kinds.ts" with { type: "bytes" };
import cellViews from "../cell-cards/cell-views.ts" with { type: "bytes" };
import chartSandbox from "../cell-cards/chart-sandbox.ts" with { type: "bytes" };
import panel from "../cell-cards/panel.ts" with { type: "bytes" };
import sourceSays from "../cell-cards/source-says.ts" with { type: "bytes" };
import theCell from "../cell-cards/the-cell.ts" with { type: "bytes" };
import theCells from "../cell-cards/the-cells.ts" with { type: "bytes" };
import attrs from "../core/attrs.ts" with { type: "bytes" };
import type { Catboat } from "../core/loop.ts";
import patch from "../core/patch.ts" with { type: "bytes" };
import { whileUp } from "../core/routes.ts";
import type { Who } from "../core/store.ts";
import type { Socket } from "../core/who.ts";
import aLink from "../members/a-link.ts" with { type: "bytes" };
import aMember from "../members/a-member.ts" with { type: "bytes" };
import qr from "../members/qr.ts" with { type: "bytes" };
import theMembers from "../members/the-members.ts" with { type: "bytes" };
import theNeeds from "../needs/the-needs.ts" with { type: "bytes" };
import catboatDoc from "../page/catboat-doc.ts" with { type: "bytes" };
import route from "../page/route.ts" with { type: "bytes" };
import said from "../page/said.ts" with { type: "bytes" };
import sha256 from "../page/sha256.ts" with { type: "bytes" };
import thing from "../page/thing.ts" with { type: "bytes" };
import code from "../preview/code.ts" with { type: "bytes" };
import frameSocket from "../preview/frame-socket.ts" with { type: "bytes" };
import frame from "../preview/frame.ts" with { type: "bytes" };
import previewPage from "../preview/preview-page.ts" with { type: "bytes" };
import theCredentials from "../sources/the-credentials.ts" with { type: "bytes" };
import sql from "../sqlite/sql.ts" with { type: "bytes" };
import aWrite from "../trail/a-write.ts" with { type: "bytes" };
import theUndo from "../undo/the-undo.ts" with { type: "bytes" };
import publicModules from "./public-modules.ts" with { type: "bytes" };
import { PUBLIC_MODULES, SHELL_MODULES } from "./public-modules.ts";

const utf8 = new TextDecoder();

/** Each source, by its path in `src/`. A trial reads them too, to know what each `catboat/*` module exports. */
export const BROWSER_SOURCES: Record<string, string> = {
  "/doc.ts": `export * from "./page/catboat-doc.ts";\n`,
  "/assemblies/an-assembly.ts": utf8.decode(anAssembly),
  "/cell-cards/cards.ts": utf8.decode(cards),
  "/cell-cards/cell-editors.ts": utf8.decode(cellEditors),
  "/cell-cards/cell-form.ts": utf8.decode(cellForm),
  "/cell-cards/cell-kinds.ts": utf8.decode(cellKinds),
  "/cell-cards/cell-views.ts": utf8.decode(cellViews),
  "/cell-cards/chart-sandbox.ts": utf8.decode(chartSandbox),
  "/cell-cards/panel.ts": utf8.decode(panel),
  "/cell-cards/source-says.ts": utf8.decode(sourceSays),
  "/cell-cards/the-cell.ts": utf8.decode(theCell),
  "/cell-cards/the-cells.ts": utf8.decode(theCells),
  "/core/attrs.ts": utf8.decode(attrs),
  "/core/patch.ts": utf8.decode(patch),
  "/members/a-link.ts": utf8.decode(aLink),
  "/members/a-member.ts": utf8.decode(aMember),
  "/members/qr.ts": utf8.decode(qr),
  "/members/the-members.ts": utf8.decode(theMembers),
  "/needs/the-needs.ts": utf8.decode(theNeeds),
  "/page/catboat-doc.ts": utf8.decode(catboatDoc),
  "/page/route.ts": utf8.decode(route),
  "/page/said.ts": utf8.decode(said),
  "/page/sha256.ts": utf8.decode(sha256),
  "/page/thing.ts": utf8.decode(thing),
  "/preview/code.ts": utf8.decode(code),
  "/preview/frame-socket.ts": utf8.decode(frameSocket),
  "/preview/frame.ts": utf8.decode(frame),
  "/preview/preview-page.ts": utf8.decode(previewPage),
  "/sources/the-credentials.ts": utf8.decode(theCredentials),
  "/sqlite/sql.ts": utf8.decode(sql),
  "/trail/a-write.ts": utf8.decode(aWrite),
  "/undo/the-undo.ts": utf8.decode(theUndo),
  "/browser/public-modules.ts": utf8.decode(publicModules),
};

export { PUBLIC_MODULES };

/** Where a module's source is, by the module's name. */
export const sourceOf = (module: string) => Object.keys(BROWSER_SOURCES).find((path) => path.endsWith(`/${module}.ts`));

const ENTRYPOINTS = [...PUBLIC_MODULES, ...SHELL_MODULES, "frame"].map((module) => sourceOf(module)!);

type BuiltModule = { code: string; etag: string; isChunk: boolean };

let built: Promise<Map<string, BuiltModule>> | undefined;

/** The modules by name, with the chunks they share. They are built once, and again only if that failed. A test gives its own
 * `build`. */
export function browserModules(build: typeof Bun.build = Bun.build): Promise<Map<string, BuiltModule>> {
  if (build !== Bun.build) built = undefined;
  return (built ??= buildModules(build).catch((e: unknown) => {
    built = undefined;
    throw e;
  }));
}

async function buildModules(build: typeof Bun.build) {
  const { outputs } = await build({
    entrypoints: ENTRYPOINTS,
    files: BROWSER_SOURCES,
    target: "browser",
    format: "esm",
    splitting: true,
    minify: true,
    publicPath: "./",
    // each is served by its name alone, wherever its source is
    naming: "[name].[ext]",
  });
  const modules = new Map<string, BuiltModule>();
  for (const file of outputs) {
    const name = file.path.slice(file.path.lastIndexOf("/") + 1);
    const code = await file.text();
    const hash = new Bun.CryptoHasher("sha256").update(code).digest("hex").slice(0, 16);
    modules.set(name, { code, etag: `"cb-${hash}"`, isChunk: /^chunk-[a-z0-9]+\.js$/i.test(name) });
  }
  return modules;
}

// What a server gives a browser for assemblies, on either database: it answers what a page asks of them on its socket, and
// serves the modules a page loads.
//
//   /_catboat/:name              catboat's own modules, for anyone
//   /code/v/:version/:name       the app's, at one of its versions, for a member
//   /code/p/:pass/v/:version/:name   the same, for a page that a guest opened
//   /code/try/:pass/:name        an assembly's, in a Preview

type SocketHandlers = {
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
/** The app's version in an address: its number, and when it was approved (`preview/code.ts`). */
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

type ModuleSource = {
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
