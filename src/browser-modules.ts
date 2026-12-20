// In-memory browser ES module bundler for `/_catboat/*` (import map targets and Preview's `frame.js`).
// Embeds browser `.ts` sources via `with { type: "bytes" }` rather than reading from disk, using a Bun macro, or
// `with { type: "text" }` (which Bun 1.5 `--parallel --coverage` merges as uncovered), so `/_catboat/*` builds
// identically from source, inside `node_modules`, and in `bun build --compile` binaries (todos 248, 272, 293).
import aLink from "./a-link.ts" with { type: "bytes" };
import aMember from "./a-member.ts" with { type: "bytes" };
import attrs from "./attrs.ts" with { type: "bytes" };
import catboatDoc from "./catboat-doc.ts" with { type: "bytes" };
import code from "./code.ts" with { type: "bytes" };
import frame from "./frame.ts" with { type: "bytes" };
import panel from "./panel.ts" with { type: "bytes" };
import patch from "./patch.ts" with { type: "bytes" };
import { PUBLIC_MODULES } from "./public-modules.ts";
import qr from "./qr.ts" with { type: "bytes" };
import relay from "./relay.ts" with { type: "bytes" };
import route from "./route.ts" with { type: "bytes" };
import said from "./said.ts" with { type: "bytes" };
import shinkoCore from "./shinko/core.ts" with { type: "bytes" };
import shinkoFormula from "./shinko/formula.ts" with { type: "bytes" };
import shinkoLimits from "./shinko/limits.ts" with { type: "bytes" };
import shinkoPerson from "./shinko/person.ts" with { type: "bytes" };
import shinkoWire from "./shinko/wire.ts" with { type: "bytes" };
import shows from "./shows.ts" with { type: "bytes" };
import theCells from "./the-cells.ts" with { type: "bytes" };
import theCompute from "./the-compute.ts" with { type: "bytes" };
import theCredentials from "./the-credentials.ts" with { type: "bytes" };
import theMembers from "./the-members.ts" with { type: "bytes" };
import theUndo from "./the-undo.ts" with { type: "bytes" };
import thing from "./thing.ts" with { type: "bytes" };

const utf8 = new TextDecoder();

/** Browser `.ts` sources (reused by trial validation so `catboat/*` library exports are checked). */
export const BROWSER_SOURCES: Record<string, string> = {
  "/doc.ts": `export * from "./catboat-doc.ts";\n`,
  "/a-link.ts": utf8.decode(aLink),
  "/a-member.ts": utf8.decode(aMember),
  "/attrs.ts": utf8.decode(attrs),
  "/catboat-doc.ts": utf8.decode(catboatDoc),
  "/code.ts": utf8.decode(code),
  "/frame.ts": utf8.decode(frame),
  "/patch.ts": utf8.decode(patch),
  "/qr.ts": utf8.decode(qr),
  "/relay.ts": utf8.decode(relay),
  "/route.ts": utf8.decode(route),
  "/said.ts": utf8.decode(said),
  "/shinko/core.ts": utf8.decode(shinkoCore),
  "/shinko/formula.ts": utf8.decode(shinkoFormula),
  "/shinko/limits.ts": utf8.decode(shinkoLimits),
  "/shinko/person.ts": utf8.decode(shinkoPerson),
  "/shinko/wire.ts": utf8.decode(shinkoWire),
  "/panel.ts": utf8.decode(panel),
  "/shows.ts": utf8.decode(shows),
  "/the-cells.ts": utf8.decode(theCells),
  "/the-compute.ts": utf8.decode(theCompute),
  "/the-credentials.ts": utf8.decode(theCredentials),
  "/the-members.ts": utf8.decode(theMembers),
  "/the-undo.ts": utf8.decode(theUndo),
  "/thing.ts": utf8.decode(thing),
};

export { PUBLIC_MODULES };

const ENTRYPOINTS = [...PUBLIC_MODULES.map((m) => `/${m}.ts`), "/frame.ts"];

type BuiltModule = { code: string; etag: string; chunk: boolean };

let built: Promise<Map<string, BuiltModule>> | undefined;

/** Build and cache all browser ES modules (and shared split chunks) in memory. Clears the cached promise on failure
 * so a transient build error never poisons subsequent requests (review 056, finding 11). */
export function browserModules(build: typeof Bun.build = Bun.build): Promise<Map<string, BuiltModule>> {
  if (build !== Bun.build) built = undefined;
  return (built ??= (async () => {
    const res = await build({
      entrypoints: ENTRYPOINTS,
      files: BROWSER_SOURCES,
      target: "browser",
      format: "esm",
      splitting: true,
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
