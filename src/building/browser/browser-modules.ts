// The modules a page loads from `/_catboat/`, built in memory: those that an import map names, those of Blank's own page, and
// Preview's `frame.js`. Their sources are imported here, so that they are part of the program however it is run: from source,
// inside `node_modules`, or compiled to one file. They are imported as bytes, because Bun 1.5's coverage counts one imported
// as text as code that never ran.
import cards from "../../features/compute/page/card/cards.ts" with { type: "bytes" };
import cellCard from "../../features/compute/page/card/cell-card.ts" with { type: "bytes" };
import cellKinds from "../../features/compute/page/card/cell-kinds.ts" with { type: "bytes" };
import cellLook from "../../features/compute/page/card/cell-look.ts" with { type: "bytes" };
import cellViews from "../../features/compute/page/card/cell-views.ts" with { type: "bytes" };
import chartSandbox from "../../features/compute/page/card/chart-sandbox.ts" with { type: "bytes" };
import cellEditors from "../../features/compute/page/edit/cell-editors.ts" with { type: "bytes" };
import cellForm from "../../features/compute/page/edit/cell-form.ts" with { type: "bytes" };
import sourceEditor from "../../features/compute/page/edit/source-editor.ts" with { type: "bytes" };
import typedValues from "../../features/compute/page/edit/typed-values.ts" with { type: "bytes" };
import panel from "../../features/compute/page/panel.ts" with { type: "bytes" };
import sourceSays from "../../features/compute/page/source-says.ts" with { type: "bytes" };
import theCell from "../../features/compute/page/the-cell.ts" with { type: "bytes" };
import theCells from "../../features/compute/page/the-cells.ts" with { type: "bytes" };
import theCredentials from "../../features/compute/page/the-credentials.ts" with { type: "bytes" };
import theNeeds from "../../features/compute/page/the-needs.ts" with { type: "bytes" };
import aWrite from "../../features/history/trail/page/a-write.ts" with { type: "bytes" };
import theUndo from "../../features/history/undo/page/the-undo.ts" with { type: "bytes" };
import aLink from "../../features/people/members/page/a-link.ts" with { type: "bytes" };
import aMember from "../../features/people/members/page/a-member.ts" with { type: "bytes" };
import theMembers from "../../features/people/members/page/the-members.ts" with { type: "bytes" };
import attrs from "../../runtime/page/attrs.ts" with { type: "bytes" };
import catboatDoc from "../../runtime/page/catboat-doc.ts" with { type: "bytes" };
import qr from "../../runtime/page/shell/qr.ts" with { type: "bytes" };
import route from "../../runtime/page/shell/route.ts" with { type: "bytes" };
import said from "../../runtime/page/shell/said.ts" with { type: "bytes" };
import sha256 from "../../runtime/page/shell/sha256.ts" with { type: "bytes" };
import thing from "../../runtime/page/thing.ts" with { type: "bytes" };
import patch from "../../store/patch.ts" with { type: "bytes" };
import sql from "../../store/sqlite/sql.ts" with { type: "bytes" };
import anAssembly from "../page/an-assembly.ts" with { type: "bytes" };
import assemblySays from "../page/assembly-says.ts" with { type: "bytes" };
import code from "../page/code.ts" with { type: "bytes" };
import frameSocket from "../page/frame-socket.ts" with { type: "bytes" };
import frame from "../page/frame.ts" with { type: "bytes" };
import previewPage from "../page/preview-page.ts" with { type: "bytes" };
import { PUBLIC_MODULES, SHELL_MODULES } from "./public-modules.ts";
import publicModules from "./public-modules.ts" with { type: "bytes" };

const utf8 = new TextDecoder();

/** Each source, by its path in `src/`. A trial reads them too, to know what each `catboat/*` module exports. */
export const BROWSER_SOURCES: Record<string, string> = {
  "/doc.ts": `export * from "./runtime/page/catboat-doc.ts";\n`,
  "/features/people/members/page/a-link.ts": utf8.decode(aLink),
  "/features/people/members/page/a-member.ts": utf8.decode(aMember),
  "/features/history/trail/page/a-write.ts": utf8.decode(aWrite),
  "/building/page/an-assembly.ts": utf8.decode(anAssembly),
  "/building/page/assembly-says.ts": utf8.decode(assemblySays),
  "/building/page/preview-page.ts": utf8.decode(previewPage),
  "/building/browser/public-modules.ts": utf8.decode(publicModules),
  "/runtime/page/attrs.ts": utf8.decode(attrs),
  "/runtime/page/catboat-doc.ts": utf8.decode(catboatDoc),
  "/features/compute/page/card/cards.ts": utf8.decode(cards),
  "/features/compute/page/card/cell-card.ts": utf8.decode(cellCard),
  "/features/compute/page/card/cell-kinds.ts": utf8.decode(cellKinds),
  "/features/compute/page/card/cell-look.ts": utf8.decode(cellLook),
  "/building/page/code.ts": utf8.decode(code),
  "/features/compute/page/edit/cell-editors.ts": utf8.decode(cellEditors),
  "/features/compute/page/edit/cell-form.ts": utf8.decode(cellForm),
  "/features/compute/page/edit/source-editor.ts": utf8.decode(sourceEditor),
  "/features/compute/page/edit/typed-values.ts": utf8.decode(typedValues),
  "/building/page/frame.ts": utf8.decode(frame),
  "/store/patch.ts": utf8.decode(patch),
  "/runtime/page/shell/qr.ts": utf8.decode(qr),
  "/building/page/frame-socket.ts": utf8.decode(frameSocket),
  "/runtime/page/shell/route.ts": utf8.decode(route),
  "/runtime/page/shell/said.ts": utf8.decode(said),
  "/features/compute/page/card/chart-sandbox.ts": utf8.decode(chartSandbox),
  "/runtime/page/shell/sha256.ts": utf8.decode(sha256),
  "/features/compute/page/panel.ts": utf8.decode(panel),
  "/features/compute/page/card/cell-views.ts": utf8.decode(cellViews),
  "/features/compute/page/source-says.ts": utf8.decode(sourceSays),
  "/store/sqlite/sql.ts": utf8.decode(sql),
  "/features/compute/page/the-cell.ts": utf8.decode(theCell),
  "/features/compute/page/the-cells.ts": utf8.decode(theCells),
  "/features/compute/page/the-credentials.ts": utf8.decode(theCredentials),
  "/features/people/members/page/the-members.ts": utf8.decode(theMembers),
  "/features/compute/page/the-needs.ts": utf8.decode(theNeeds),
  "/features/history/undo/page/the-undo.ts": utf8.decode(theUndo),
  "/runtime/page/thing.ts": utf8.decode(thing),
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
