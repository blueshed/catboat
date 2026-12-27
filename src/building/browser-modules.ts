import cellCard from "../compute/page/cell-card.ts" with { type: "bytes" };
import cellKinds from "../compute/page/cell-kinds.ts" with { type: "bytes" };
import cellLook from "../compute/page/cell-look.ts" with { type: "bytes" };
import edits from "../compute/page/edits.ts" with { type: "bytes" };
import panel from "../compute/page/panel.ts" with { type: "bytes" };
import series from "../compute/page/series.ts" with { type: "bytes" };
import shows from "../compute/page/shows.ts" with { type: "bytes" };
import sourceSays from "../compute/page/source-says.ts" with { type: "bytes" };
import theCell from "../compute/page/the-cell.ts" with { type: "bytes" };
import theCells from "../compute/page/the-cells.ts" with { type: "bytes" };
import theCredentials from "../compute/page/the-credentials.ts" with { type: "bytes" };
import theNeeds from "../compute/page/the-needs.ts" with { type: "bytes" };
// The modules a page loads from `/_catboat/`, built in memory: those an import map names, blank's own page's, and
// Preview's `frame.js`. Their sources are in the program itself, as bytes, so they are built the same from source, inside
// `node_modules` and in an app compiled to one file; not as text, which Bun 1.5's merged coverage counts as code never run.
import aLink from "../members/a-link.ts" with { type: "bytes" };
import aMember from "../members/a-member.ts" with { type: "bytes" };
import theMembers from "../members/the-members.ts" with { type: "bytes" };
import catboatDoc from "../page/catboat-doc.ts" with { type: "bytes" };
import qr from "../page/qr.ts" with { type: "bytes" };
import route from "../page/route.ts" with { type: "bytes" };
import said from "../page/said.ts" with { type: "bytes" };
import sha256 from "../page/sha256.ts" with { type: "bytes" };
import thing from "../page/thing.ts" with { type: "bytes" };
import attrs from "../runtime/attrs.ts" with { type: "bytes" };
import patch from "../store/patch.ts" with { type: "bytes" };
import sql from "../store/sql.ts" with { type: "bytes" };
import aWrite from "../trail/a-write.ts" with { type: "bytes" };
import theUndo from "../undo/the-undo.ts" with { type: "bytes" };
import anAssembly from "./page/an-assembly.ts" with { type: "bytes" };
import code from "./page/code.ts" with { type: "bytes" };
import frame from "./page/frame.ts" with { type: "bytes" };
import previewPage from "./page/preview-page.ts" with { type: "bytes" };
import relay from "./page/relay.ts" with { type: "bytes" };
import assemblySays from "./page/says.ts" with { type: "bytes" };
import { PUBLIC_MODULES, SHELL_MODULES } from "./public-modules.ts";
import publicModules from "./public-modules.ts" with { type: "bytes" };

const utf8 = new TextDecoder();

/** Each source, by its path in `src/`. A trial reads them too, for what a `catboat/*` module exports. */
export const BROWSER_SOURCES: Record<string, string> = {
  "/doc.ts": `export * from "./page/catboat-doc.ts";\n`,
  "/members/a-link.ts": utf8.decode(aLink),
  "/members/a-member.ts": utf8.decode(aMember),
  "/trail/a-write.ts": utf8.decode(aWrite),
  "/building/page/an-assembly.ts": utf8.decode(anAssembly),
  "/building/page/says.ts": utf8.decode(assemblySays),
  "/building/page/preview-page.ts": utf8.decode(previewPage),
  "/building/public-modules.ts": utf8.decode(publicModules),
  "/runtime/attrs.ts": utf8.decode(attrs),
  "/page/catboat-doc.ts": utf8.decode(catboatDoc),
  "/compute/page/cell-card.ts": utf8.decode(cellCard),
  "/compute/page/cell-kinds.ts": utf8.decode(cellKinds),
  "/compute/page/cell-look.ts": utf8.decode(cellLook),
  "/building/page/code.ts": utf8.decode(code),
  "/compute/page/edits.ts": utf8.decode(edits),
  "/building/page/frame.ts": utf8.decode(frame),
  "/store/patch.ts": utf8.decode(patch),
  "/page/qr.ts": utf8.decode(qr),
  "/building/page/relay.ts": utf8.decode(relay),
  "/page/route.ts": utf8.decode(route),
  "/page/said.ts": utf8.decode(said),
  "/compute/page/series.ts": utf8.decode(series),
  "/page/sha256.ts": utf8.decode(sha256),
  "/compute/page/panel.ts": utf8.decode(panel),
  "/compute/page/shows.ts": utf8.decode(shows),
  "/compute/page/source-says.ts": utf8.decode(sourceSays),
  "/store/sql.ts": utf8.decode(sql),
  "/compute/page/the-cell.ts": utf8.decode(theCell),
  "/compute/page/the-cells.ts": utf8.decode(theCells),
  "/compute/page/the-credentials.ts": utf8.decode(theCredentials),
  "/members/the-members.ts": utf8.decode(theMembers),
  "/compute/page/the-needs.ts": utf8.decode(theNeeds),
  "/undo/the-undo.ts": utf8.decode(theUndo),
  "/page/thing.ts": utf8.decode(thing),
};

export { PUBLIC_MODULES };

/** Where a module's source is, by the module's name. */
export const sourceOf = (module: string) => Object.keys(BROWSER_SOURCES).find((path) => path.endsWith(`/${module}.ts`));

const ENTRYPOINTS = [...PUBLIC_MODULES, ...SHELL_MODULES, "frame"].map((m) => sourceOf(m)!);

type BuiltModule = { code: string; etag: string; chunk: boolean };

let built: Promise<Map<string, BuiltModule>> | undefined;

/** The modules, and the chunks they share, by name: built once, and again after a build that failed. */
export function browserModules(build: typeof Bun.build = Bun.build): Promise<Map<string, BuiltModule>> {
  if (build !== Bun.build) built = undefined;
  return (built ??= (async () => {
    const res = await build({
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
    const out = new Map<string, BuiltModule>();
    for (const file of res.outputs) {
      const name = file.path.slice(file.path.lastIndexOf("/") + 1);
      const code = await file.text();
      const hash = new Bun.CryptoHasher("sha256").update(code).digest("hex").slice(0, 16);
      out.set(name, { code, etag: `"cb-${hash}"`, chunk: /^chunk-[a-z0-9]+\.js$/i.test(name) });
    }
    return out;
  })().catch((e) => {
    built = undefined;
    throw e;
  }));
}
