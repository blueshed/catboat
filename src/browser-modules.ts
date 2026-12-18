// In-memory browser ES module bundler for `/_catboat/*` (import map targets and Try preview's `frame.js`).
// Reads browser `.ts` sources via a build-time macro so `bun build --compile` single binaries serve every library
// module and preview frame with zero disk access and no server-side import collision (todos 248, 272, 293).
import { browserSources } from "./browser-sources.ts" with { type: "macro" };

const SOURCES = browserSources();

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

let built: Promise<Map<string, string>> | undefined;

/** Build and cache all browser ES modules (and shared split chunks) in memory. */
export function browserModules(): Promise<Map<string, string>> {
  return (built ??= Bun.build({
    entrypoints: ENTRYPOINTS,
    files: SOURCES,
    target: "browser",
    format: "esm",
    splitting: true,
    publicPath: "./",
  }).then(async (res) => {
    const out = new Map<string, string>();
    for (const file of res.outputs) {
      const name = file.path.slice(file.path.lastIndexOf("/") + 1);
      out.set(name, await file.text());
    }
    return out;
  }));
}
