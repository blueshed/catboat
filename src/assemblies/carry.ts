// A 0.3.x assembly's SQL, brought to 0.4 (`tables.ts`). Its SQL was run at every start, and made its tables with `create table if
// not exists`. In 0.4 a table is made once, by a migration, so those statements are taken out of the file.
import type { Database } from "bun:sqlite";

import { notRemade, statements, tokens, unquote } from "../sqlite/sql.ts";
import { scriptReader } from "../trials/check-files.ts";
import type { OldFile } from "./tables.ts";

/** What becomes of a file: its code, the tables and indexes taken out of it, and why it can't be brought forward, if so. */
export type Carried = { code: string; tables: string; issues: string[] };

export const migrationNameOf = (name: string) => name.replace(/\.sql$/, ".migration.sql");

/** `beside` is the names of the files in the same assembly. */
export function carrySql(db: Database, file: OldFile, beside: Set<string>): Carried {
  const { name, code } = file;
  try {
    if (name.endsWith(".step.sql")) return { code, tables: "", issues: retiredReasons(code) };
    return splitTables(db, file, beside);
  } catch (e) {
    return { code, tables: "", issues: [(e as Error).message] };
  }
}

/** Take the tables and indexes out of a file. In an assembly that waits they become a migration. In an approved one they must be
 * in the store already. */
function splitTables(db: Database, { name, code, state }: OldFile, beside: Set<string>): Carried {
  const issues = retiredReasons(code);
  const rest: string[] = [];
  const tables: string[] = [];
  const missing: string[] = [];
  for (const { head, text } of statements(code)) {
    const made = madeOnce(head);
    const unsafe = notRemade(head);
    if (made) {
      tables.push(text);
      if (!db.query(`select 1 from sqlite_master where type = ? and lower(name) = lower(?)`).get(made.type, made.name))
        missing.push(`${made.type} ${made.name}`);
    } else if (unsafe === undefined) rest.push(text);
    else issues.push(`contains \`${unsafe}\` that cannot be split automatically`);
  }
  if (!tables.length) return { code, tables: "", issues };
  if (state !== "waiting") {
    if (missing.length) issues.push(`declares ${missing.join(", ")} not present in the store`);
    return { code: rest.join("\n\n") || "-- tables already created", tables: tables.join("\n"), issues };
  }
  if (beside.has(migrationNameOf(name)) || beside.has(name.replace(/\.sql$/, ".step.sql")))
    issues.push(`cannot split tables into ${migrationNameOf(name)} because a migration of that name already exists`);
  return { code: rest.join("\n\n"), tables: tables.join("\n"), issues };
}

/** The table or index that a statement makes by `create … if not exists`. */
function madeOnce(head: string[]) {
  const words = head.filter((word) => word !== "unique");
  return /^create (table|index) if not exists$/.test(words.slice(0, 5).join(" "))
    ? { type: words[1]!, name: unquote(words[5]!) }
    : null;
}

/** Catboat's own tables, by the names that 0.4 changed. */
const RETIRED_TABLES = new Set([
  "member_link",
  "member_account",
  "member_session",
  "trail_entry",
  "kept_file",
  "sweeping_file",
  "brought_forward",
  "assembly_code",
  "assembly_live",
  "assembly_seen",
]);

/** What a file's SQL names that 0.4 doesn't have: a table by its old name, a link's `label`, or `doc_skill`. */
function retiredReasons(code: string) {
  const reasons: string[] = [];
  const words = [...tokens(code)].map(({ kind, value }) =>
    kind === "string" ? "''" : kind === "name" ? value.toLowerCase() : value,
  );
  const tables = [...new Set(words.filter((name) => RETIRED_TABLES.has(name)))].sort();
  if (tables.length) reasons.push(`references retired table(s): ${tables.join(", ")}`);
  const sql = words.join(" ");
  if (/\bcreate view (?:if not exists )?(?:\w+ \. )?link \([^)]*\blabel\b/.test(sql))
    reasons.push("defines retired link (..., label): rewrite to link (token, who, agent)");
  else if (/\b(?:from|join) (?:\w+ \. )?member_links\b/.test(sql) && words.includes("label"))
    reasons.push("reads retired label from member_links: rewrite to link (token, who, agent)");
  if (/\bcreate view (?:if not exists )?(?:\w+ \. )?doc_skill\b/.test(sql))
    reasons.push("defines retired doc_skill: rewrite to doc_instructions");
  return reasons;
}

/** The fields that things have: those that catboat gives, and those in the SQL, as `json_object('field', …)`. Only the outermost
 * is read, as one inside it is a value. A thing's `key` isn't among them, as its attribute kept its name. */
