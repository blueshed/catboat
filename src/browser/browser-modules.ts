// The modules a page loads from `/_catboat/`, built in memory: those that an import map names, those of Blank's own page, and
// Preview's `frame.js`. Their sources are imported here, so that they are part of the program however it is run: from source,
// inside `node_modules`, or compiled to one file. They are imported as bytes, because Bun 1.5's coverage counts one imported
// as text as code that never ran.
import anAssembly from "../assemblies/an-assembly.ts" with { type: "bytes" };
import assemblySays from "../assemblies/assembly-says.ts" with { type: "bytes" };
import cards from "../cell-cards/cards.ts" with { type: "bytes" };
import cellCard from "../cell-cards/cell-card.ts" with { type: "bytes" };
import cellEditors from "../cell-cards/cell-editors.ts" with { type: "bytes" };
import cellForm from "../cell-cards/cell-form.ts" with { type: "bytes" };
import cellKinds from "../cell-cards/cell-kinds.ts" with { type: "bytes" };
import cellLook from "../cell-cards/cell-look.ts" with { type: "bytes" };
import cellViews from "../cell-cards/cell-views.ts" with { type: "bytes" };
import chartSandbox from "../cell-cards/chart-sandbox.ts" with { type: "bytes" };
import panel from "../cell-cards/panel.ts" with { type: "bytes" };
import sourceEditor from "../cell-cards/source-editor.ts" with { type: "bytes" };
import sourceSays from "../cell-cards/source-says.ts" with { type: "bytes" };
import theCell from "../cell-cards/the-cell.ts" with { type: "bytes" };
import theCells from "../cell-cards/the-cells.ts" with { type: "bytes" };
import typedValues from "../cell-cards/typed-values.ts" with { type: "bytes" };
import attrs from "../core/attrs.ts" with { type: "bytes" };
import patch from "../core/patch.ts" with { type: "bytes" };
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
import { PUBLIC_MODULES, SHELL_MODULES } from "./public-modules.ts";
import publicModules from "./public-modules.ts" with { type: "bytes" };

const utf8 = new TextDecoder();

/** Each source, by its path in `src/`. A trial reads them too, to know what each `catboat/*` module exports. */
export const BROWSER_SOURCES: Record<string, string> = {
  "/doc.ts": `export * from "./page/catboat-doc.ts";\n`,
  "/members/a-link.ts": utf8.decode(aLink),
  "/members/a-member.ts": utf8.decode(aMember),
  "/trail/a-write.ts": utf8.decode(aWrite),
  "/assemblies/an-assembly.ts": utf8.decode(anAssembly),
  "/assemblies/assembly-says.ts": utf8.decode(assemblySays),
  "/preview/preview-page.ts": utf8.decode(previewPage),
  "/browser/public-modules.ts": utf8.decode(publicModules),
  "/core/attrs.ts": utf8.decode(attrs),
  "/page/catboat-doc.ts": utf8.decode(catboatDoc),
  "/cell-cards/cards.ts": utf8.decode(cards),
  "/cell-cards/cell-card.ts": utf8.decode(cellCard),
  "/cell-cards/cell-kinds.ts": utf8.decode(cellKinds),
  "/cell-cards/cell-look.ts": utf8.decode(cellLook),
  "/preview/code.ts": utf8.decode(code),
  "/cell-cards/cell-editors.ts": utf8.decode(cellEditors),
  "/cell-cards/cell-form.ts": utf8.decode(cellForm),
  "/cell-cards/source-editor.ts": utf8.decode(sourceEditor),
  "/cell-cards/typed-values.ts": utf8.decode(typedValues),
  "/preview/frame.ts": utf8.decode(frame),
  "/core/patch.ts": utf8.decode(patch),
  "/members/qr.ts": utf8.decode(qr),
  "/preview/frame-socket.ts": utf8.decode(frameSocket),
  "/page/route.ts": utf8.decode(route),
  "/page/said.ts": utf8.decode(said),
  "/cell-cards/chart-sandbox.ts": utf8.decode(chartSandbox),
  "/page/sha256.ts": utf8.decode(sha256),
  "/cell-cards/panel.ts": utf8.decode(panel),
  "/cell-cards/cell-views.ts": utf8.decode(cellViews),
  "/cell-cards/source-says.ts": utf8.decode(sourceSays),
  "/sqlite/sql.ts": utf8.decode(sql),
  "/cell-cards/the-cell.ts": utf8.decode(theCell),
  "/cell-cards/the-cells.ts": utf8.decode(theCells),
  "/sources/the-credentials.ts": utf8.decode(theCredentials),
  "/members/the-members.ts": utf8.decode(theMembers),
  "/needs/the-needs.ts": utf8.decode(theNeeds),
  "/undo/the-undo.ts": utf8.decode(theUndo),
  "/page/thing.ts": utf8.decode(thing),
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
