// The modules a page loads from `/_catboat/`, built in memory: those an import map names, blank's own page's, and
// Preview's `frame.js`. Their sources are in the program itself, as bytes, so they are built the same from source, inside
// `node_modules` and in an app compiled to one file; not as text, which Bun 1.5's merged coverage counts as code never run.
import aLink from "./a-link.ts" with { type: "bytes" };
import aMember from "./a-member.ts" with { type: "bytes" };
import aWrite from "./a-write.ts" with { type: "bytes" };
import anAssembly from "./an-assembly.ts" with { type: "bytes" };
import assemblySays from "./assembly-says.ts" with { type: "bytes" };
import attrs from "./attrs.ts" with { type: "bytes" };
import catboatDoc from "./catboat-doc.ts" with { type: "bytes" };
import cellCard from "./cell-card.ts" with { type: "bytes" };
import cellKinds from "./cell-kinds.ts" with { type: "bytes" };
import cellLook from "./cell-look.ts" with { type: "bytes" };
import code from "./code.ts" with { type: "bytes" };
import edits from "./edits.ts" with { type: "bytes" };
import frame from "./frame.ts" with { type: "bytes" };
import panel from "./panel.ts" with { type: "bytes" };
import patch from "./patch.ts" with { type: "bytes" };
import previewPage from "./preview-page.ts" with { type: "bytes" };
import { PUBLIC_MODULES, SHELL_MODULES } from "./public-modules.ts";
import publicModules from "./public-modules.ts" with { type: "bytes" };
import qr from "./qr.ts" with { type: "bytes" };
import relay from "./relay.ts" with { type: "bytes" };
import route from "./route.ts" with { type: "bytes" };
import said from "./said.ts" with { type: "bytes" };
import series from "./series.ts" with { type: "bytes" };
import sha256 from "./sha256.ts" with { type: "bytes" };
import shows from "./shows.ts" with { type: "bytes" };
import sourceSays from "./source-says.ts" with { type: "bytes" };
import sql from "./sql.ts" with { type: "bytes" };
import theCell from "./the-cell.ts" with { type: "bytes" };
import theCells from "./the-cells.ts" with { type: "bytes" };
import theCredentials from "./the-credentials.ts" with { type: "bytes" };
import theMembers from "./the-members.ts" with { type: "bytes" };
import theNeeds from "./the-needs.ts" with { type: "bytes" };
import theUndo from "./the-undo.ts" with { type: "bytes" };
import thing from "./thing.ts" with { type: "bytes" };

const utf8 = new TextDecoder();

/** Each source, by its path. A trial reads them too, for what a `catboat/*` module exports. */
export const BROWSER_SOURCES: Record<string, string> = {
  "/doc.ts": `export * from "./catboat-doc.ts";\n`,
  "/a-link.ts": utf8.decode(aLink),
  "/a-member.ts": utf8.decode(aMember),
  "/a-write.ts": utf8.decode(aWrite),
  "/an-assembly.ts": utf8.decode(anAssembly),
  "/assembly-says.ts": utf8.decode(assemblySays),
  "/preview-page.ts": utf8.decode(previewPage),
  "/public-modules.ts": utf8.decode(publicModules),
  "/attrs.ts": utf8.decode(attrs),
  "/catboat-doc.ts": utf8.decode(catboatDoc),
  "/cell-card.ts": utf8.decode(cellCard),
  "/cell-kinds.ts": utf8.decode(cellKinds),
  "/cell-look.ts": utf8.decode(cellLook),
  "/code.ts": utf8.decode(code),
  "/edits.ts": utf8.decode(edits),
  "/frame.ts": utf8.decode(frame),
  "/patch.ts": utf8.decode(patch),
  "/qr.ts": utf8.decode(qr),
  "/relay.ts": utf8.decode(relay),
  "/route.ts": utf8.decode(route),
  "/said.ts": utf8.decode(said),
  "/series.ts": utf8.decode(series),
  "/sha256.ts": utf8.decode(sha256),
  "/panel.ts": utf8.decode(panel),
  "/shows.ts": utf8.decode(shows),
  "/source-says.ts": utf8.decode(sourceSays),
  "/sql.ts": utf8.decode(sql),
  "/the-cell.ts": utf8.decode(theCell),
  "/the-cells.ts": utf8.decode(theCells),
  "/the-credentials.ts": utf8.decode(theCredentials),
  "/the-members.ts": utf8.decode(theMembers),
  "/the-needs.ts": utf8.decode(theNeeds),
  "/the-undo.ts": utf8.decode(theUndo),
  "/thing.ts": utf8.decode(thing),
};

export { PUBLIC_MODULES };

const ENTRYPOINTS = [...[...PUBLIC_MODULES, ...SHELL_MODULES].map((m) => `/${m}.ts`), "/frame.ts"];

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