export function fieldNames(sql: string[]) {
  const fields = new Set(["me", "colour", "present", "yours", "ended"]);
  for (const code of sql)
    try {
      addFields(fields, code);
    } catch {
      // a quote or a comment is left open: `carrySql` says so of the file
    }
  return fields;
}

function addFields(fields: Set<string>, code: string) {
  /** How many brackets are open, and how many were as the `json_object` being read opened: 0 outside one. */
  let depth = 0;
  let objectDepth = 0;
  let argument = 0;
  let previous = "";
  for (const { kind, value } of tokens(code)) {
    if (kind === "mark" && value === "(") {
      depth++;
      if (!objectDepth && previous === "json_object") {
        objectDepth = depth;
        argument = 0;
      }
    } else if (kind === "mark" && value === ")") {
      if (depth === objectDepth) objectDepth = 0;
      depth--;
    } else if (objectDepth && depth === objectDepth) {
      const isName = argument % 2 === 0;
      if (kind === "mark" && value === ",") argument++;
      else if (kind === "string" && isName && /^(?!key$)[a-z_][\w-]*$/i.test(value)) fields.add(value);
    }
    previous = value;
  }
}

// A 0.3.x assembly's styles and scripts, brought to 0.4 (`tables.ts`). In 0.3.x a field of a thing was an attribute of its own
// name, and in 0.4 it is `data-<field>`, so what reads one is rewritten. That is done only where it is plain that a field is
// meant, and not one of HTML's own attributes. Where it isn't plain, or where a script calls what 0.4 doesn't have, the file
// is left as it was, and the reasons are answered (`issues`).

type CarriedCode = { code: string; issues: string[] };

/** HTML's own attributes, which a style or a script may mean by a field's name. */
const HTML_ATTRIBUTES = new Set(
  (
    "disabled hidden open checked selected readonly required value name type role title id class style href src alt " +
    "part slot tabindex placeholder for action method key"
  ).split(" "),
);

const isHtmlAttribute = (field: string) => HTML_ATTRIBUTES.has(field.toLowerCase());
const attributeOf = (field: string) => `data-${field.toLowerCase()}`;

