// In-memory browser ES module bundler for `/_catboat/*` (import map targets and Try preview's `frame.js`).
// Reads browser `.ts` sources via a build-time macro so `bun build --compile` single binaries serve every library
// module and preview frame with zero disk access and no server-side import collision (todos 248, 272, 293).
import { browserSources } from "./browser-sources.ts" with { type: "macro" };

const SOURCES = browserSources();

/** Embedded browser `.ts` sources (reused by trial validation so `catboat/*` library exports are checked). */
export const BROWSER_SOURCES: Record<string, string> = SOURCES;

const ENTRYPOINTS = [
  "/thing.ts",
  "/route.ts",
  "/said.ts",
  "/qr.ts",
  "/doc.ts",
  "/a-member.ts",
  "/a-link.ts",
  "/the-members.ts",
  "/frame.ts",
];

/** Canonical import map entries for `catboat/*` modules served under `/_catboat/`. */
export const IMPORT_MAP_ENTRIES: Record<string, string> = {
  "catboat/thing": "/_catboat/thing.js",
  "catboat/route": "/_catboat/route.js",
  "catboat/said": "/_catboat/said.js",
  "catboat/qr": "/_catboat/qr.js",
  "catboat/doc": "/_catboat/doc.js",
  "catboat/a-member": "/_catboat/a-member.js",
  "catboat/a-link": "/_catboat/a-link.js",
  "catboat/the-members": "/_catboat/the-members.js",
};

export type BuiltModule = { code: string; etag: string; chunk: boolean };

let built: Promise<Map<string, BuiltModule>> | undefined;

/** Build and cache all browser ES modules (and shared split chunks) in memory. Clears the cached promise on failure
 * so a transient build error never poisons subsequent requests (review 056, finding 11). */
export function browserModules(
  build: typeof Bun.build = Bun.build,
  sources: Record<string, string> = SOURCES,
): Promise<Map<string, BuiltModule>> {
  if (build !== Bun.build || sources !== SOURCES) built = undefined;
  return (built ??= (async () => {
    const res = await build({
      entrypoints: ENTRYPOINTS,
      files: sources,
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
