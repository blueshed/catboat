// Build-time macro that embeds the browser `.ts` sources as strings so `bun build --compile` single binaries can
// bundle `/_catboat/*` modules in memory without colliding with server-side TypeScript imports like `src/attrs.ts`
// (todos 248, 272, 293).
import { readFileSync } from "node:fs";

const FILES = [
  "a-link.ts",
  "a-member.ts",
  "attrs.ts",
  "catboat-doc.ts",
  "code.ts",
  "frame.ts",
  "qr.ts",
  "relay.ts",
  "route.ts",
  "said.ts",
  "the-members.ts",
  "thing.ts",
] as const;

export function browserSources(): Record<string, string> {
  const out: Record<string, string> = { "/doc.ts": `export * from "./catboat-doc.ts";\n` };
  for (const name of FILES) out[`/${name}`] = readFileSync(new URL(`./${name}`, import.meta.url), "utf8");
  return out;
}