/** Code without its comments. A string is kept whole, whatever is in it. */
const uncommentedStyle = (code: string) =>
  code.replace(/("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|\/\*.*?(?:\*\/|$)/gs, (_, string?: string) => string ?? " ");
const uncommentedScript = (code: string) =>
  code.replace(
    /("(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|`(?:\\.|[^`\\])*`)|\/\*.*?(?:\*\/|$)|\/\/[^\r\n\u2028\u2029]*/gs,
    (_, string?: string) => string ?? " ",
  );

const LIGHTSAIL = "uses retired lightsail name — update to catboat before upgrading";

/** A selector for a field is rewritten where it says whose attribute it is, an element's of the app's or its `:host`'s. */
export function carryStyle(code: string, fields: Set<string>): CarriedCode {
  const issues = /\blightsail\b/i.test(uncommentedStyle(code)) ? [LIGHTSAIL] : [];
  let next = code;
  for (const field of fields) {
    next = next.replaceAll(
      new RegExp(`((?:[a-z][a-z0-9]*-[a-z0-9-]*|:host\\()\\s*\\[)${field}(\\s*[\\]~=|^$*])`, "g"),
      `$1${attributeOf(field)}$2`,
    );
    if (!isHtmlAttribute(field) && new RegExp(`\\[${field}\\s*[\\]~=|^$*]`).test(uncommentedStyle(next)))
      issues.push(`ambiguous CSS attribute selector [${field}] — update to [${attributeOf(field)}] before upgrading`);
  }
  return { code: next, issues };
}

/** What a script may call that 0.4 doesn't have, and what to write now. */
const RETIRED_CALLS: [RegExp, string][] = [
  [/\blightsail\b/i, LIGHTSAIL],
  [/\.(?:names|named)\s*\(/, "uses retired Thing.names()/named() — update to setName()/nameOf() before upgrading"],
  [
    /\.edits\s*\((?!\s*\{)/,
    "uses positional Thing.edits() — update to edits({ field, name, read, shown }) before upgrading",
  ],
];

/** Whether a script calls `route(places, home, …)`. It takes one object now, which has `places` among its names. */
const hasPositionalRoute = (code: string) =>
  [...code.matchAll(/(?<![.\w$]|\bfunction\s+)route\s*\(\s*/g)].some(({ index, 0: call }) => {
    const start = index + call.length;
    return code[start] !== "{" || !/\bplaces\s*(?:[:,]|$)/.test(namesIn(code, start));
  });

/** The code of an object's own names, from its `{` at `start`, without what is inside its values' brackets. */
function namesIn(code: string, start: number) {
  let depth = 0;
  let names = "";
  for (let at = start; at < code.length; at++) {
    const char = code[at]!;
    if ("{[(".includes(char)) depth++;
    else if ("}])".includes(char)) depth--;
    else if (depth === 1) names += char;
    if (!depth) break;
  }
  return names;
}

/** What is wrong with a script that can't be rewritten safely. */
function scriptIssues(code: string, fields: Set<string>) {
  const issues = RETIRED_CALLS.filter(([call]) => call.test(code)).map(([, why]) => why);
  if (hasPositionalRoute(code))
    issues.push("uses positional route() — update to route({ places, home, beside, opened }) before upgrading");
  for (const field of fields) {
    if (new RegExp(`\\b(?:querySelector(?:All)?|closest|matches)\\s*\\([^)]*\\[${field}\\s*[\\]~=|^$*]`).test(code))
      issues.push(`reads field [${field}] in DOM selector — update to [${attributeOf(field)}] before upgrading`);
    if (
      !isHtmlAttribute(field) &&
      new RegExp(`(?<!\\bthis)\\.(?:getAttribute|hasAttribute)\\(\\s*(["'])${field}\\1\\s*\\)`).test(code)
    )
      issues.push(`reads field "${field}" on non-this element — update to "${attributeOf(field)}" before upgrading`);
  }
  return issues;
}

/** A field that a script reads of its own element is read as `data-<field>`. `typed`, which 0.4 doesn't have, is written in the
 * script, and the global `catboat` is imported. */
export function carryScript(code: string, fields: Set<string>): CarriedCode {
  const withoutComments = uncommentedScript(code);
  const issues = scriptIssues(withoutComments, fields);
  if (issues.length) return { code, issues };

  const typed = withoutTyped(code);
  let body = typed.names.length ? [typed.code.trimEnd(), ...typed.names.map(typedFunction)].join("\n") : typed.code;
  for (const field of fields)
    body = body.replaceAll(
      new RegExp(`(\\bthis\\.(?:getAttribute|hasAttribute)\\(\\s*)(["'])${field}\\2(\\s*\\))`, "g"),
      `$1$2${attributeOf(field)}$2$3`,
    );
  const next = [
    ...(typed.names.length ? [`import { sent as _catboat_sent } from "catboat/thing";`] : []),
    ...(usesGlobalCatboat(withoutComments) ? GLOBAL_CATBOAT : []),
    body,
  ].join("\n");
  try {
    if (next !== code) scriptReader.transformSync(next);
  } catch (e) {
    return { code, issues: [`carried module failed syntax validation: ${(e as Error).message}`] };
  }
  return { code: next, issues };
}

/** Take `typed` out of what a script imports from `catboat/thing`, and answer the names it had there. */
function withoutTyped(code: string) {
  const names = new Set<string>();
  const next = code.replace(
    /^[ \t]*import\s*\{([^}]*)\}\s*from\s*["']catboat\/thing["'];?[ \t]*\n?/gm,
    (all, list: string) => {
      if (!/\btyped\b/.test(list)) return all;
      const kept = list.split(",").filter((name) => {
        const typed = /^\s*typed(?:\s+as\s+(\w+))?\s*$/.exec(name);
        if (typed) names.add(typed[1] ?? "typed");
        return !typed && name.trim();
      });
      return kept.length ? `import { ${kept.map((name) => name.trim()).join(", ")} } from "catboat/thing";\n` : "";
    },
  );
  return { code: next, names: [...names] };
}

/** `typed`, as 0.3.x had it: Enter in a field writes what is there. */
const typedFunction = (name: string) =>
  `\nfunction ${name}(field, write) {\n` +
  `  field.addEventListener("keydown", (e) => {\n` +
  `    if (e.key !== "Enter" || e.isComposing) return;\n` +
  `    const words = field.value.trim();\n` +
  `    if (words) void _catboat_sent(write(words), field);\n` +
  `  });\n` +
  `}\n`;

/** The global `catboat` of 0.3.x, made of what replaced it. */
const GLOBAL_CATBOAT = [
  `import * as _ct from "catboat/thing";`,
  `import * as _cr from "catboat/route";`,
  `import * as _cs from "catboat/said";`,
  `import * as _cq from "catboat/qr";`,
  `const catboat = { ..._ct, ..._cr, ..._cs, ..._cq };`,
];

/** Whether a script uses the global `catboat`, and has nothing of its own by that name. */
function usesGlobalCatboat(code: string) {
  const hasOwn =
    /\b(?:const|let|var|function|class)\s+catboat\b|\bimport\s+(?:catboat\b|\*\s+as\s+catboat\b|\{[^}]*\bas\s+catboat\b)/;
  return !hasOwn.test(code) && /\bcatboat\b/.test(code.replace(/["']catboat\/[^"']*["']/g, ""));
}
