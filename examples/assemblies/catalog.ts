// Blank's example assemblies, exposed at its MCP door as `example/<name>` references: each folder read from disk,
// its shared stylesheets resolved, its routes, tables, docs, components, sibling imports and compute needs worked out
// straight from its code, and its files fenced ready to read or adapt.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";

import type { Instructions } from "catboat/mcp";

import { statements } from "../../src/sql.ts";

const pagesIn = (names: string[]) =>
  names.flatMap((name) => {
    const at = /^([a-z][a-z0-9-]*)-page\.js$/.exec(name)?.[1];
    return at ? (at === "home" ? "/" : `/${at}`) : [];
  });

const CODE = /^[a-z][a-z0-9.-]*\.(sql|js|css|md|needs\.json)$/;
const CSS_IMPORT = /^@import (["'])(\.{1,2}|catboat)(\/.+)\1;\n?/gm;
const JS_BESIDE = /\bfrom\s+["']\.\/([a-z0-9.-]+\.js)["']|\bimport\s+["']\.\/([a-z0-9.-]+\.js)["']/g;

/** Read a stylesheet and any local stylesheets it imports, in order, with `@import` lines stripped. */
function stylesheetsSync(path: string, seen = new Set<string>()): Record<string, string> {
  const css = readFileSync(path, "utf8");
  const sheets: Record<string, string> = {};
  for (const [, , at, rest] of css.matchAll(CSS_IMPORT))
    if (at !== "catboat") {
      const target = join(dirname(path), at! + rest!);
      if (seen.has(target)) continue;
      seen.add(target);
      Object.assign(sheets, stylesheetsSync(target, seen));
    }
  return { ...sheets, [basename(path)]: css.replace(CSS_IMPORT, "") };
}

/** Files in a folder that an assembly may hold, by name. */
function assemblyFiles(folder: string): Record<string, string> {
  const names = readdirSync(folder)
    .filter((name) => CODE.test(name))
    .sort();
  return Object.fromEntries(names.map((name) => [name, join(folder, name)]));
}

/** Extract table names created or altered in migration SQL, and `doc_*` views in runtime SQL. */
function inspectSql(code: Record<string, string>) {
  const tables: string[] = [];
  const alters: string[] = [];
  const docs: string[] = [];
  for (const [name, sql] of Object.entries(code)) {
    if (!name.endsWith(".sql")) continue;
    const isMig = name.endsWith(".migration.sql");
    for (const { head } of statements(sql)) {
      if (isMig && head[0] === "create") {
        // `create [virtual] table [if not exists] <name>`
        const i = head[1] === "virtual" ? 2 : 1;
        if (head[i] === "table") {
          const tbl = head[i + 1] === "if" ? head[i + 4] : head[i + 1];
          if (tbl && !tables.includes(tbl)) tables.push(tbl);
        }
      } else if (isMig && head[0] === "alter" && head[1] === "table" && head[2]) {
        if (!alters.includes(head[2])) alters.push(head[2]);
      } else if (!isMig && head[0] === "create") {
        // `create [or replace] view [if not exists] doc_<name>`
        const i = head[1] === "or" && head[2] === "replace" ? 3 : 1;
        if (head[i] === "view") {
          const view = head[i + 1] === "if" ? head[i + 4] : head[i + 1];
          if (view?.startsWith("doc_")) {
            const doc = view.slice(4);
            if (!docs.includes(doc)) docs.push(doc);
          }
        }
      }
    }
  }
  return { tables, alters, docs };
}

/** Extract sibling `./*.js` imports that come from another assembly already in the app. */
function inspectImports(code: Record<string, string>) {
  const own = new Set(Object.keys(code));
  const ext = new Set<string>();
  for (const [name, text] of Object.entries(code)) {
    if (!name.endsWith(".js")) continue;
    for (const m of text.matchAll(JS_BESIDE)) {
      const target = m[1] ?? m[2]!;
      if (!own.has(target)) ext.add(`./${target}`);
    }
  }
  return [...ext].sort();
}

/** Extract cells, sources, and credentials declared in `*.needs.json`. */
function inspectNeeds(code: Record<string, string>) {
  const cells: string[] = [];
  const sources: string[] = [];
  const credentials: string[] = [];
  for (const [name, text] of Object.entries(code)) {
    if (!name.endsWith(".needs.json")) continue;
    const parsed = JSON.parse(text) as {
      cells?: Record<string, unknown>;
      credentials?: Record<string, unknown>;
    };
    for (const key of Object.keys(parsed.cells ?? {}))
      (key.startsWith("sources/") ? sources : cells).push(key.replace(/^sources\//, ""));
    credentials.push(...Object.keys(parsed.credentials ?? {}));
  }
  return { cells, sources, credentials };
}

/** Language tag for a fenced code block of an assembly file. */
const langOf = (name: string) =>
  name.endsWith(".sql")
    ? "sql"
    : name.endsWith(".js")
      ? "js"
      : name.endsWith(".css")
        ? "css"
        : name.endsWith(".needs.json")
          ? "json"
          : "md";

/** Display order for files inside an example reference: migrations, SQL, needs, words, styles, scripts. */
function rankOf(name: string) {
  if (name.endsWith(".migration.sql")) return 0;
  if (name.endsWith(".sql")) return 1;
  if (name.endsWith(".needs.json")) return 2;
  if (name.endsWith(".md")) return 3;
  if (name.endsWith(".css")) return 4;
  return 5;
}

/** Format one example folder as a self-contained `read_instructions` reference. */
function formatExample(
  name: string,
  folder: string,
  { compute, postgres }: { compute: boolean; postgres: boolean },
): string | undefined {
  const files = assemblyFiles(folder);
  if (!Object.keys(files).length) return undefined;
  const pgDir = join(folder, "postgres");
  const hasPgOverride = postgres && existsSync(pgDir);
  if (hasPgOverride) Object.assign(files, assemblyFiles(pgDir));

  const code: Record<string, string> = {};
  for (const [file, path] of Object.entries(files))
    Object.assign(code, file.endsWith(".css") ? stylesheetsSync(path) : { [file]: readFileSync(path, "utf8") });

  const names = Object.keys(code);
  const hasNeeds = names.some((n) => n.endsWith(".needs.json"));
  if (!compute && hasNeeds) return undefined;

  const hasSql = names.some((n) => n.endsWith(".sql"));
  const sharedCss = names.filter((n) => n.endsWith(".css") && !(n in files));
  const ownCss = names.filter((n) => n.endsWith(".css") && n in files);
  const places = sharedCss.length ? [...sharedCss, ...ownCss] : [];

  const md = code[`${name}.md`] ?? code[names.find((n) => n.endsWith(".md")) ?? ""] ?? "";
  const lead = /^.+?[.!?](?=\s|$)/s.exec(md.trim())?.[0] ?? `${name} example assembly.`;

  const routes = pagesIn(names);
  const { tables, alters, docs } = inspectSql(code);
  const components = names.filter((n) => n.endsWith(".js"));
  const ext = inspectImports(code);
  const needs = inspectNeeds(code);

  const tags: string[] = [];
  if (alters.length) tags.push(`alters ${alters.join(", ")}`);
  if (ext.length) tags.push(`extends ${ext.join(", ")}`);
  if (hasNeeds) tags.push("compute");
  if (!hasSql && !hasNeeds) tags.push("no SQL");
  if (hasPgOverride) tags.push("PostgreSQL");

  const meta: string[] = [];
  if (routes.length) meta.push(`- Route: ${routes.map((r) => `\`${r}\``).join(", ")}`);
  if (tables.length) meta.push(`- Tables: ${tables.map((t) => `\`${t}\``).join(", ")}`);
  if (alters.length) meta.push(`- Alters: ${alters.map((t) => `\`${t}\``).join(", ")}`);
  if (docs.length) meta.push(`- Docs: ${docs.map((d) => `\`${d}\``).join(", ")}`);
  if (components.length) meta.push(`- Components: ${components.map((c) => `\`${c}\``).join(", ")}`);
  if (ext.length) meta.push(`- Extends: ${ext.map((e) => `\`${e}\``).join(", ")}`);
  if (hasNeeds) {
    const parts = [
      needs.cells.length && `cells ${needs.cells.map((c) => `\`${c}\``).join(", ")}`,
      needs.sources.length && `sources ${needs.sources.map((s) => `\`${s}\``).join(", ")}`,
      needs.credentials.length && `credentials ${needs.credentials.map((k) => `\`${k}\``).join(", ")}`,
    ].filter(Boolean);
    meta.push(`- Needs: ${parts.join("; ")}`);
  }
  if (places.length) meta.push(`- Places: \`${JSON.stringify(places)}\``);
  if (postgres && hasSql)
    meta.push(
      hasPgOverride
        ? "- SQL: PostgreSQL SQL included."
        : "- SQL: SQLite SQL — translate views and triggers with the `postgres` reference.",
    );

  const ordered = [
    ...names.filter((n) => rankOf(n) < 4),
    ...places,
    ...names.filter((n) => rankOf(n) === 4 && !places.includes(n)),
    ...names.filter((n) => rankOf(n) === 5),
  ].sort((a, b) => rankOf(a) - rankOf(b));

  const sections = ordered.map((file) => {
    const body = code[file]!.replace(/\n$/, "");
    const fence = body.includes("```") ? "````" : "```";
    return `\`${file}\`:\n\n${fence}${langOf(file)}\n${body}\n${fence}`;
  });

  return [`# ${lead}${tags.length ? ` (${tags.join("; ")})` : ""}`, meta.join("\n"), ...sections]
    .filter(Boolean)
    .join("\n\n");
}

/** Add Blank's example assemblies (`example/<name>`) to `base`'s named `read_instructions` references. */
export function withExamples(
  base: Instructions,
  options: { compute: boolean; postgres: boolean },
  root = import.meta.dir,
): Instructions {
  const { instructions, named } = typeof base === "string" ? { instructions: base, named: {} } : base;
  if (!existsSync(root)) return { instructions, named };
  const examples: Record<string, string> = {};
  for (const entry of readdirSync(root, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1))) {
    if (!entry.isDirectory()) continue;
    const text = formatExample(entry.name, join(root, entry.name), options);
    if (text) examples[`example/${entry.name}`] = text;
  }
  return { instructions, named: { ...named, ...examples } };
}
